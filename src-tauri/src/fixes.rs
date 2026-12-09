//! Changes the user asked for: each one is shown and explained in the app first, and needs a yes.
//!
//! Changes to the system run the fix helper (wolfman-security-fix) through pkexec, which asks for
//! the admin password. The helper only knows a short list of changes and checks every detail.

use crate::blocklist::{self, BlockList, Blocked};
use crate::elevated::installed_safely;
use serde::Serialize;
use std::process::{Command, Stdio};

pub const FIX_PATH: &str = "/usr/local/libexec/wolfman-security/wolfman-security-fix";
pub const GUARD_PATH: &str = "/usr/local/libexec/wolfman-security/wolfman-security-guard";

/// Runs one change of the fix helper. Returns the helper's message for the user.
pub fn run_fix(args: &[String]) -> Result<String, String> {
    if let Some(problem) = installed_safely(FIX_PATH, "fix helper") {
        return Err(problem);
    }
    let out = Command::new("/usr/bin/pkexec")
        .arg(FIX_PATH)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Couldn't ask for the admin password: {e}"))?;
    let text = |b: &[u8]| String::from_utf8_lossy(b).trim().to_string();
    match out.status.code() {
        Some(0) => Ok(text(&out.stdout)),
        Some(126) | Some(127) => Err("No password was given, so nothing was changed.".into()),
        _ => {
            let msg = text(&out.stderr);
            Err(if msg.is_empty() { "The change didn't work. Nothing else was touched.".into() } else { msg })
        }
    }
}

/// Switches on the screen lock for this user (no password needed: it's the user's own setting).
pub fn screen_lock_on() -> Result<(), String> {
    for schema in ["org.cinnamon.desktop.screensaver", "org.gnome.desktop.screensaver", "org.mate.screensaver"] {
        let ok = Command::new("gsettings")
            .args(["set", schema, "lock-enabled", "true"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            return Ok(());
        }
    }
    Err("This desktop's screen lock setting couldn't be changed. Open the menu → Screensaver and switch on the lock there.".into())
}

#[derive(Serialize)]
pub struct BlockView {
    pub programs: Vec<Blocked>,
    /// Why blocking can't work right now (guard not installed or not running), if it can't.
    pub problem: Option<String>,
}

pub fn blocked() -> BlockView {
    let programs = BlockList::load().programs;
    let problem = installed_safely(GUARD_PATH, "blocking service").or_else(|| {
        let running = Command::new("systemctl")
            .args(["is-active", "--quiet", "wolfman-security-guard.service"])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        (!running).then(|| "The blocking service isn't running. Run scripts/install-launcher.sh again to start it.".to_string())
    });
    BlockView { programs, problem }
}

pub fn block_refusal(exe: &str) -> Option<String> {
    blocklist::refuse_reason(exe)
}
