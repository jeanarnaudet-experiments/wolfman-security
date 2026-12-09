//! wolfman-security-fix: applies ONE security change the user asked for in Wolfman Security.
//!
//! Started by the app through `pkexec`, after the user clicked a fix, read what it does, said yes and
//! typed their password. It only knows the changes listed below, checks every argument, and does
//! nothing else. Messages on stdout/stderr are shown to the user, so they are plain words.
//!
//!   firewall-on                 switch on the firewall (ufw)
//!   auto-updates-on             install security updates automatically
//!   ssh-off                     stop the remote login server and keep it off
//!   ssh-no-passwords            remote login only with keys, not passwords
//!   service-off <name>          stop and disable one of a few known network services
//!   close-door <port> <tcp|udp> make the firewall refuse other computers on that door
//!   block <program file> <name> keep a program off the network
//!   unblock <program file>      let it back on

#[allow(dead_code)]
#[path = "../blocklist.rs"]
mod blocklist;

use blocklist::{BlockList, Blocked, LIST_PATH};
use std::process::{exit, Command, Stdio};

const PATH_ENV: &str = "/usr/sbin:/usr/bin:/sbin:/bin";

/// Services that may be switched off from the app (all of them only offer something to other computers).
const SERVICES: &[&str] = &[
    "smbd", "nmbd", "rpcbind", "exim4", "postfix", "cups-browsed", "xrdp", "apache2", "nginx", "lighttpd",
    "vsftpd", "avahi-daemon", "x11vnc", "minidlna",
];

fn fail(msg: &str) -> ! {
    eprintln!("{msg}");
    exit(1)
}

fn run(cmd: &str, args: &[&str]) -> Result<String, String> {
    let out = Command::new(cmd)
        .args(args)
        .env_clear()
        .env("PATH", PATH_ENV)
        .env("LANG", "C")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("{cmd}: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        Err(format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)).trim().to_string())
    }
}

fn exists(p: &str) -> bool {
    std::path::Path::new(p).exists()
}

fn write_root_file(path: &str, text: &str, mode: u32) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let p = std::path::Path::new(path);
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = format!("{path}.tmp");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(mode)).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, p).map_err(|e| e.to_string())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn save_list(list: &BlockList) -> Result<(), String> {
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    // readable by everyone (the app shows it), changeable only by root
    write_root_file(LIST_PATH, &json, 0o644)
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let a: Vec<&str> = args.iter().map(String::as_str).collect();
    let result: Result<String, String> = match a.as_slice() {
        ["firewall-on"] => run("ufw", &["--force", "enable"]).map(|_| "The firewall is on.".into()),

        ["auto-updates-on"] => {
            if exists("/usr/bin/mintupdate-automation") {
                run("/usr/bin/mintupdate-automation", &["upgrade", "enable"]).map(|_| "Updates will now be installed automatically.".into())
            } else {
                run("apt-get", &["install", "-y", "unattended-upgrades"]).and_then(|_| {
                    write_root_file(
                        "/etc/apt/apt.conf.d/20auto-upgrades",
                        "APT::Periodic::Update-Package-Lists \"1\";\nAPT::Periodic::Unattended-Upgrade \"1\";\n",
                        0o644,
                    )
                    .map(|_| "Security updates will now be installed automatically.".into())
                })
            }
        }

        ["ssh-off"] => {
            let r = run("systemctl", &["disable", "--now", "ssh.service"]);
            let _ = run("systemctl", &["disable", "--now", "ssh.socket"]);
            r.map(|_| "The remote login server is off and stays off after restarts.".into())
        }

        ["ssh-no-passwords"] => {
            // "01-" so it comes before other settings files: for sshd the first value wins
            let path = "/etc/ssh/sshd_config.d/01-wolfman-no-passwords.conf";
            write_root_file(path, "# Added by Wolfman Security: log in with keys only\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n", 0o644)
                .and_then(|_| match run("sshd", &["-t"]) {
                    Ok(_) => Ok(()),
                    Err(e) => {
                        let _ = std::fs::remove_file(path);
                        Err(format!("The remote login settings didn't check out, so nothing was changed: {e}"))
                    }
                })
                .map(|_| {
                    let _ = run("systemctl", &["try-reload-or-restart", "ssh.service"]);
                    "Remote login now only accepts keys, not passwords.".into()
                })
        }

        ["service-off", name] => {
            if !SERVICES.contains(name) {
                fail("Wolfman Security can't switch off that service.");
            }
            // some services also wait on a "socket" that would start them again on the next knock
            let _ = run("systemctl", &["disable", "--now", &format!("{name}.socket")]);
            run("systemctl", &["disable", "--now", &format!("{name}.service")]).map(|_| format!("{name} is off and stays off after restarts."))
        }

        ["close-door", port, proto] => {
            let n: u16 = port.parse().unwrap_or(0);
            if n == 0 || !(*proto == "tcp" || *proto == "udp") {
                fail("That isn't a door number.");
            }
            let rule = format!("{n}/{proto}");
            // first in the list, so it wins over an older "allow" for the same door
            run("ufw", &["insert", "1", "deny", &rule])
                .or_else(|_| run("ufw", &["deny", &rule]))
                .map(|_| format!("The firewall now keeps other computers away from door {n}."))
        }

        ["block", exe, name] => {
            if let Some(why) = blocklist::refuse_reason(exe) {
                fail(&why);
            }
            let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
            let mut list = BlockList::load();
            if !list.contains(exe) {
                list.programs.push(Blocked { exe: exe.to_string(), name: name.clone(), since: now_ms() });
            }
            save_list(&list).map(|_| format!("{name} can no longer use the network."))
        }

        ["unblock", exe] => {
            let mut list = BlockList::load();
            list.programs.retain(|b| b.exe != *exe);
            save_list(&list).map(|_| "It can use the network again once it's restarted.".into())
        }

        _ => fail("usage: wolfman-security-fix <change> [details]"),
    };
    match result {
        Ok(msg) => println!("{msg}"),
        Err(e) => fail(&e),
    }
}
