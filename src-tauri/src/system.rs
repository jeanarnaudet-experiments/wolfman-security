//! Facts about how the computer is set up, for the Checkup screen. Everything here works without
//! admin rights; the few things only root can read come from the helper's report when it runs.

use serde::Serialize;
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};

#[derive(Serialize, Clone, Default)]
pub struct Firewall {
    /// Is ufw (the standard firewall) installed?
    pub installed: bool,
    /// Is it switched on? None when we can't tell.
    pub enabled: Option<bool>,
    /// What happens to connections from other computers by default: "DROP", "REJECT" or "ACCEPT".
    pub default_incoming: Option<String>,
    /// Ports the firewall lets in, e.g. "22/tcp" (only known in "Show everything" mode).
    pub allowed: Option<Vec<String>>,
    /// True when the facts come from the firewall itself (admin mode), not from its settings file.
    pub from_admin: bool,
}

#[derive(Serialize, Default)]
pub struct Updates {
    pub total: usize,
    pub security: usize,
    pub names: Vec<String>,
}

#[derive(Serialize, Default)]
pub struct Ssh {
    pub installed: bool,
    pub password_login: Option<bool>,
    /// sshd's PermitRootLogin: "yes", "no", "prohibit-password", …
    pub root_login: Option<String>,
}

#[derive(Serialize, Default)]
pub struct Facts {
    pub os_name: String,
    pub firewall: Firewall,
    pub updates: Option<Updates>,
    pub auto_updates: Option<bool>,
    pub updater: Option<String>,
    pub ssh: Ssh,
    pub autologin_user: Option<String>,
    pub screen_lock: Option<bool>,
    pub reboot_required: bool,
    pub disk_encrypted: Option<bool>,
}

fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(cmd)
        .args(args)
        .env("LANG", "C")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// `KEY=value` (quotes removed) from a shell-style settings file.
fn conf_value(text: &str, key: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.starts_with('#'))
        .find_map(|l| l.strip_prefix(key).and_then(|r| r.trim_start().strip_prefix('=')))
        .map(|v| v.trim().trim_matches('"').trim_matches('\'').to_string())
}

pub fn firewall(admin_status: Option<&str>) -> Firewall {
    let installed = Path::new("/usr/sbin/ufw").exists() || Path::new("/sbin/ufw").exists();
    let mut fw = Firewall { installed, ..Default::default() };
    if !installed {
        return fw;
    }
    if let Some(text) = admin_status {
        return parse_ufw_status(text);
    }
    fw.enabled = fs::read_to_string("/etc/ufw/ufw.conf").ok().and_then(|t| conf_value(&t, "ENABLED")).map(|v| v == "yes");
    fw.default_incoming = fs::read_to_string("/etc/default/ufw").ok().and_then(|t| conf_value(&t, "DEFAULT_INPUT_POLICY"));
    fw
}

/// Reads `ufw status verbose`.
pub fn parse_ufw_status(text: &str) -> Firewall {
    let mut fw = Firewall { installed: true, from_admin: true, ..Default::default() };
    let mut allowed = Vec::new();
    for line in text.lines() {
        let l = line.trim();
        if let Some(v) = l.strip_prefix("Status:") {
            fw.enabled = Some(v.trim() == "active");
        } else if let Some(v) = l.strip_prefix("Default:") {
            // "Default: deny (incoming), allow (outgoing), disabled (routed)"
            for part in v.split(',') {
                if part.contains("(incoming)") {
                    let word = part.trim().split_whitespace().next().unwrap_or("");
                    fw.default_incoming = Some(match word {
                        "deny" => "DROP",
                        "reject" => "REJECT",
                        "allow" => "ACCEPT",
                        other => other,
                    }.to_uppercase());
                }
            }
        } else if l.contains("ALLOW IN") || (l.contains(" ALLOW ") && !l.contains("ALLOW OUT")) {
            if let Some(first) = l.split_whitespace().next() {
                if !allowed.contains(&first.to_string()) {
                    allowed.push(first.to_string());
                }
            }
        }
    }
    fw.allowed = Some(allowed);
    fw
}

fn updates() -> Option<Updates> {
    let text = run("apt", &["list", "--upgradable"])?;
    let mut u = Updates::default();
    for line in text.lines() {
        let Some((name, rest)) = line.split_once('/') else { continue };
        if !rest.contains("upgradable from") {
            continue;
        }
        u.total += 1;
        let suite = rest.split_whitespace().next().unwrap_or("");
        if suite.contains("security") {
            u.security += 1;
        }
        if u.names.len() < 30 {
            u.names.push(name.to_string());
        }
    }
    Some(u)
}

/// Are security updates installed automatically? (Mint's Update Manager or Debian's unattended-upgrades)
fn auto_updates() -> (Option<bool>, Option<String>) {
    let mint = Path::new("/usr/bin/mintupdate").exists();
    let mint_on = Path::new("/var/lib/linuxmint/mintupdate-automatic-upgrades-enabled").exists();
    let mut apt_on = false;
    if let Ok(rd) = fs::read_dir("/etc/apt/apt.conf.d") {
        for e in rd.flatten() {
            if let Ok(t) = fs::read_to_string(e.path()) {
                for l in t.lines().map(str::trim).filter(|l| !l.starts_with("//")) {
                    if l.starts_with("APT::Periodic::Unattended-Upgrade") && l.contains("\"1\"") {
                        apt_on = Path::new("/usr/bin/unattended-upgrade").exists();
                    }
                }
            }
        }
    }
    let updater = if mint { Some("mintupdate".to_string()) } else if Path::new("/usr/bin/update-manager").exists() { Some("update-manager".into()) } else { None };
    (Some(mint_on || apt_on), updater)
}

/// sshd settings: the first value of a keyword wins, `Include` files are read where they appear.
fn ssh() -> Ssh {
    let mut s = Ssh { installed: Path::new("/usr/sbin/sshd").exists(), ..Default::default() };
    if !s.installed {
        return s;
    }
    let mut password: Option<bool> = None;
    let mut root: Option<String> = None;
    let mut complete = true;
    read_sshd("/etc/ssh/sshd_config", &mut password, &mut root, &mut complete, 0);
    // a settings file we couldn't read could change the answer: only say what we know for sure
    s.password_login = if complete { Some(password.unwrap_or(true)) } else { password };
    s.root_login = if complete { Some(root.unwrap_or_else(|| "prohibit-password".into())) } else { root };
    s
}

fn read_sshd(path: &str, password: &mut Option<bool>, root: &mut Option<String>, complete: &mut bool, depth: u32) {
    if depth > 4 {
        return;
    }
    let Ok(text) = fs::read_to_string(path) else {
        *complete = false;
        return;
    };
    for line in text.lines() {
        let l = line.trim();
        if l.starts_with('#') || l.is_empty() {
            continue;
        }
        let mut parts = l.splitn(2, |c: char| c.is_whitespace() || c == '=');
        let key = parts.next().unwrap_or("").to_lowercase();
        let val = parts.next().unwrap_or("").trim().trim_start_matches('=').trim().to_string();
        match key.as_str() {
            "match" => return, // rules for particular users follow; the general ones are done
            "include" => {
                for pat in val.split_whitespace() {
                    let pat = if pat.starts_with('/') { pat.to_string() } else { format!("/etc/ssh/{pat}") };
                    for p in glob_simple(&pat) {
                        read_sshd(&p, password, root, complete, depth + 1);
                    }
                }
            }
            "passwordauthentication" if password.is_none() => *password = Some(val.eq_ignore_ascii_case("yes")),
            "permitrootlogin" if root.is_none() => *root = Some(val.to_lowercase()),
            _ => {}
        }
    }
}

/// Enough of a glob for sshd's `Include /etc/ssh/sshd_config.d/*.conf`.
fn glob_simple(pat: &str) -> Vec<String> {
    let Some((dir, file)) = pat.rsplit_once('/') else { return vec![] };
    if !file.contains('*') {
        return vec![pat.to_string()];
    }
    let (pre, suf) = file.split_once('*').unwrap();
    let mut v: Vec<String> = fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| e.file_name().to_str().map(String::from))
                .filter(|n| n.starts_with(pre) && n.ends_with(suf))
                .map(|n| format!("{dir}/{n}"))
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

fn autologin_user() -> Option<String> {
    let mut files = vec!["/etc/lightdm/lightdm.conf".to_string()];
    files.extend(glob_simple("/etc/lightdm/lightdm.conf.d/*.conf"));
    for f in files {
        if let Ok(t) = fs::read_to_string(&f) {
            if let Some(u) = conf_value(&t, "autologin-user").filter(|u| !u.is_empty()) {
                return Some(u);
            }
        }
    }
    if let Ok(t) = fs::read_to_string("/etc/gdm3/daemon.conf") {
        if conf_value(&t, "AutomaticLoginEnable").map(|v| v.eq_ignore_ascii_case("true")) == Some(true) {
            return conf_value(&t, "AutomaticLogin").or(Some("someone".into()));
        }
    }
    None
}

fn screen_lock() -> Option<bool> {
    for schema in ["org.cinnamon.desktop.screensaver", "org.gnome.desktop.screensaver", "org.mate.screensaver"] {
        let key = "lock-enabled";
        if let Some(v) = run("gsettings", &["get", schema, key]) {
            return Some(v.trim() == "true");
        }
    }
    None
}

fn os_name() -> String {
    fs::read_to_string("/etc/os-release")
        .ok()
        .and_then(|t| conf_value(&t, "PRETTY_NAME"))
        .unwrap_or_else(|| "Linux".into())
}

pub fn facts(admin_firewall: Option<&str>) -> Facts {
    let (auto, updater) = auto_updates();
    Facts {
        os_name: os_name(),
        firewall: firewall(admin_firewall),
        updates: updates(),
        auto_updates: auto,
        updater,
        ssh: ssh(),
        autologin_user: autologin_user(),
        screen_lock: screen_lock(),
        reboot_required: Path::new("/var/run/reboot-required").exists(),
        disk_encrypted: run("lsblk", &["-rno", "TYPE"]).map(|t| t.lines().any(|l| l.trim() == "crypt")),
    }
}

/// Changes whenever something the Checkup looks at may have changed (updates installed or
/// downloaded, firewall or remote login settings, a pending restart), so the app knows to check again.
/// Cheap: only reads file times.
pub fn facts_stamp() -> String {
    let files = [
        "/var/lib/dpkg/status",
        "/var/lib/apt/lists",
        "/var/lib/apt/extended_states",
        "/var/run/reboot-required",
        "/etc/ufw/ufw.conf",
        "/etc/ufw/user.rules",
        "/etc/default/ufw",
        "/etc/ssh/sshd_config",
        "/etc/ssh/sshd_config.d",
        "/etc/apt/apt.conf.d",
        "/var/lib/linuxmint/mintupdate-automatic-upgrades-enabled",
        "/etc/systemd/system/multi-user.target.wants",
        "/etc/systemd/system/sockets.target.wants",
    ];
    files
        .iter()
        .map(|f| match fs::metadata(f).and_then(|m| m.modified()) {
            Ok(t) => t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0).to_string(),
            Err(_) => "-".into(),
        })
        .collect::<Vec<_>>()
        .join(",")
}

// ---------------------------------------------------------------------------------------------
// Fixes (each one only after the user said yes in the app)

pub fn open_updater() -> Result<(), String> {
    for prog in ["mintupdate", "update-manager", "gnome-software"] {
        if Command::new(prog).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().is_ok() {
            return Ok(());
        }
    }
    Err("No update program was found on this computer.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_ufw_status() {
        let t = "Status: active\nLogging: on (low)\nDefault: deny (incoming), allow (outgoing), disabled (routed)\nNew profiles: skip\n\nTo                         Action      From\n--                         ------      ----\n22/tcp                     ALLOW IN    Anywhere\n1714:1764/udp              ALLOW IN    Anywhere\n22/tcp (v6)                ALLOW IN    Anywhere (v6)\n";
        let fw = parse_ufw_status(t);
        assert_eq!(fw.enabled, Some(true));
        assert_eq!(fw.default_incoming.as_deref(), Some("DROP"));
        assert_eq!(fw.allowed.unwrap(), vec!["22/tcp", "1714:1764/udp"]);
        assert_eq!(parse_ufw_status("Status: inactive\n").enabled, Some(false));
    }

    #[test]
    fn reads_shell_style_settings() {
        assert_eq!(conf_value("# x\nENABLED=no\n", "ENABLED").as_deref(), Some("no"));
        assert_eq!(conf_value("DEFAULT_INPUT_POLICY=\"DROP\"\n", "DEFAULT_INPUT_POLICY").as_deref(), Some("DROP"));
        assert_eq!(conf_value("#autologin-user=bob\n", "autologin-user"), None);
    }
}

#[cfg(test)]
mod machine {
    #[test]
    fn facts_of_this_machine_can_be_read() {
        let f = super::facts(None);
        println!("{}", serde_json::to_string_pretty(&f).unwrap());
        assert!(!f.os_name.is_empty());
    }
}
