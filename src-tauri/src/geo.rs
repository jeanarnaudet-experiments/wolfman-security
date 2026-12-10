//! Where an internet address is (its country), and whether it's on a public list of known bad servers.
//!
//! Everything is looked up offline, from lists the app downloads once a day into its data folder:
//!   - country per address range: iptoasn.com (public domain, PDDL)
//!   - botnet control servers: abuse.ch Feodo Tracker (CC0)
//!   - hijacked address ranges used by criminals: Spamhaus DROP
//!   - known attacking or compromised hosts: Emerging Threats (Proofpoint)
//! Downloading a list tells those sites nothing about this computer's connections.

use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime};

struct Source {
    file: &'static str,
    url: &'static str,
    /// Re-download when the saved copy is older than this.
    max_age: Duration,
}

const DAY: Duration = Duration::from_secs(24 * 3600);

const SOURCES: &[Source] = &[
    Source { file: "ip2country-v4.tsv.gz", url: "https://iptoasn.com/data/ip2country-v4.tsv.gz", max_age: Duration::from_secs(7 * 24 * 3600) },
    Source { file: "ip2country-v6.tsv.gz", url: "https://iptoasn.com/data/ip2country-v6.tsv.gz", max_age: Duration::from_secs(7 * 24 * 3600) },
    Source { file: "feodo.txt", url: "https://feodotracker.abuse.ch/downloads/ipblocklist.txt", max_age: DAY },
    Source { file: "drop_v4.json", url: "https://www.spamhaus.org/drop/drop_v4.json", max_age: DAY },
    Source { file: "drop_v6.json", url: "https://www.spamhaus.org/drop/drop_v6.json", max_age: DAY },
    Source { file: "et-compromised.txt", url: "https://rules.emergingthreats.net/blockrules/compromised-ips.txt", max_age: DAY },
];

/// Names of the bad-server lists, as shown to the user.
pub const FEODO: &str = "Feodo Tracker: servers that control networks of infected computers";
pub const DROP: &str = "Spamhaus DROP: address ranges taken over by criminals";
pub const ET: &str = "Emerging Threats: computers known to attack others";

#[derive(Default)]
pub struct Tables {
    v4: Vec<(u32, u32, [u8; 2])>,
    v6: Vec<(u128, u128, [u8; 2])>,
    bad_ips: HashMap<IpAddr, &'static str>,
    /// Non-overlapping ranges, sorted by start; IPv4 as IPv4-mapped IPv6 numbers.
    bad_ranges: Vec<(u128, u128, &'static str)>,
    pub bad_count: usize,
}

fn v6num(ip: IpAddr) -> u128 {
    match ip {
        IpAddr::V4(v4) => u128::from(v4.to_ipv6_mapped()),
        IpAddr::V6(v6) => u128::from(v6),
    }
}

fn find<T: Copy + Ord, V: Copy>(ranges: &[(T, T, V)], x: T) -> Option<V> {
    let i = ranges.partition_point(|r| r.0 <= x);
    let r = ranges.get(i.checked_sub(1)?)?;
    (x <= r.1).then_some(r.2)
}

impl Tables {
    /// Two-letter country code (e.g. "DE"), if known.
    pub fn country(&self, ip: IpAddr) -> Option<String> {
        let cc = match ip.to_canonical() {
            IpAddr::V4(v4) => find(&self.v4, u32::from(v4)),
            IpAddr::V6(v6) => find(&self.v6, u128::from(v6)),
        }?;
        Some(String::from_utf8_lossy(&cc).into_owned())
    }

    /// The list a bad address is on, if it is on one.
    pub fn bad(&self, ip: IpAddr) -> Option<&'static str> {
        let ip = ip.to_canonical();
        self.bad_ips.get(&ip).copied().or_else(|| find(&self.bad_ranges, v6num(ip)))
    }

    /// Tables that know one bad address (for tests elsewhere).
    #[cfg(test)]
    pub fn with_bad(ip: IpAddr) -> Tables {
        let mut t = Tables::default();
        t.bad_ips.insert(ip, FEODO);
        t
    }

    pub fn has_countries(&self) -> bool {
        !self.v4.is_empty()
    }
}

// ---------------------------------------------------------------------------------------------
// Reading the lists

fn read_gz(p: &Path) -> Option<String> {
    let mut s = String::new();
    GzDecoder::new(std::fs::File::open(p).ok()?).read_to_string(&mut s).ok()?;
    Some(s)
}

pub fn parse_countries_v4(text: &str) -> Vec<(u32, u32, [u8; 2])> {
    let mut v: Vec<_> = text
        .lines()
        .filter_map(|l| {
            let mut it = l.split('\t');
            let a: Ipv4Addr = it.next()?.parse().ok()?;
            let b: Ipv4Addr = it.next()?.parse().ok()?;
            let cc = it.next()?.as_bytes();
            (cc.len() == 2).then(|| (u32::from(a), u32::from(b), [cc[0], cc[1]]))
        })
        .collect();
    v.sort_unstable_by_key(|r| r.0);
    v
}

pub fn parse_countries_v6(text: &str) -> Vec<(u128, u128, [u8; 2])> {
    let mut v: Vec<_> = text
        .lines()
        .filter_map(|l| {
            let mut it = l.split('\t');
            let a: Ipv6Addr = it.next()?.parse().ok()?;
            let b: Ipv6Addr = it.next()?.parse().ok()?;
            let cc = it.next()?.as_bytes();
            (cc.len() == 2).then(|| (u128::from(a), u128::from(b), [cc[0], cc[1]]))
        })
        .collect();
    v.sort_unstable_by_key(|r| r.0);
    v
}

/// "1.10.16.0/20" → first and last address as IPv6 numbers.
fn cidr(s: &str) -> Option<(u128, u128)> {
    let (ip, bits) = s.split_once('/')?;
    let ip: IpAddr = ip.parse().ok()?;
    let bits: u32 = bits.parse().ok()?;
    let (n, total) = match ip {
        IpAddr::V4(_) => (v6num(ip), 32),
        IpAddr::V6(_) => (v6num(ip), 128),
    };
    if bits > total {
        return None;
    }
    let host = total - bits;
    let mask = if host == 128 { u128::MAX } else { (1u128 << host) - 1 };
    Some((n & !mask, n | mask))
}

#[derive(Deserialize)]
struct DropLine {
    cidr: Option<String>,
}

pub fn parse_drop(text: &str) -> Vec<(u128, u128)> {
    text.lines().filter_map(|l| serde_json::from_str::<DropLine>(l).ok()?.cidr).filter_map(|c| cidr(&c)).collect()
}

pub fn parse_ip_list(text: &str) -> Vec<IpAddr> {
    text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).filter_map(|l| l.parse().ok()).collect()
}

pub fn load(dir: &Path) -> Tables {
    let mut t = Tables::default();
    if let Some(s) = read_gz(&dir.join("ip2country-v4.tsv.gz")) {
        t.v4 = parse_countries_v4(&s);
    }
    if let Some(s) = read_gz(&dir.join("ip2country-v6.tsv.gz")) {
        t.v6 = parse_countries_v6(&s);
    }
    let text = |f: &str| std::fs::read_to_string(dir.join(f)).unwrap_or_default();
    for ip in parse_ip_list(&text("et-compromised.txt")) {
        t.bad_ips.insert(ip, ET);
    }
    // botnet control servers win over the general list
    for ip in parse_ip_list(&text("feodo.txt")) {
        t.bad_ips.insert(ip, FEODO);
    }
    let mut ranges: Vec<(u128, u128, &'static str)> = parse_drop(&text("drop_v4.json")).into_iter().chain(parse_drop(&text("drop_v6.json"))).map(|(a, b)| (a, b, DROP)).collect();
    ranges.sort_unstable_by_key(|r| r.0);
    // keep them non-overlapping, so a lookup only needs the range just before the address
    let mut merged: Vec<(u128, u128, &'static str)> = Vec::with_capacity(ranges.len());
    for r in ranges {
        match merged.last_mut() {
            Some(last) if r.0 <= last.1 => last.1 = last.1.max(r.1),
            _ => merged.push(r),
        }
    }
    t.bad_count = t.bad_ips.len() + merged.len();
    t.bad_ranges = merged;
    t
}

// ---------------------------------------------------------------------------------------------
// Keeping them fresh

#[derive(Serialize, Clone, Default)]
pub struct Status {
    /// When the country list / the bad-server lists were last downloaded (ms since 1970), if ever.
    pub countries_updated: Option<u64>,
    pub bad_updated: Option<u64>,
    /// How many bad addresses and ranges are known.
    pub bad_count: usize,
    pub updating: bool,
    pub error: Option<String>,
}

#[derive(Clone)]
pub struct Geo {
    pub tables: Arc<RwLock<Tables>>,
    status: Arc<RwLock<Status>>,
    dir: PathBuf,
}

fn modified_ms(p: &Path) -> Option<u64> {
    std::fs::metadata(p).and_then(|m| m.modified()).ok()?.duration_since(SystemTime::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
}

fn age(p: &Path) -> Option<Duration> {
    std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok())
}

fn download(url: &str, to: &Path) -> Result<(), String> {
    let tmp = to.with_extension("part");
    let out = Command::new("curl")
        .args(["-fsSL", "--max-time", "180", "--retry", "2", "-A", "WolfmanSecurity", "-o"])
        .arg(&tmp)
        .arg(url)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("curl isn't available: {e}"))?;
    if !out.status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("couldn't download {url}"));
    }
    std::fs::rename(&tmp, to).map_err(|e| e.to_string())
}

impl Geo {
    pub fn new(data_dir: &Path) -> Geo {
        let dir = data_dir.join("lists");
        let _ = std::fs::create_dir_all(&dir);
        // the lists are read in the background (start), so the window opens right away
        Geo { tables: Arc::new(RwLock::new(Tables::default())), status: Arc::new(RwLock::new(Status::default())), dir }
    }

    fn refresh_status(&self, error: Option<String>) {
        let bad = self.tables.read().unwrap().bad_count;
        let mut s = self.status.write().unwrap();
        s.countries_updated = modified_ms(&self.dir.join("ip2country-v4.tsv.gz"));
        s.bad_updated = modified_ms(&self.dir.join("feodo.txt"));
        s.bad_count = bad;
        s.error = error;
    }

    pub fn status(&self) -> Status {
        self.status.read().unwrap().clone()
    }

    /// Downloads the lists that are out of date (or all, when `force`), then reads them again.
    pub fn update(&self, force: bool) {
        {
            let mut s = self.status.write().unwrap();
            if s.updating {
                return;
            }
            s.updating = true;
        }
        let mut changed = false;
        let mut error = None;
        for src in SOURCES {
            let p = self.dir.join(src.file);
            if !force && age(&p).is_some_and(|a| a < src.max_age) {
                continue;
            }
            match download(src.url, &p) {
                Ok(()) => changed = true,
                Err(e) => error = Some(e),
            }
        }
        if changed {
            let t = load(&self.dir);
            *self.tables.write().unwrap() = t;
        }
        self.refresh_status(error.map(|e| format!("Some lists couldn't be updated ({e}). The last copies are still used.")));
        self.status.write().unwrap().updating = false;
    }

    /// Keeps the lists fresh in the background, while `enabled()` says so.
    pub fn start(&self, enabled: impl Fn() -> bool + Send + 'static) {
        let me = self.clone();
        std::thread::spawn(move || {
            let t = load(&me.dir);
            *me.tables.write().unwrap() = t;
            me.refresh_status(None);
            loop {
                if enabled() {
                    me.update(false);
                }
                std::thread::sleep(Duration::from_secs(3600));
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_up_countries_and_bad_servers() {
        let mut t = Tables {
            v4: parse_countries_v4("1.0.0.0\t1.0.0.255\tUS\n1.0.1.0\t1.0.3.255\tNone\n1.0.4.0\t1.0.7.255\tAU\n"),
            v6: parse_countries_v6("2001:268:fd0f::\t2001:268:ffff:ffff:ffff:ffff:ffff:ffff\tJP\n"),
            ..Default::default()
        };
        assert_eq!(t.country("1.0.5.9".parse().unwrap()).as_deref(), Some("AU"));
        assert_eq!(t.country("1.0.2.1".parse().unwrap()), None);
        assert_eq!(t.country("9.9.9.9".parse().unwrap()), None);
        assert_eq!(t.country("::ffff:1.0.0.7".parse().unwrap()).as_deref(), Some("US"));
        assert_eq!(t.country("2001:268:fd10::1".parse().unwrap()).as_deref(), Some("JP"));

        let drop = parse_drop("{\"cidr\":\"1.10.16.0/20\",\"sblid\":\"SBL1\"}\n{\"type\":\"metadata\",\"timestamp\":1}\n{\"cidr\":\"2a06:5280::/29\"}\n");
        assert_eq!(drop.len(), 2);
        t.bad_ranges = drop.into_iter().map(|(a, b)| (a, b, DROP)).collect();
        t.bad_ranges.sort_unstable_by_key(|r| r.0);
        for ip in parse_ip_list("# Feodo\n162.243.103.246\n\n") {
            t.bad_ips.insert(ip, FEODO);
        }
        assert_eq!(t.bad("1.10.31.255".parse().unwrap()), Some(DROP));
        assert_eq!(t.bad("1.10.32.0".parse().unwrap()), None);
        assert_eq!(t.bad("2a06:5281::1".parse().unwrap()), Some(DROP));
        assert_eq!(t.bad("::ffff:162.243.103.246".parse().unwrap()), Some(FEODO));
        assert_eq!(t.bad("8.8.8.8".parse().unwrap()), None);
    }

    /// Run by hand: cargo test reads_downloaded_lists -- --ignored --nocapture (needs the lists in the data folder)
    #[test]
    #[ignore]
    fn reads_downloaded_lists() {
        let dir = std::env::var("WS_LISTS").expect("WS_LISTS=folder with the lists");
        let start = std::time::Instant::now();
        let t = load(Path::new(&dir));
        println!("loaded in {:?}: {} v4 ranges, {} v6, {} bad", start.elapsed(), t.v4.len(), t.v6.len(), t.bad_count);
        for ip in ["142.250.74.14", "1.1.1.1", "160.79.104.10", "2a00:1450:4001:80b::200e", "162.243.103.246"] {
            let ip: IpAddr = ip.parse().unwrap();
            println!("{ip}: {:?} {:?}", t.country(ip), t.bad(ip));
        }
    }
}
