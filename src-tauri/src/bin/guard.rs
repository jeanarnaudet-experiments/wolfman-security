//! wolfman-security-guard: keeps the programs the user blocked off the network.
//!
//! A small root service (systemd: wolfman-security-guard.service). It reads the block list that only
//! root can change, puts every process of a blocked program into the control group
//! /sys/fs/cgroup/wolfman-blocked as soon as it starts, and keeps a firewall rule in place that
//! refuses connections made from that group (talk inside the computer stays allowed).
//! It writes nothing but that group and that rule.

#[allow(dead_code)]
#[path = "../blocklist.rs"]
mod blocklist;
#[allow(dead_code)]
#[path = "../scan.rs"]
mod scan;

use blocklist::{BlockList, CGROUP_DIR, LIST_PATH};
use std::collections::HashMap;
use std::io::Write;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};

/// How often new processes are looked for. A program needs longer than this to start talking.
const TICK: Duration = Duration::from_millis(200);
const FULL_RECHECK: Duration = Duration::from_secs(5);

fn log(msg: &str) {
    eprintln!("{msg}");
}

fn apply_rules() -> bool {
    let child = Command::new("/usr/sbin/nft")
        .args(["-f", "-"])
        .env_clear()
        .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn();
    let Ok(mut child) = child else {
        log("can't run nft");
        return false;
    };
    let _ = child.stdin.take().unwrap().write_all(blocklist::nft_rules().as_bytes());
    match child.wait_with_output() {
        Ok(o) if o.status.success() => true,
        Ok(o) => {
            log(&format!("nft failed: {}", String::from_utf8_lossy(&o.stderr).trim()));
            false
        }
        Err(e) => {
            log(&format!("nft failed: {e}"));
            false
        }
    }
}

fn ensure_group() -> bool {
    std::fs::create_dir_all(CGROUP_DIR).is_ok()
}

fn exe_of(pid: u32) -> Option<String> {
    std::fs::read_link(format!("/proc/{pid}/exe"))
        .ok()
        .map(|p| p.to_string_lossy().trim_end_matches(" (deleted)").to_string())
}

fn in_group(pid: u32) -> bool {
    std::fs::read_to_string(format!("/proc/{pid}/cgroup"))
        .map(|t| t.lines().any(|l| l.starts_with("0::") && l.contains(&format!("/{}", blocklist::CGROUP_NAME))))
        .unwrap_or(false)
}

fn move_to(dir: &str, pid: u32) -> bool {
    std::fs::OpenOptions::new()
        .write(true)
        .open(format!("{dir}/cgroup.procs"))
        .and_then(|mut f| f.write_all(pid.to_string().as_bytes()))
        .is_ok()
}

/// Ends the connections a process already had before it was held back (new ones are refused by the rule).
fn cut_connections(pid: u32) {
    let inodes: std::collections::HashSet<u64> = std::fs::read_dir(format!("/proc/{pid}/fd"))
        .map(|rd| {
            rd.flatten()
                .filter_map(|e| {
                    let l = std::fs::read_link(e.path()).ok()?;
                    l.to_str()?.strip_prefix("socket:[")?.strip_suffix(']')?.parse().ok()
                })
                .collect()
        })
        .unwrap_or_default();
    if inodes.is_empty() {
        return;
    }
    for (file, v6) in [("tcp", false), ("tcp6", true)] {
        let Ok(text) = std::fs::read_to_string(format!("/proc/net/{file}")) else { continue };
        for s in scan::parse_proc_net(&text, "tcp", v6) {
            let remote_local = s.remote_ip.to_canonical().is_loopback() || s.remote_ip.is_unspecified();
            if s.state == "listen" || remote_local || !inodes.contains(&s.inode) {
                continue;
            }
            let filter = format!("sport = :{} and dport = :{}", s.local_port, s.remote_port);
            let _ = Command::new("/usr/bin/ss")
                .args(["-K", "-tnH", &filter])
                .env_clear()
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
}

fn pids() -> Vec<u32> {
    std::fs::read_dir("/proc")
        .map(|rd| rd.flatten().filter_map(|e| e.file_name().to_str()?.parse().ok()).collect())
        .unwrap_or_default()
}

fn list_mtime() -> Option<SystemTime> {
    std::fs::metadata(LIST_PATH).and_then(|m| m.modified()).ok()
}

fn main() {
    let mut list = BlockList::load();
    let mut mtime = list_mtime();
    let mut ready = ensure_group() && apply_rules();
    if !ready {
        log("couldn't set up blocking; will retry");
    }
    // pid → its program file, for processes already looked at
    let mut seen: HashMap<u32, Option<String>> = HashMap::new();
    let mut last_full = Instant::now();
    loop {
        if !ready {
            ready = ensure_group() && apply_rules();
        }
        let m = list_mtime();
        let changed = m != mtime;
        if changed {
            mtime = m;
            let old = std::mem::replace(&mut list, BlockList::load());
            // programs taken off the list leave the group (their open connections stay blocked until restarted)
            for b in old.programs.iter().filter(|b| !list.contains(&b.exe)) {
                for pid in pids() {
                    if exe_of(pid).as_deref() == Some(b.exe.as_str()) && in_group(pid) {
                        move_to("/sys/fs/cgroup", pid);
                    }
                }
            }
        }
        let full = changed || last_full.elapsed() >= FULL_RECHECK;
        if full {
            seen.clear();
            last_full = Instant::now();
        }
        if ready && !list.programs.is_empty() {
            let now = pids();
            for &pid in &now {
                if seen.contains_key(&pid) {
                    continue;
                }
                let exe = exe_of(pid);
                if let Some(e) = &exe {
                    if list.contains(e) && !in_group(pid) {
                        if move_to(CGROUP_DIR, pid) {
                            cut_connections(pid);
                        } else {
                            log(&format!("couldn't hold back process {pid} ({e})"));
                        }
                    }
                }
                seen.insert(pid, exe);
            }
            if seen.len() > now.len() * 2 + 1000 {
                let alive: std::collections::HashSet<u32> = now.into_iter().collect();
                seen.retain(|p, _| alive.contains(p));
            }
        }
        std::thread::sleep(TICK);
    }
}
