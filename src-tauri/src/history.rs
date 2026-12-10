//! History: what connected where, so the user can look back (for example at last night).
//!
//! Fed by the background watcher every few seconds. Connections from the same program to the same
//! address and port are merged into one entry while they keep coming back within MERGE, so a
//! browser loading a page is one line, not a hundred. One file per day, kept KEEP_DAYS days.

use crate::{geo, names, scan, scope};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

const MERGE_MS: u64 = 10 * 60 * 1000;
const KEEP_DAYS: i64 = 30;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Entry {
    /// First and last time it was seen (ms since 1970).
    pub first: u64,
    pub last: u64,
    /// How many separate connections were merged into this entry.
    pub count: u32,
    pub process: Option<String>,
    pub exe: Option<String>,
    pub app_name: Option<String>,
    pub user: String,
    pub uid: u32,
    /// "out": this program started it; "in": another computer connected to this one.
    pub dir: String,
    pub proto: String,
    pub remote_ip: String,
    pub remote_host: Option<String>,
    /// "internet" or "lan"
    pub scope: String,
    /// The other side's port for "out", this computer's door for "in".
    pub port: u16,
    /// Country the address is registered in ("DE"), for internet addresses.
    #[serde(default)]
    pub country: Option<String>,
    /// The public list of known bad servers it is on, if any.
    #[serde(default)]
    pub bad: Option<String>,
}

pub struct History {
    dir: PathBuf,
    /// The day `entries` belong to ("2026-12-10").
    day: String,
    entries: Vec<Entry>,
    /// Merge key → index in `entries`.
    open: HashMap<String, usize>,
    /// Sockets seen in the last round, so a connection that stays open isn't counted twice.
    prev_inodes: HashSet<u64>,
    dirty: bool,
}

fn day_of(ms: u64) -> String {
    chrono::DateTime::from_timestamp_millis(ms as i64)
        .map(|t| t.with_timezone(&chrono::Local).format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

fn valid_day(day: &str) -> bool {
    chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_ok()
}

impl History {
    pub fn new(data_dir: &Path) -> History {
        let dir = data_dir.join("history");
        let _ = std::fs::create_dir_all(&dir);
        let day = day_of(scan::now_ms());
        let entries = read_day(&dir, &day);
        let mut h = History { dir, day, entries, open: HashMap::new(), prev_inodes: HashSet::new(), dirty: false };
        h.reindex();
        h.prune();
        h
    }

    fn reindex(&mut self) {
        self.open = self.entries.iter().enumerate().map(|(i, e)| (merge_key(e), i)).collect();
    }

    fn prune(&self) {
        let cutoff = (chrono::Local::now().date_naive() - chrono::Duration::days(KEEP_DAYS)).format("%Y-%m-%d").to_string();
        if let Ok(rd) = std::fs::read_dir(&self.dir) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if let Some(d) = name.strip_suffix(".json") {
                    if valid_day(d) && d < cutoff.as_str() {
                        let _ = std::fs::remove_file(e.path());
                    }
                }
            }
        }
    }

    /// One look at the computer's connections.
    pub fn record(&mut self, snap: &scan::Snapshot, now: u64, resolver: &names::Resolver, geo: &geo::Tables) {
        let today = day_of(now);
        if today != self.day {
            self.save();
            self.day = today;
            self.entries.clear();
            self.open.clear();
            self.prune();
        }
        let listening: HashSet<(String, u16)> =
            snap.sockets.iter().filter(|s| s.state == "listen").map(|s| (s.proto.clone(), s.local_port)).collect();
        let mut inodes = HashSet::new();
        for s in &snap.sockets {
            if s.state != "established" && s.state != "connecting" {
                continue;
            }
            let sc = scope(&s.remote_ip);
            if sc != "internet" && sc != "lan" {
                continue;
            }
            inodes.insert(s.inode);
            let incoming = s.proto == "tcp" && listening.contains(&("tcp".to_string(), s.local_port));
            let e = Entry {
                first: now,
                last: now,
                count: 1,
                process: s.process.clone(),
                exe: s.exe.clone(),
                app_name: None,
                user: String::new(),
                uid: s.uid,
                dir: if incoming { "in" } else { "out" }.into(),
                proto: s.proto.clone(),
                remote_ip: s.remote_ip.to_canonical().to_string(),
                remote_host: None,
                scope: sc.into(),
                port: if incoming { s.local_port } else { s.remote_port },
                country: None,
                bad: None,
            };
            let key = merge_key(&e);
            let new_conn = !self.prev_inodes.contains(&s.inode);
            match self.open.get(&key).copied() {
                Some(i) if now.saturating_sub(self.entries[i].last) <= MERGE_MS => {
                    let x = &mut self.entries[i];
                    x.last = now;
                    if new_conn {
                        x.count += 1;
                    }
                    if x.remote_host.is_none() {
                        x.remote_host = resolver.lookup(s.remote_ip);
                    }
                }
                _ => {
                    let e = Entry {
                        app_name: names::app_name(s.process.as_deref(), s.exe.as_deref()),
                        user: names::user_name(s.uid),
                        remote_host: resolver.lookup(s.remote_ip),
                        country: (sc == "internet").then(|| geo.country(s.remote_ip)).flatten(),
                        bad: (sc == "internet").then(|| geo.bad(s.remote_ip)).flatten().map(str::to_string),
                        ..e
                    };
                    self.entries.push(e);
                    self.open.insert(key, self.entries.len() - 1);
                }
            }
            self.dirty = true;
        }
        self.prev_inodes = inodes;
    }

    pub fn save(&mut self) {
        if !self.dirty {
            return;
        }
        if let Ok(json) = serde_json::to_string(&self.entries) {
            let p = self.dir.join(format!("{}.json", self.day));
            let tmp = p.with_extension("tmp");
            if std::fs::write(&tmp, json).is_ok() && std::fs::rename(&tmp, &p).is_ok() {
                self.dirty = false;
            }
        }
    }

    /// Everything recorded on one day, newest first.
    pub fn day(&self, day: &str) -> Vec<Entry> {
        let mut v = if day == self.day { self.entries.clone() } else if valid_day(day) { read_day(&self.dir, day) } else { Vec::new() };
        v.sort_by(|a, b| b.last.cmp(&a.last));
        v
    }

    /// The days that have a history, newest first.
    pub fn days(&self) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(&self.dir)
            .map(|rd| {
                rd.flatten()
                    .filter_map(|e| e.file_name().to_string_lossy().strip_suffix(".json").map(str::to_string))
                    .filter(|d| valid_day(d))
                    .collect()
            })
            .unwrap_or_default();
        if !self.entries.is_empty() && !out.contains(&self.day) {
            out.push(self.day.clone());
        }
        out.sort();
        out.reverse();
        out
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.open.clear();
        if let Ok(rd) = std::fs::read_dir(&self.dir) {
            for e in rd.flatten() {
                let _ = std::fs::remove_file(e.path());
            }
        }
        self.dirty = false;
    }
}

fn merge_key(e: &Entry) -> String {
    format!("{}|{}|{}|{}|{}|{}|{}", e.process.as_deref().unwrap_or(""), e.exe.as_deref().unwrap_or(""), e.uid, e.dir, e.proto, e.remote_ip, e.port)
}

fn read_day(dir: &Path, day: &str) -> Vec<Entry> {
    std::fs::read_to_string(dir.join(format!("{day}.json"))).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sock(p: &str, inode: u64, remote: &str, rport: u16) -> scan::Socket {
        scan::Socket {
            proto: "tcp".into(),
            local_ip: "192.168.1.2".parse().unwrap(),
            local_port: 40000 + inode as u16,
            remote_ip: remote.parse().unwrap(),
            remote_port: rport,
            state: "established".into(),
            uid: 1000,
            inode,
            pid: Some(1),
            process: Some(p.into()),
            exe: Some(format!("/usr/bin/{p}")),
            cmdline: None,
        }
    }

    #[test]
    fn merges_repeated_connections_and_splits_after_a_pause() {
        let dir = std::env::temp_dir().join(format!("ws-hist-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let r = names::Resolver::new();
        let g = geo::Tables::default();
        let mut h = History::new(&dir);
        let snap = |s: Vec<scan::Socket>| scan::Snapshot { sockets: s, complete: true, taken_at: 1 };
        let t0 = chrono::Local::now().timestamp_millis() as u64 - 3_600_000;
        let t0 = t0.max(day_start_ms() + 1000);
        // one connection that stays open over three looks: one entry, counted once
        for i in 0..3 {
            h.record(&snap(vec![sock("firefox", 1, "142.250.74.14", 443)]), t0 + i * 3000, &r, &g);
        }
        // a new connection to the same place shortly after: same entry, counted twice
        h.record(&snap(vec![sock("firefox", 2, "142.250.74.14", 443)]), t0 + 60_000, &r, &g);
        // talk to the home network and to localhost (ignored)
        h.record(&snap(vec![sock("warpinator", 3, "192.168.1.9", 42000), sock("code", 4, "127.0.0.1", 9000)]), t0 + 61_000, &r, &g);
        // the same place again after a long pause: a new entry
        h.record(&snap(vec![sock("firefox", 5, "142.250.74.14", 443)]), t0 + 61_000 + MERGE_MS + 1, &r, &g);
        let today = day_of(t0);
        let v = h.day(&today);
        assert_eq!(v.len(), 3, "{v:#?}");
        let ff: Vec<&Entry> = v.iter().filter(|e| e.process.as_deref() == Some("firefox")).collect();
        assert_eq!(ff.len(), 2);
        assert_eq!(ff[1].count, 2);
        assert_eq!(ff[1].first, t0);
        assert_eq!(ff[1].last, t0 + 60_000);
        assert_eq!(v.iter().find(|e| e.process.as_deref() == Some("warpinator")).unwrap().scope, "lan");

        h.save();
        let again = History::new(&dir);
        assert_eq!(again.day(&today).len(), 3);
        assert_eq!(again.days(), vec![today]);
        std::fs::remove_dir_all(&dir).ok();
    }

    fn day_start_ms() -> u64 {
        let d = chrono::Local::now().date_naive().and_hms_opt(0, 0, 0).unwrap();
        d.and_local_timezone(chrono::Local).unwrap().timestamp_millis() as u64
    }
}

#[cfg(test)]
mod machine {
    use super::*;

    /// Run by hand: cargo test records_this_machine -- --ignored --nocapture
    #[test]
    #[ignore]
    fn records_this_machine() {
        let dir = std::env::temp_dir().join(format!("ws-hist-real-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let r = names::Resolver::new();
        let g = geo::Tables::default();
        let mut h = History::new(&dir);
        for _ in 0..3 {
            h.record(&scan::snapshot(), scan::now_ms(), &r, &g);
            std::thread::sleep(std::time::Duration::from_millis(1500));
        }
        for e in h.day(&day_of(scan::now_ms())) {
            println!("{:?} {} {} → {} {:?}:{} ×{}", e.process, e.user, e.dir, e.scope, e.remote_host.as_deref().unwrap_or(&e.remote_ip), e.port, e.count);
        }
        std::fs::remove_dir_all(&dir).ok();
    }
}
