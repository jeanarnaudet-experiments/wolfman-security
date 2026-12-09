//! wolfman-security-helper: the only part of Wolfman Security that ever runs as root.
//!
//! It is started by the app through `pkexec` when the user clicks "Show everything", after they
//! typed their password in the system's own prompt. It only READS: the list of network sockets,
//! which program owns each one, their byte counters (`ss`), and the firewall's status. It changes nothing, writes no files,
//! takes no input except the word on its command line, and exits as soon as the app closes the
//! pipe to it (or after four hours at most).
//!
//!   wolfman-security-helper once    print one JSON line and exit
//!   wolfman-security-helper watch   print a JSON line every 2 seconds until stdin closes

#[path = "../scan.rs"]
mod scan;

use serde::Serialize;
use std::io::{Read, Write};
use std::process::{exit, Command, Stdio};
use std::time::{Duration, Instant};

const MAX_RUN: Duration = Duration::from_secs(4 * 3600);
const EVERY: Duration = Duration::from_secs(2);

#[derive(Serialize)]
struct Report {
    snapshot: scan::Snapshot,
    /// Output of `ufw status verbose`, when ufw is installed.
    firewall: Option<String>,
    /// Output of `ss -tinHep state connected`: byte counters together with each socket's program,
    /// read in the same instant, so even very short connections get a name.
    counters: Option<String>,
}

fn counters() -> Option<String> {
    let out = Command::new("/usr/bin/ss")
        .args(["-tinHep", "state", "connected"])
        .env_clear()
        .env("LANG", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

fn firewall_status() -> Option<String> {
    for path in ["/usr/sbin/ufw", "/sbin/ufw"] {
        if std::path::Path::new(path).exists() {
            let out = Command::new(path)
                .args(["status", "verbose"])
                .env_clear()
                .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin")
                .env("LANG", "C")
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .output()
                .ok()?;
            return Some(String::from_utf8_lossy(&out.stdout).into_owned());
        }
    }
    None
}

fn print_report(firewall: &Option<String>) {
    let report = Report { snapshot: scan::snapshot(), firewall: firewall.clone(), counters: counters() };
    let mut out = std::io::stdout().lock();
    let line = serde_json::to_string(&report).unwrap_or_default();
    // the app went away: nothing left to do
    if writeln!(out, "{line}").and_then(|_| out.flush()).is_err() {
        exit(0);
    }
}

fn main() {
    let mode = std::env::args().nth(1).unwrap_or_default();
    match mode.as_str() {
        "once" => print_report(&firewall_status()),
        "watch" => {
            // stop when the app closes our input
            std::thread::spawn(|| {
                let mut buf = [0u8; 64];
                let mut stdin = std::io::stdin();
                while let Ok(n) = stdin.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                }
                exit(0);
            });
            let start = Instant::now();
            let mut firewall = firewall_status();
            let mut round = 0u32;
            while start.elapsed() < MAX_RUN {
                if round > 0 && round % 15 == 0 {
                    firewall = firewall_status();
                }
                print_report(&firewall);
                round += 1;
                std::thread::sleep(EVERY);
            }
        }
        _ => {
            eprintln!("usage: wolfman-security-helper once|watch");
            exit(2);
        }
    }
}
