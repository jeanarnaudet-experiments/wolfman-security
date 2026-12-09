//! The list of programs the user doesn't want on the network, and the rules that keep it safe.
//!
//! Shared by the app (reads it), the fix helper (changes it, as root, after the password prompt)
//! and the guard service (enforces it, as root). Only std and serde here.
//!
//! How blocking works: the guard moves every process of a blocked program into the control group
//! /sys/fs/cgroup/wolfman-blocked, and a firewall rule (nftables) refuses connections from sockets
//! made in that group, except to the computer itself.

use serde::{Deserialize, Serialize};
use std::path::Path;

pub const LIST_PATH: &str = "/etc/wolfman-security/blocked.json";
pub const CGROUP_NAME: &str = "wolfman-blocked";
pub const CGROUP_DIR: &str = "/sys/fs/cgroup/wolfman-blocked";
pub const NFT_TABLE: &str = "wolfman_security";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Blocked {
    /// The program file, e.g. /usr/lib/firefox/firefox
    pub exe: String,
    /// The name the user knows it by, for lists.
    pub name: String,
    /// When it was blocked (ms since 1970).
    pub since: u64,
}

#[derive(Serialize, Deserialize, Default, Debug)]
pub struct BlockList {
    pub programs: Vec<Blocked>,
}

impl BlockList {
    pub fn load() -> BlockList {
        Self::load_from(Path::new(LIST_PATH))
    }

    pub fn load_from(p: &Path) -> BlockList {
        std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn contains(&self, exe: &str) -> bool {
        self.programs.iter().any(|b| b.exe == exe)
    }
}

/// Programs that run many different things (blocking one would block them all) or that the
/// computer needs to stay connected and updated.
const NEVER_BLOCK: &[&str] = &[
    "python", "python2", "python3", "node", "nodejs", "java", "perl", "ruby", "php", "sh", "bash", "dash", "zsh", "fish",
    "env", "wine", "wine64", "wine64-preloader", "wine-preloader", "flatpak", "bwrap", "snap", "electron", "mono", "dotnet",
    "NetworkManager", "dhclient", "dhcpcd", "wpa_supplicant", "systemd", "sudo", "pkexec", "apt", "apt-get", "dpkg", "http", "https",
    "mintupdate", "packagekitd", "wolfman-security", "wolfman-security-helper", "wolfman-security-fix", "wolfman-security-guard",
];

/// Why a program file may not be blocked, if it may not.
pub fn refuse_reason(exe: &str) -> Option<String> {
    if !exe.starts_with('/') || exe.contains("/../") || exe.len() > 512 || exe.chars().any(|c| c.is_control()) {
        return Some("That isn't a program file.".into());
    }
    let base = exe.rsplit('/').next().unwrap_or("");
    let generic = base.trim_end_matches(|c: char| c.is_ascii_digit() || c == '.');
    if NEVER_BLOCK.contains(&base) || NEVER_BLOCK.contains(&generic) || base.starts_with("systemd-") || exe.starts_with("/usr/lib/apt/") {
        return Some(format!(
            "{base} can't be blocked: it's either a system part the computer needs to stay connected and updated, or a runner for many different programs (blocking it would block all of them)."
        ));
    }
    None
}

/// The nftables rules that refuse connections from the blocked group (except to this computer).
pub fn nft_rules() -> String {
    format!(
        "table inet {t}\ndelete table inet {t}\ntable inet {t} {{\n  chain output {{\n    type filter hook output priority filter; policy accept;\n    oifname \"lo\" accept\n    socket cgroupv2 level 1 \"{c}\" meta l4proto tcp reject with tcp reset\n    socket cgroupv2 level 1 \"{c}\" reject\n  }}\n}}\n",
        t = NFT_TABLE,
        c = CGROUP_NAME
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_what_must_not_be_blocked() {
        assert!(refuse_reason("/usr/lib/firefox/firefox").is_none());
        assert!(refuse_reason("/opt/zoom/zoom").is_none());
        assert!(refuse_reason("/usr/bin/python3.13").is_some());
        assert!(refuse_reason("/usr/bin/node").is_some());
        assert!(refuse_reason("/usr/sbin/NetworkManager").is_some());
        assert!(refuse_reason("/usr/lib/systemd/systemd-resolved").is_some());
        assert!(refuse_reason("/usr/lib/apt/methods/http").is_some());
        assert!(refuse_reason("firefox").is_some());
        assert!(refuse_reason("/a/../etc/x").is_some());
    }

    #[test]
    fn rules_name_the_group() {
        let r = nft_rules();
        assert!(r.contains("socket cgroupv2 level 1 \"wolfman-blocked\""));
        assert!(r.contains("oifname \"lo\" accept"));
    }
}
