//! Friendly names: user accounts, the names programs have in the application menu, and the names
//! of the computers we talk to (reverse DNS, looked up in the background and remembered).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::net::IpAddr;
use std::path::Path;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, OnceLock};

// ---------------------------------------------------------------------------------------------
// User accounts

pub fn user_name(uid: u32) -> String {
    static USERS: OnceLock<HashMap<u32, String>> = OnceLock::new();
    let users = USERS.get_or_init(|| {
        let mut m = HashMap::new();
        if let Ok(text) = fs::read_to_string("/etc/passwd") {
            for line in text.lines() {
                let f: Vec<&str> = line.split(':').collect();
                if f.len() > 2 {
                    if let Ok(id) = f[2].parse::<u32>() {
                        m.insert(id, f[0].to_string());
                    }
                }
            }
        }
        m
    });
    users.get(&uid).cloned().unwrap_or_else(|| format!("user {uid}"))
}

pub fn my_uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

// ---------------------------------------------------------------------------------------------
// Application menu names (from .desktop files)

fn desktop_names() -> &'static HashMap<String, String> {
    static NAMES: OnceLock<HashMap<String, String>> = OnceLock::new();
    NAMES.get_or_init(|| {
        let mut m = HashMap::new();
        let home = std::env::var("HOME").unwrap_or_default();
        let dirs = [
            "/usr/share/applications".to_string(),
            "/usr/local/share/applications".to_string(),
            format!("{home}/.local/share/applications"),
        ];
        for dir in dirs {
            let Ok(rd) = fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().and_then(|x| x.to_str()) != Some("desktop") {
                    continue;
                }
                if let Ok(text) = fs::read_to_string(&p) {
                    if let Some((name, keys)) = parse_desktop(&text, &p) {
                        for k in keys {
                            m.entry(k).or_insert_with(|| name.clone());
                        }
                    }
                }
            }
        }
        m
    })
}

/// The menu name of a .desktop file and the program names it stands for.
pub fn parse_desktop(text: &str, path: &Path) -> Option<(String, Vec<String>)> {
    let mut in_entry = false;
    let (mut name, mut exec, mut wmclass) = (None, None, None);
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_entry {
            continue;
        }
        if let Some(v) = line.strip_prefix("Name=") {
            name.get_or_insert(v.to_string());
        } else if let Some(v) = line.strip_prefix("Exec=") {
            exec.get_or_insert(v.to_string());
        } else if let Some(v) = line.strip_prefix("StartupWMClass=") {
            wmclass.get_or_insert(v.to_lowercase());
        } else if line == "NoDisplay=true" || line == "Hidden=true" {
            return None;
        }
    }
    let name = name?;
    let mut keys = Vec::new();
    if let Some(exec) = exec {
        let mut words = exec.split_whitespace().filter(|w| !w.contains('=') || w.starts_with('/'));
        let mut first = words.next().unwrap_or("");
        if first == "env" {
            first = words.next().unwrap_or("");
        }
        let base = first.trim_matches('"').rsplit('/').next().unwrap_or("").to_lowercase();
        if !base.is_empty() && base != "flatpak" && base != "sh" && base != "bash" {
            keys.push(base);
        }
    }
    if let Some(w) = wmclass {
        keys.push(w);
    }
    if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
        keys.push(stem.to_lowercase());
    }
    Some((name, keys))
}

/// The name a program has in the application menu, if it has one.
pub fn app_name(process: Option<&str>, exe: Option<&str>) -> Option<String> {
    let names = desktop_names();
    if let Some(exe) = exe {
        let base = exe.rsplit('/').next().unwrap_or(exe).to_lowercase();
        if let Some(n) = names.get(&base) {
            return Some(n.clone());
        }
    }
    process.and_then(|p| names.get(&p.to_lowercase()).cloned())
}

// ---------------------------------------------------------------------------------------------
// Names of other computers (reverse DNS)

pub struct Resolver {
    cache: Arc<Mutex<HashMap<IpAddr, Option<String>>>>,
    pending: Arc<Mutex<HashSet<IpAddr>>>,
    tx: Mutex<Sender<IpAddr>>,
}

impl Resolver {
    pub fn new() -> Self {
        let (tx, rx) = channel::<IpAddr>();
        let rx = Arc::new(Mutex::new(rx));
        let cache = Arc::new(Mutex::new(HashMap::new()));
        let pending = Arc::new(Mutex::new(HashSet::new()));
        for _ in 0..4 {
            let (rx, cache, pending): (Arc<Mutex<Receiver<IpAddr>>>, _, _) = (rx.clone(), cache.clone(), pending.clone());
            std::thread::spawn(move || loop {
                let ip = match rx.lock() {
                    Ok(r) => match r.recv() {
                        Ok(ip) => ip,
                        Err(_) => return,
                    },
                    Err(_) => return,
                };
                let name = dns_lookup::lookup_addr(&ip).ok().filter(|n| *n != ip.to_string() && !n.is_empty());
                if let Ok(mut c) = cache.lock() {
                    c.insert(ip, name);
                }
                if let Ok(mut p) = pending.lock() {
                    p.remove(&ip);
                }
            });
        }
        Resolver { cache, pending, tx: Mutex::new(tx) }
    }

    /// The name of `ip` if it is known; starts looking it up otherwise.
    pub fn lookup(&self, ip: IpAddr) -> Option<String> {
        if let Some(hit) = self.cache.lock().ok()?.get(&ip) {
            return hit.clone();
        }
        let mut p = self.pending.lock().ok()?;
        if p.insert(ip) {
            let _ = self.tx.lock().ok()?.send(ip);
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_desktop_files() {
        let t = "[Desktop Entry]\nName=Firefox Web Browser\nName[de]=Firefox\nExec=/usr/lib/firefox/firefox %u\nStartupWMClass=Firefox\n[Desktop Action new]\nName=New Window\n";
        let (name, keys) = parse_desktop(t, Path::new("/usr/share/applications/firefox-esr.desktop")).unwrap();
        assert_eq!(name, "Firefox Web Browser");
        assert_eq!(keys, vec!["firefox", "firefox", "firefox-esr"]);
        let t = "[Desktop Entry]\nName=Thing\nExec=env FOO=1 thing --x\n";
        assert_eq!(parse_desktop(t, Path::new("a.desktop")).unwrap().1[0], "thing");
        assert!(parse_desktop("[Desktop Entry]\nName=X\nNoDisplay=true\n", Path::new("x.desktop")).is_none());
    }
}
