//! The background watcher. Runs all the time the app runs, even with its window closed:
//!
//! - counts how much each program sends and receives (TCP byte counters the kernel keeps for every
//!   socket, read with `ss`), and saves the totals per day;
//! - notices a program using the network for the first time ever, and a new door (port) that other
//!   computers can reach, and shows a desktop notification for each (not for trusted programs);
//! - keeps the history of what connected where (see history.rs).

use crate::elevated::Elevated;
use crate::geo;
use crate::history::{self, History};
use crate::{names, scan, scope};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::net::IpAddr;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const EVERY: Duration = Duration::from_secs(3);
const SAVE_EVERY: Duration = Duration::from_secs(60);
const KEEP_DAYS: usize = 62;
const KEEP_ALERTS: usize = 300;

pub type Prefs = Arc<Mutex<HashMap<String, String>>>;

/// A pref that is "1" unless set otherwise.
pub fn pref_on(prefs: &Prefs, key: &str, default: bool) -> bool {
    prefs.lock().unwrap().get(key).map(|v| v == "1").unwrap_or(default)
}

// ---------------------------------------------------------------------------------------------
// Saved data

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
pub struct Usage {
    pub process: Option<String>,
    pub exe: Option<String>,
    pub app_name: Option<String>,
    pub user: String,
    pub uid: u32,
    /// Bytes this program sent (uploaded).
    pub sent: u64,
    /// Bytes this program received (downloaded).
    pub recv: u64,
}

#[derive(Serialize, Deserialize, Default)]
struct UsageFile {
    /// "2026-12-09" → program key → totals
    days: BTreeMap<String, HashMap<String, Usage>>,
    /// When counting started (ms since 1970).
    since: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Alert {
    pub id: u64,
    pub time: u64,
    /// "program": first time on the network; "door": a new door other computers can reach
    pub kind: String,
    pub process: Option<String>,
    pub exe: Option<String>,
    pub app_name: Option<String>,
    pub user: String,
    pub uid: u32,
    pub proto: Option<String>,
    pub port: Option<u16>,
    pub remote_ip: Option<String>,
    pub remote_host: Option<String>,
    pub remote_scope: Option<String>,
    pub seen: bool,
    /// For "bad": the public list of known bad servers the address is on.
    #[serde(default)]
    pub bad: Option<String>,
    #[serde(default)]
    pub country: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct AlertFile {
    /// Program key → when it was first seen on the network.
    known_programs: HashMap<String, u64>,
    /// "tcp/22" → when it was first seen open to other computers.
    known_doors: HashMap<String, u64>,
    /// "address|program" → when a connection to a known bad server was first seen.
    #[serde(default)]
    known_bad: HashMap<String, u64>,
    alerts: Vec<Alert>,
    next_id: u64,
    /// False until the first look: what is there then is "known" without alerts.
    seeded: bool,
}

/// A program the user marked as known and OK.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Trusted {
    /// The program file, e.g. /usr/bin/syncthing (or the process name when the file is unknown).
    pub exe: String,
    pub name: String,
    pub since: u64,
}

struct State {
    usage: UsageFile,
    history: History,
    trusted: Vec<Trusted>,
    trusted_path: PathBuf,
    alerts: AlertFile,
    usage_path: PathBuf,
    alerts_path: PathBuf,
    /// Last byte counters per socket (inode) → (sent, received).
    prev: HashMap<u64, (u64, u64)>,
    /// The program behind each socket, remembered while the socket lives: a connection still sends
    /// its last bytes after the program has let go of it, and those should count for the program.
    owners: HashMap<u64, (Option<String>, Option<String>)>,
    first_round: bool,
    dirty: bool,
}

#[derive(Clone)]
pub struct Monitor(Arc<Mutex<State>>);

fn load<T: for<'de> Deserialize<'de> + Default>(p: &PathBuf) -> T {
    std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save<T: Serialize>(p: &PathBuf, v: &T) {
    if let Ok(json) = serde_json::to_string(v) {
        let tmp = p.with_extension("tmp");
        if std::fs::write(&tmp, json).is_ok() {
            let _ = std::fs::rename(&tmp, p);
        }
    }
}

pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn program_key(process: Option<&str>, exe: Option<&str>, uid: u32) -> String {
    match process {
        Some(p) => format!("{p}|{}", exe.unwrap_or("")),
        None => format!("hidden|{uid}"),
    }
}

// ---------------------------------------------------------------------------------------------
// Reading the kernel's byte counters

#[derive(Debug, PartialEq)]
pub struct SsSock {
    pub local: IpAddr,
    pub remote: IpAddr,
    pub inode: u64,
    pub uid: u32,
    pub sent: u64,
    pub recv: u64,
    /// The process that owns it, as `ss -p` reports it (only for our own programs without admin rights).
    pub process: Option<String>,
    pub pid: Option<u32>,
}

/// `users:(("firefox-bin",pid=5799,fd=166))` → ("firefox-bin", 5799)
fn parse_users(line: &str) -> Option<(String, u32)> {
    let rest = &line[line.find("users:((\"")? + 9..];
    let (name, rest) = rest.split_once('"')?;
    let pid = rest.strip_prefix(",pid=")?.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()?;
    Some((name.to_string(), pid))
}

fn parse_addr(tok: &str) -> Option<IpAddr> {
    let (host, _port) = tok.rsplit_once(':')?;
    let host = host.trim_start_matches('[').trim_end_matches(']');
    let host = host.split('%').next()?;
    let ip: IpAddr = host.parse().ok()?;
    Some(match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(ip),
        v4 => v4,
    })
}

/// Reads `ss -tinHep state connected`: one line per socket, then an indented line of TCP details.
pub fn parse_ss(text: &str) -> Vec<SsSock> {
    let mut out = Vec::new();
    let mut cur: Option<SsSock> = None;
    for line in text.lines() {
        if !line.starts_with(char::is_whitespace) {
            if let Some(s) = cur.take() {
                out.push(s);
            }
            let addrs: Vec<IpAddr> = line
                .split_whitespace()
                .filter(|t| t.starts_with(|c: char| c.is_ascii_digit() || c == '[' || c == '*') && t.contains(':'))
                .filter_map(parse_addr)
                .collect();
            let field = |k: &str| line.split_whitespace().find_map(|t| t.strip_prefix(k)).and_then(|v| v.parse::<u64>().ok());
            if let (Some(&local), Some(&remote), Some(inode)) = (addrs.first(), addrs.get(1), field("ino:")) {
                let owner = parse_users(line);
                cur = Some(SsSock {
                    local,
                    remote,
                    inode,
                    uid: field("uid:").unwrap_or(0) as u32,
                    sent: 0,
                    recv: 0,
                    process: owner.as_ref().map(|o| o.0.clone()),
                    pid: owner.map(|o| o.1),
                });
            }
        } else if let Some(s) = cur.as_mut() {
            let field = |k: &str| line.split_whitespace().find_map(|t| t.strip_prefix(k)).and_then(|v| v.parse::<u64>().ok());
            s.sent = field("bytes_acked:").or(field("bytes_sent:")).unwrap_or(0);
            s.recv = field("bytes_received:").unwrap_or(0);
        }
    }
    if let Some(s) = cur.take() {
        out.push(s);
    }
    out
}

fn read_ss() -> Option<Vec<SsSock>> {
    let out = Command::new("ss")
        // -p: the owning program, read in the same instant (a short connection may be gone by the next look)
        .args(["-tinHep", "state", "connected"])
        .env("LANG", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status.success().then(|| parse_ss(&String::from_utf8_lossy(&out.stdout)))
}

// ---------------------------------------------------------------------------------------------

impl Monitor {
    pub fn new(dir: &std::path::Path) -> Self {
        let usage_path = dir.join("usage.json");
        let alerts_path = dir.join("alerts.json");
        let trusted_path = dir.join("trusted.json");
        let mut usage: UsageFile = load(&usage_path);
        if usage.since == 0 {
            usage.since = scan::now_ms();
        }
        Monitor(Arc::new(Mutex::new(State {
            usage,
            history: History::new(dir),
            trusted: load(&trusted_path),
            trusted_path,
            alerts: load(&alerts_path),
            usage_path,
            alerts_path,
            prev: HashMap::new(),
            owners: HashMap::new(),
            first_round: true,
            dirty: true,
        })))
    }

    pub fn start(&self, app: AppHandle, elevated: Elevated, prefs: Prefs, resolver: Arc<names::Resolver>, geo: geo::Geo) {
        let me = self.clone();
        std::thread::spawn(move || {
            let mut last_save = Instant::now();
            loop {
                let latest = elevated.latest();
                // with admin rights the helper reads the counters as root, so system programs get names too
                let counters = latest.as_ref().and_then(|r| r.counters.as_deref()).map(parse_ss).or_else(read_ss);
                let snap = latest.map(|r| r.snapshot).unwrap_or_else(scan::snapshot);
                let new_alerts = {
                    let tables = geo.tables.read().unwrap();
                    me.round(&snap, counters.as_deref(), &resolver, &tables)
                };
                if !new_alerts.is_empty() {
                    let _ = app.emit("alerts-changed", ());
                    for a in &new_alerts {
                        let want = match a.kind.as_str() {
                            "program" => pref_on(&prefs, "alerts_programs", true),
                            "bad" => pref_on(&prefs, "alerts_bad", true),
                            _ => pref_on(&prefs, "alerts_doors", true),
                        };
                        if want {
                            notify(&app, a);
                        }
                    }
                }
                if last_save.elapsed() >= SAVE_EVERY {
                    me.save();
                    last_save = Instant::now();
                }
                std::thread::sleep(EVERY);
            }
        });
    }

    /// One look at the computer. Returns the alerts it raised.
    fn round(&self, snap: &scan::Snapshot, counters: Option<&[SsSock]>, resolver: &names::Resolver, geo: &geo::Tables) -> Vec<Alert> {
        let mut g = self.0.lock().unwrap();
        let by_inode: HashMap<u64, &scan::Socket> = snap.sockets.iter().map(|s| (s.inode, s)).collect();

        // --- data usage
        if let Some(counters) = counters {
            let day = today();
            let mut seen = HashMap::new();
            let first = g.first_round;
            let mut owners = HashMap::new();
            for c in counters {
                seen.insert(c.inode, (c.sent, c.recv));
                // who owns it: the snapshot, else ss's own answer, else what we saw earlier
                let owner_now = by_inode.get(&c.inode).filter(|s| s.process.is_some()).map(|s| (s.process.clone(), s.exe.clone())).or_else(|| {
                    let name = c.process.clone()?;
                    let exe = c.pid.and_then(|pid| std::fs::read_link(format!("/proc/{pid}/exe")).ok()).map(|p| p.to_string_lossy().trim_end_matches(" (deleted)").to_string());
                    Some((Some(name), exe))
                });
                let owner = owner_now.or_else(|| g.owners.get(&c.inode).cloned());
                if let Some(o) = &owner {
                    owners.insert(c.inode, o.clone());
                }
                if scope(&c.remote) == "loopback" || scope(&c.local) == "loopback" {
                    continue; // programs talking to each other inside the computer
                }
                let (ps, pr) = match g.prev.get(&c.inode) {
                    Some(&p) => p,
                    // a socket that existed before we started: count only from now on
                    None if first => (c.sent, c.recv),
                    None => (0, 0),
                };
                let ds = c.sent.saturating_sub(ps);
                let dr = c.recv.saturating_sub(pr);
                if ds == 0 && dr == 0 {
                    continue;
                }
                let (process, exe) = owner.unwrap_or((None, None));
                let key = program_key(process.as_deref(), exe.as_deref(), c.uid);
                let entry = g.usage.days.entry(day.clone()).or_default().entry(key).or_insert_with(|| Usage {
                    app_name: names::app_name(process.as_deref(), exe.as_deref()),
                    process,
                    exe,
                    user: names::user_name(c.uid),
                    uid: c.uid,
                    sent: 0,
                    recv: 0,
                });
                entry.sent += ds;
                entry.recv += dr;
                g.dirty = true;
            }
            g.prev = seen;
            g.owners = owners;
            while g.usage.days.len() > KEEP_DAYS {
                let oldest = g.usage.days.keys().next().cloned().unwrap();
                g.usage.days.remove(&oldest);
            }
        }
        g.first_round = false;

        // --- history
        let now = scan::now_ms();
        g.history.record(snap, now, resolver, geo);

        // --- alerts
        let seeding = !g.alerts.seeded;
        let mut raised = Vec::new();
        for s in &snap.sockets {
            if s.state == "listen" {
                let reachable = !s.local_ip.is_loopback();
                let temporary = s.proto == "udp" && s.local_port >= 32768;
                if !reachable || temporary {
                    continue;
                }
                let key = format!("{}/{}", s.proto, s.local_port);
                if g.alerts.known_doors.contains_key(&key) {
                    continue;
                }
                g.alerts.known_doors.insert(key, now);
                g.dirty = true;
                if !seeding && !is_trusted(&g.trusted, s) {
                    raised.push(make_alert(&mut g.alerts, "door", s, now, None));
                }
            } else if s.state == "established" || s.state == "connecting" {
                let sc = scope(&s.remote_ip);
                if sc != "internet" && sc != "lan" {
                    continue;
                }
                // a known bad server: always worth telling, trusted program or not, even on the first look
                if let Some(list) = (sc == "internet").then(|| geo.bad(s.remote_ip)).flatten() {
                    let key = format!("{}|{}", s.remote_ip.to_canonical(), program_key(s.process.as_deref(), s.exe.as_deref(), s.uid));
                    if !g.alerts.known_bad.contains_key(&key) {
                        g.alerts.known_bad.insert(key, now);
                        g.dirty = true;
                        let host = resolver.lookup(s.remote_ip);
                        let mut a = make_alert(&mut g.alerts, "bad", s, now, host);
                        a.bad = Some(list.to_string());
                        a.country = geo.country(s.remote_ip);
                        raised.push(a);
                    }
                }
                // only programs we can name: a hidden one can't be told apart from another
                if s.process.is_none() {
                    continue;
                }
                let key = program_key(s.process.as_deref(), s.exe.as_deref(), s.uid);
                if g.alerts.known_programs.contains_key(&key) {
                    continue;
                }
                g.alerts.known_programs.insert(key, now);
                g.dirty = true;
                if !seeding && !is_trusted(&g.trusted, s) {
                    let host = resolver.lookup(s.remote_ip);
                    raised.push(make_alert(&mut g.alerts, "program", s, now, host));
                }
            }
        }
        if seeding {
            g.alerts.seeded = true;
        }
        if !raised.is_empty() {
            g.alerts.alerts.extend(raised.iter().cloned());
            let n = g.alerts.alerts.len();
            if n > KEEP_ALERTS {
                g.alerts.alerts.drain(0..n - KEEP_ALERTS);
            }
        }
        raised
    }

    pub fn save(&self) {
        let mut g = self.0.lock().unwrap();
        if g.dirty {
            save(&g.usage_path, &g.usage);
            save(&g.alerts_path, &g.alerts);
            g.dirty = false;
        }
        g.history.save();
    }

    pub fn history(&self, day: &str) -> Vec<history::Entry> {
        self.0.lock().unwrap().history.day(day)
    }

    pub fn history_days(&self) -> Vec<String> {
        self.0.lock().unwrap().history.days()
    }

    pub fn clear_history(&self) {
        self.0.lock().unwrap().history.clear();
    }

    pub fn trusted(&self) -> Vec<Trusted> {
        self.0.lock().unwrap().trusted.clone()
    }

    /// Marks a program as trusted (or not). Saved right away.
    pub fn set_trusted(&self, exe: &str, name: &str, on: bool) {
        let mut g = self.0.lock().unwrap();
        g.trusted.retain(|t| t.exe != exe);
        if on {
            let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
            g.trusted.push(Trusted { exe: exe.to_string(), name, since: scan::now_ms() });
            g.trusted.sort_by_key(|t| t.name.to_lowercase());
        }
        save(&g.trusted_path, &g.trusted);
    }

    /// The last `days` days (oldest first), including days without traffic.
    pub fn usage(&self, days: u32) -> UsageView {
        let g = self.0.lock().unwrap();
        let mut out = Vec::new();
        let today = chrono::Local::now().date_naive();
        for i in (0..days.max(1)).rev() {
            let d = today - chrono::Duration::days(i as i64);
            let key = d.format("%Y-%m-%d").to_string();
            let programs = g.usage.days.get(&key).map(|m| m.values().cloned().collect()).unwrap_or_default();
            out.push(UsageDay { date: key, programs });
        }
        UsageView { days: out, since: g.usage.since }
    }

    pub fn alerts(&self) -> Vec<Alert> {
        let g = self.0.lock().unwrap();
        g.alerts.alerts.iter().rev().cloned().collect()
    }

    pub fn mark_seen(&self, ids: Option<Vec<u64>>) {
        let mut g = self.0.lock().unwrap();
        for a in &mut g.alerts.alerts {
            if ids.as_ref().map(|v| v.contains(&a.id)).unwrap_or(true) {
                a.seen = true;
            }
        }
        g.dirty = true;
    }

    /// How much the unseen alerts need attention: 2 = a known bad server, 1 = a new open door, 0 = nothing.
    pub fn unseen_level(&self) -> u8 {
        let g = self.0.lock().unwrap();
        g.alerts.alerts.iter().filter(|a| !a.seen).map(|a| match a.kind.as_str() {
            "bad" => 2,
            "door" => 1,
            _ => 0,
        }).max().unwrap_or(0)
    }

    pub fn clear_alerts(&self) {
        let mut g = self.0.lock().unwrap();
        g.alerts.alerts.clear();
        g.dirty = true;
    }
}

#[derive(Serialize)]
pub struct UsageDay {
    pub date: String,
    pub programs: Vec<Usage>,
}

#[derive(Serialize)]
pub struct UsageView {
    pub days: Vec<UsageDay>,
    pub since: u64,
}

fn make_alert(f: &mut AlertFile, kind: &str, s: &scan::Socket, now: u64, host: Option<String>) -> Alert {
    f.next_id += 1;
    let door = kind == "door";
    Alert {
        id: f.next_id,
        time: now,
        kind: kind.into(),
        process: s.process.clone(),
        exe: s.exe.clone(),
        app_name: names::app_name(s.process.as_deref(), s.exe.as_deref()),
        user: names::user_name(s.uid),
        uid: s.uid,
        proto: Some(s.proto.clone()),
        port: Some(if door { s.local_port } else { s.remote_port }),
        remote_ip: (!door).then(|| s.remote_ip.to_string()),
        remote_host: host,
        remote_scope: (!door).then(|| scope(&s.remote_ip).to_string()),
        seen: false,
        bad: None,
        country: None,
    }
}

fn is_trusted(list: &[Trusted], s: &scan::Socket) -> bool {
    let id = s.exe.as_deref().or(s.process.as_deref());
    id.is_some_and(|id| list.iter().any(|t| t.exe == id))
}

/// The name to show in a notification: the menu name, else the process name.
fn display_name(a: &Alert) -> String {
    a.app_name.clone().or_else(|| a.process.clone()).unwrap_or_else(|| "A system program".into())
}

fn notify(app: &AppHandle, a: &Alert) {
    use tauri_plugin_notification::NotificationExt;
    let name = display_name(a);
    let (title, body) = if a.kind == "bad" {
        (
            "Connection to a known bad server".to_string(),
            format!("{name} connected to {}, which is on a public list of dangerous servers. Open Wolfman Security to see what to do.", a.remote_host.clone().or_else(|| a.remote_ip.clone()).unwrap_or_default()),
        )
    } else if a.kind == "program" {
        let where_ = if a.remote_scope.as_deref() == Some("lan") { "your home network" } else { "the internet" };
        ("New program online".to_string(), format!("{name} is using {where_} for the first time."))
    } else {
        (
            "New open door".to_string(),
            format!("{name} now accepts connections from other computers (port {}).", a.port.unwrap_or(0)),
        )
    };
    let _ = app.notification().builder().title(title).body(body).show();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_ss_output() {
        let t = "ESTAB     0      0      192.168.0.28:60380 34.149.66.165:443 timer:(keepalive,280ms,0) uid:1000 ino:38939 sk:1 cgroup:/user.slice <->\n\
\t ts sack cubic wscale:8,7 rto:224 bytes_sent:192833 bytes_acked:192834 bytes_received:5763 segs_out:213\n\
ESTAB 0 0 [::ffff:192.168.0.28]:22 [::ffff:203.0.113.5]:50000 uid:0 ino:777 sk:2 <->\n\
\t ts bytes_acked:10 bytes_received:20\n\
ESTAB 0 0 [fe80::1%wlan0]:5000 [fe80::2%wlan0]:6000 ino:5 sk:3 <->\n";
        let s = parse_ss(t);
        assert_eq!(s.len(), 3);
        assert_eq!(s[0].inode, 38939);
        assert_eq!(s[0].uid, 1000);
        assert_eq!(s[0].sent, 192834);
        assert_eq!(s[0].recv, 5763);
        assert_eq!(s[0].remote, "34.149.66.165".parse::<IpAddr>().unwrap());
        assert_eq!(s[1].local, "192.168.0.28".parse::<IpAddr>().unwrap());
        assert_eq!(s[1].uid, 0);
        assert_eq!(s[2].remote, "fe80::2".parse::<IpAddr>().unwrap());
        assert_eq!(s[0].process, None);
        let p = parse_ss("ESTAB 0 0 192.168.0.28:51472 34.107.243.93:443 users:((\"firefox-bin\",pid=5799,fd=166)) uid:1000 ino:116826 sk:33 <->\n\t bytes_acked:5 bytes_received:7\n");
        assert_eq!((p[0].process.as_deref(), p[0].pid, p[0].recv), (Some("firefox-bin"), Some(5799), 7));
    }

    fn sock(p: &str, inode: u64, state: &str, remote: &str, lport: u16) -> scan::Socket {
        scan::Socket {
            proto: "tcp".into(),
            local_ip: if state == "listen" { "0.0.0.0".parse().unwrap() } else { "192.168.1.2".parse().unwrap() },
            local_port: lport,
            remote_ip: remote.parse().unwrap(),
            remote_port: 443,
            state: state.into(),
            uid: 1000,
            inode,
            pid: Some(1),
            process: Some(p.into()),
            exe: Some(format!("/usr/bin/{p}")),
            cmdline: None,
        }
    }

    #[test]
    fn warns_about_known_bad_servers_once() {
        let dir = std::env::temp_dir().join(format!("ws-bad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let m = Monitor::new(&dir);
        let r = names::Resolver::new();
        let gt = geo::Tables::with_bad("162.243.103.246".parse().unwrap());
        let snap = scan::Snapshot { sockets: vec![sock("curl", 1, "established", "162.243.103.246", 40000)], complete: true, taken_at: 1 };
        // even on the very first look
        let a = m.round(&snap, None, &r, &gt);
        assert_eq!(a.len(), 1);
        assert_eq!(a[0].kind, "bad");
        assert!(a[0].bad.as_deref().unwrap().starts_with("Feodo"));
        assert!(m.round(&snap, None, &r, &gt).is_empty());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn counts_bytes_and_raises_alerts_for_new_things_only() {
        let dir = std::env::temp_dir().join(format!("ws-mon-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let m = Monitor::new(&dir);
        let r = names::Resolver::new();
        let gt = geo::Tables::default();
        let ff = sock("firefox", 1, "established", "142.250.74.14", 40000);
        let snap = |s: Vec<scan::Socket>| scan::Snapshot { sockets: s, complete: true, taken_at: 1 };
        let ss = |inode, sent, recv| SsSock { local: "192.168.1.2".parse().unwrap(), remote: "142.250.74.14".parse().unwrap(), inode, uid: 1000, sent, recv, process: None, pid: None };

        // first look: what's there is known, no alerts, old bytes not counted
        assert!(m.round(&snap(vec![ff.clone()]), Some(&[ss(1, 500, 9000)]), &r, &gt).is_empty());
        // later: only the growth counts
        m.round(&snap(vec![ff.clone()]), Some(&[ss(1, 700, 10000)]), &r, &gt);
        let new = sock("spotify", 2, "established", "35.186.224.25", 40001);
        let door = sock("node", 3, "listen", "0.0.0.0", 3000);
        m.set_trusted("/usr/bin/syncthing", "Syncthing", true);
        let trusted = sock("syncthing", 4, "established", "51.15.1.1", 40002);
        let alerts = m.round(&snap(vec![ff.clone(), new, door, trusted]), Some(&[ss(1, 700, 10000), ss(2, 50, 4000)]), &r, &gt);
        assert_eq!(alerts.len(), 2);
        assert_eq!(m.trusted().len(), 1);
        assert_eq!(m.history(&today()).len(), 3); // firefox, spotify and syncthing (trusted programs are still in the history)
        assert_eq!(alerts.iter().filter(|a| a.kind == "program").count(), 1);
        assert_eq!(alerts.iter().find(|a| a.kind == "door").unwrap().port, Some(3000));

        let u = m.usage(1);
        let today = &u.days[0].programs;
        let f = today.iter().find(|x| x.process.as_deref() == Some("firefox")).unwrap();
        assert_eq!((f.sent, f.recv), (200, 1000));
        let s = today.iter().find(|x| x.process.as_deref() == Some("spotify")).unwrap();
        assert_eq!((s.sent, s.recv), (50, 4000));
        assert_eq!(m.alerts().len(), 2);
        m.mark_seen(None);
        assert!(m.alerts().iter().all(|a| a.seen));

        // spotify lets go of its socket (gone from the snapshot), which still gets its last bytes
        m.round(&snap(vec![ff.clone()]), Some(&[ss(1, 700, 10000), ss(2, 60, 5000)]), &r, &gt);
        let s = m.usage(1).days[0].programs.iter().find(|x| x.process.as_deref() == Some("spotify")).cloned().unwrap();
        assert_eq!((s.sent, s.recv), (60, 5000));
        assert!(m.usage(1).days[0].programs.iter().all(|x| x.process.is_some()));

        // saved and read back
        m.save();
        let again = Monitor::new(&dir);
        assert_eq!(again.alerts().len(), 2);
        assert_eq!(again.usage(1).days[0].programs.len(), 2);
        std::fs::remove_dir_all(&dir).ok();
    }
}
