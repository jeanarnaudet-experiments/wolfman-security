//! Reads the computer's network sockets and which program owns each one, straight from /proc.
//!
//! This file is shared by the app and by the small admin helper (src/bin/helper.rs), so it must
//! not use anything but std and serde. Run as a normal user it sees the owners of that user's own
//! programs only; run as root (the helper) it sees every program.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Socket {
    /// "tcp" or "udp"
    pub proto: String,
    pub local_ip: IpAddr,
    pub local_port: u16,
    pub remote_ip: IpAddr,
    pub remote_port: u16,
    /// "listen" (waiting for others), "established" (talking), "connecting" or "closing"
    pub state: String,
    /// The user account the socket belongs to.
    pub uid: u32,
    pub inode: u64,
    /// The program that has the socket open, when we are allowed to see it.
    pub pid: Option<u32>,
    pub process: Option<String>,
    pub exe: Option<String>,
    pub cmdline: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Snapshot {
    pub sockets: Vec<Socket>,
    /// True when the owner of every program was visible (we ran as root, or nothing was hidden).
    pub complete: bool,
    /// Milliseconds since 1970.
    pub taken_at: u64,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Everything the computer has open on the network right now.
pub fn snapshot() -> Snapshot {
    let mut sockets = Vec::new();
    for (file, proto, v6) in [
        ("/proc/net/tcp", "tcp", false),
        ("/proc/net/tcp6", "tcp", true),
        ("/proc/net/udp", "udp", false),
        ("/proc/net/udp6", "udp", true),
    ] {
        if let Ok(text) = fs::read_to_string(file) {
            sockets.extend(parse_proc_net(&text, proto, v6));
        }
    }
    let (owners, complete) = socket_owners();
    let mut info: HashMap<u32, (Option<String>, Option<String>, Option<String>)> = HashMap::new();
    for s in &mut sockets {
        if let Some(&pid) = owners.get(&s.inode) {
            let (comm, exe, cmd) = info.entry(pid).or_insert_with(|| process_info(pid)).clone();
            s.pid = Some(pid);
            s.process = comm;
            s.exe = exe;
            s.cmdline = cmd;
        }
    }
    Snapshot { sockets, complete, taken_at: now_ms() }
}

/// Parses one of /proc/net/{tcp,tcp6,udp,udp6}.
pub fn parse_proc_net(text: &str, proto: &str, v6: bool) -> Vec<Socket> {
    let mut out = Vec::new();
    for line in text.lines().skip(1) {
        let f: Vec<&str> = line.split_whitespace().collect();
        if f.len() < 10 {
            continue;
        }
        let (Some((lip, lport)), Some((rip, rport))) = (parse_endpoint(f[1], v6), parse_endpoint(f[2], v6)) else {
            continue;
        };
        let st = u8::from_str_radix(f[3], 16).unwrap_or(0);
        let state = if proto == "tcp" {
            match st {
                0x0A => "listen",
                0x01 => "established",
                0x02 | 0x03 => "connecting",
                _ => "closing",
            }
        } else if st == 0x01 {
            "established"
        } else if rport == 0 {
            "listen"
        } else {
            "closing"
        };
        let inode: u64 = f[9].parse().unwrap_or(0);
        // TIME_WAIT and friends have no owner any more (inode 0): the conversation is over
        if inode == 0 && state != "listen" {
            continue;
        }
        out.push(Socket {
            proto: proto.to_string(),
            local_ip: lip,
            local_port: lport,
            remote_ip: rip,
            remote_port: rport,
            state: state.to_string(),
            uid: f[7].parse().unwrap_or(u32::MAX),
            inode,
            pid: None,
            process: None,
            exe: None,
            cmdline: None,
        });
    }
    out
}

/// "0100007F:0277" → 127.0.0.1:631. Addresses are stored as 32-bit words in host (little-endian) order.
pub fn parse_endpoint(s: &str, v6: bool) -> Option<(IpAddr, u16)> {
    let (a, p) = s.split_once(':')?;
    let port = u16::from_str_radix(p, 16).ok()?;
    let ip = if !v6 {
        let w = u32::from_str_radix(a, 16).ok()?;
        IpAddr::V4(Ipv4Addr::from(w.to_le_bytes()))
    } else {
        if a.len() != 32 {
            return None;
        }
        let mut bytes = [0u8; 16];
        for i in 0..4 {
            let w = u32::from_str_radix(&a[i * 8..i * 8 + 8], 16).ok()?;
            bytes[i * 4..i * 4 + 4].copy_from_slice(&w.to_le_bytes());
        }
        let v6 = Ipv6Addr::from(bytes);
        // an IPv4 address seen through an IPv6 socket
        match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => IpAddr::V6(v6),
        }
    };
    Some((ip, port))
}

/// Socket inode → process id, for every process whose open files we may look at.
/// The flag is false when some processes were hidden from us.
fn socket_owners() -> (HashMap<u64, u32>, bool) {
    let mut map = HashMap::new();
    let mut complete = true;
    let Ok(dir) = fs::read_dir("/proc") else { return (map, false) };
    for entry in dir.flatten() {
        let Some(pid) = entry.file_name().to_str().and_then(|s| s.parse::<u32>().ok()) else { continue };
        let fds = match fs::read_dir(format!("/proc/{pid}/fd")) {
            Ok(d) => d,
            Err(e) => {
                // a process that ended while we looked is not hidden
                if e.kind() == std::io::ErrorKind::PermissionDenied {
                    complete = false;
                }
                continue;
            }
        };
        for fd in fds.flatten() {
            if let Ok(target) = fs::read_link(fd.path()) {
                let t = target.to_string_lossy();
                if let Some(n) = t.strip_prefix("socket:[").and_then(|r| r.strip_suffix(']')) {
                    if let Ok(inode) = n.parse::<u64>() {
                        map.entry(inode).or_insert(pid);
                    }
                }
            }
        }
    }
    (map, complete)
}

/// Short name, program file and command line of a process.
fn process_info(pid: u32) -> (Option<String>, Option<String>, Option<String>) {
    let comm = fs::read_to_string(format!("/proc/{pid}/comm")).ok().map(|s| s.trim().to_string());
    let exe = fs::read_link(format!("/proc/{pid}/exe"))
        .ok()
        .map(|p| p.to_string_lossy().trim_end_matches(" (deleted)").to_string());
    let cmdline: Option<String> = fs::read(format!("/proc/{pid}/cmdline")).ok().map(|b| {
        let s: String = b
            .split(|&c| c == 0)
            .filter(|a| !a.is_empty())
            .map(|a| String::from_utf8_lossy(a).into_owned())
            .collect::<Vec<_>>()
            .join(" ");
        s.chars().take(400).collect()
    });
    (comm, exe, cmdline.filter(|s| !s.is_empty()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_ipv4_and_ipv6_endpoints() {
        assert_eq!(parse_endpoint("0100007F:0277", false), Some(("127.0.0.1".parse().unwrap(), 631)));
        assert_eq!(parse_endpoint("00000000:0016", false), Some(("0.0.0.0".parse().unwrap(), 22)));
        assert_eq!(
            parse_endpoint("00000000000000000000000001000000:0277", true),
            Some(("::1".parse().unwrap(), 631))
        );
        // ::ffff:192.168.1.10 shows as the IPv4 address
        assert_eq!(
            parse_endpoint("0000000000000000FFFF00000A01A8C0:01BB", true),
            Some(("192.168.1.10".parse().unwrap(), 443))
        );
        assert_eq!(parse_endpoint("zz:01", false), None);
    }

    #[test]
    fn parses_proc_net_tcp() {
        let text = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 0100007F:0277 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 10014 1 0 100 0 0 10 0\n\
   1: 0A01A8C0:D2F0 22D8FA8E:01BB 01 00000000:00000000 02:000A7B2C 00000000  1000        0 55555 2 0 20 4 30 10 -1\n\
   2: 0A01A8C0:D2F2 22D8FA8E:01BB 06 00000000:00000000 03:00000F2B 00000000     0        0 0 3 0\n";
        let s = parse_proc_net(text, "tcp", false);
        assert_eq!(s.len(), 2, "the TIME_WAIT line is left out");
        assert_eq!(s[0].state, "listen");
        assert_eq!(s[0].local_port, 631);
        assert_eq!(s[1].state, "established");
        assert_eq!(s[1].uid, 1000);
        assert_eq!(s[1].remote_ip, "142.250.216.34".parse::<IpAddr>().unwrap());
        assert_eq!(s[1].remote_port, 443);
    }

    #[test]
    fn udp_without_a_partner_is_listening() {
        let text = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode ref pointer drops\n\
  1: 00000000:14E9 00000000:0000 07 00000000:00000000 00:00000000 00000000   108        0 4242 2 0 0\n";
        let s = parse_proc_net(text, "udp", false);
        assert_eq!(s[0].state, "listen");
        assert_eq!(s[0].local_port, 5353);
    }

    #[test]
    fn snapshot_of_this_machine_works() {
        let snap = snapshot();
        assert!(snap.taken_at > 0);
    }
}
