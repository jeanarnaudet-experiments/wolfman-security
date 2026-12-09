//! "Show everything": runs the read-only helper as root through pkexec and keeps its latest report.
//!
//! The helper is only run from a fixed place that belongs to root and that nobody else can change
//! (installed by scripts/install-launcher.sh). If the file there could be replaced by a normal
//! user, a harmful program could ask for the password in its place, so the app refuses to use it.

use crate::scan::Snapshot;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read};
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::process::{ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};

pub const HELPER_PATH: &str = "/usr/local/libexec/wolfman-security/wolfman-security-helper";
const PKEXEC: &str = "/usr/bin/pkexec";

#[derive(Deserialize, Clone)]
pub struct Report {
    pub snapshot: Snapshot,
    pub firewall: Option<String>,
    /// `ss -tinHep` as root (older helpers don't send it).
    #[serde(default)]
    pub counters: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct Status {
    /// "off", "asking" (waiting for the password), "on" or "error"
    pub state: String,
    pub message: Option<String>,
    /// Why the helper can't be used (not installed, unsafe), if it can't.
    pub helper_problem: Option<String>,
}

#[derive(Default)]
struct Inner {
    state: String,
    message: Option<String>,
    stdin: Option<ChildStdin>,
    latest: Option<Report>,
    /// Bumped on every start, so the reader of an old run can't overwrite a newer one.
    run: u64,
}

#[derive(Clone, Default)]
pub struct Elevated(Arc<Mutex<Inner>>);

/// None when the helper is installed safely, otherwise a plain explanation.
pub fn helper_problem() -> Option<String> {
    installed_safely(HELPER_PATH, "admin helper")
}

/// None when the root program at `path` is installed safely, otherwise a plain explanation.
/// It must belong to root and be unchangeable by others, and so must every folder above it:
/// otherwise a harmful program could put itself there and ask for the password in its place.
pub fn installed_safely(path: &str, what: &str) -> Option<String> {
    if !Path::new(PKEXEC).exists() {
        return Some("This computer has no pkexec, the standard tool that asks for the admin password.".into());
    }
    let p = Path::new(path);
    let Ok(m) = std::fs::metadata(p) else {
        return Some(format!("The {what} isn't installed yet. Run scripts/install-launcher.sh once (it asks for your password) to install it."));
    };
    let mut dir = p.parent();
    if m.uid() != 0 || m.mode() & 0o022 != 0 {
        return Some(format!("For your safety the {what} at {path} must belong to the admin (root) and be unchangeable by others. Run scripts/install-launcher.sh again to fix this."));
    }
    while let Some(d) = dir {
        match std::fs::metadata(d) {
            Ok(dm) if dm.uid() == 0 && dm.mode() & 0o022 == 0 => {}
            _ => return Some(format!("For your safety the folder {} must belong to the admin (root). Run scripts/install-launcher.sh again to fix this.", d.display())),
        }
        dir = d.parent();
    }
    None
}

impl Elevated {
    pub fn status(&self) -> Status {
        let g = self.0.lock().unwrap();
        Status {
            state: if g.state.is_empty() { "off".into() } else { g.state.clone() },
            message: g.message.clone(),
            helper_problem: helper_problem(),
        }
    }

    /// The helper's latest report, if it is running and the report is recent.
    pub fn latest(&self) -> Option<Report> {
        let g = self.0.lock().unwrap();
        if g.state != "on" {
            return None;
        }
        g.latest.clone().filter(|r| crate::scan::now_ms().saturating_sub(r.snapshot.taken_at) < 10_000)
    }

    pub fn start(&self) -> Result<(), String> {
        if let Some(p) = helper_problem() {
            return Err(p);
        }
        {
            let g = self.0.lock().unwrap();
            if g.state == "on" || g.state == "asking" {
                return Ok(());
            }
        }
        let mut child = Command::new(PKEXEC)
            .args([HELPER_PATH, "watch"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Couldn't ask for the admin password: {e}"))?;
        let stdout = child.stdout.take().unwrap();
        let mut stderr = child.stderr.take().unwrap();
        let run = {
            let mut g = self.0.lock().unwrap();
            g.run += 1;
            g.state = "asking".into();
            g.message = None;
            g.latest = None;
            g.stdin = child.stdin.take();
            g.run
        };
        let me = self.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if let Ok(rep) = serde_json::from_str::<Report>(&line) {
                    let mut g = me.0.lock().unwrap();
                    if g.run != run {
                        return;
                    }
                    g.state = "on".into();
                    g.latest = Some(rep);
                }
            }
            let mut err = String::new();
            let _ = stderr.read_to_string(&mut err);
            let code = child.wait().ok().and_then(|s| s.code());
            let mut g = me.0.lock().unwrap();
            if g.run != run {
                return;
            }
            let was_on = g.state == "on";
            g.stdin = None;
            g.latest = None;
            match code {
                _ if g.state == "off" => {} // stopped by the user
                Some(126) | Some(127) if !was_on => {
                    g.state = "off".into();
                    g.message = Some("No password was given, so Wolfman Security still shows only your own programs.".into());
                }
                _ if was_on => {
                    g.state = "off".into();
                    g.message = Some("\"Show everything\" has ended. Click it again to see all programs.".into());
                }
                _ => {
                    g.state = "error".into();
                    let e = err.trim();
                    g.message = Some(if e.is_empty() { "The admin helper stopped unexpectedly.".into() } else { format!("The admin helper stopped: {e}") });
                }
            }
        });
        Ok(())
    }

    pub fn stop(&self) {
        let mut g = self.0.lock().unwrap();
        g.state = "off".into();
        g.message = None;
        g.latest = None;
        // closing its input makes the helper exit (we may not stop a root process ourselves)
        g.stdin = None;
    }
}
