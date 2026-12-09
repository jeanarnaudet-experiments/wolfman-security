pub mod elevated;
pub mod names;
pub mod scan;
pub mod system;

use serde::Serialize;
use std::collections::HashMap;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};

struct AppState {
    resolver: names::Resolver,
    elevated: elevated::Elevated,
    prefs_path: PathBuf,
    prefs: Mutex<HashMap<String, String>>,
}

/// Where another computer is, seen from here.
pub fn scope(ip: &IpAddr) -> &'static str {
    match ip {
        IpAddr::V4(v) => {
            if v.is_unspecified() {
                "none"
            } else if v.is_loopback() {
                "loopback"
            } else if v.is_multicast() || v.is_broadcast() {
                "multicast"
            } else if v.is_private() || v.is_link_local() || (v.octets()[0] == 100 && (v.octets()[1] & 0xc0) == 64) {
                "lan"
            } else {
                "internet"
            }
        }
        IpAddr::V6(v) => {
            let s = v.segments()[0];
            if v.is_unspecified() {
                "none"
            } else if v.is_loopback() {
                "loopback"
            } else if v.is_multicast() {
                "multicast"
            } else if (s & 0xfe00) == 0xfc00 || (s & 0xffc0) == 0xfe80 {
                "lan"
            } else {
                "internet"
            }
        }
    }
}

#[derive(Serialize)]
struct SockView {
    proto: String,
    state: String,
    local_ip: String,
    local_port: u16,
    remote_ip: String,
    remote_port: u16,
    /// For a listening socket: "loopback" (this computer only) or "any"/"lan" (other computers too).
    local_scope: &'static str,
    remote_scope: &'static str,
    remote_host: Option<String>,
    uid: u32,
    user: String,
    pid: Option<u32>,
    process: Option<String>,
    exe: Option<String>,
    cmdline: Option<String>,
    app_name: Option<String>,
}

#[derive(Serialize)]
struct NetView {
    sockets: Vec<SockView>,
    /// Owners of all programs are known (admin mode, or nothing was hidden).
    complete: bool,
    taken_at: u64,
    my_uid: u32,
    my_user: String,
    admin: elevated::Status,
    firewall: system::Firewall,
}

#[tauri::command]
async fn network_snapshot(state: State<'_, AppState>, lookup_names: bool) -> Result<NetView, String> {
    let admin = state.elevated.latest();
    let (snap, fw_text) = match admin {
        Some(r) => (r.snapshot, r.firewall),
        None => (scan::snapshot(), None),
    };
    let mut app_names: HashMap<(Option<String>, Option<String>), Option<String>> = HashMap::new();
    let me = names::my_uid();
    let complete = snap.complete;
    let sockets = snap
        .sockets
        .into_iter()
        // a conversation that ended while we looked has no owner any more: it isn't hidden, it's gone
        .filter(|s| s.pid.is_some() || s.state == "listen" || !(complete || s.uid == me))
        .map(|s| {
            let remote_scope = scope(&s.remote_ip);
            let local_scope = if s.local_ip.is_unspecified() {
                "any"
            } else if s.local_ip.is_loopback() {
                "loopback"
            } else {
                "lan"
            };
            let remote_host = if lookup_names && (remote_scope == "internet" || remote_scope == "lan") {
                state.resolver.lookup(s.remote_ip)
            } else {
                None
            };
            let app_name = app_names
                .entry((s.process.clone(), s.exe.clone()))
                .or_insert_with(|| names::app_name(s.process.as_deref(), s.exe.as_deref()))
                .clone();
            SockView {
                local_scope,
                remote_scope,
                remote_host,
                user: names::user_name(s.uid),
                app_name,
                local_ip: s.local_ip.to_string(),
                remote_ip: s.remote_ip.to_string(),
                proto: s.proto,
                state: s.state,
                local_port: s.local_port,
                remote_port: s.remote_port,
                uid: s.uid,
                pid: s.pid,
                process: s.process,
                exe: s.exe,
                cmdline: s.cmdline,
            }
        })
        .collect();
    let uid = names::my_uid();
    Ok(NetView {
        sockets,
        complete: snap.complete,
        taken_at: snap.taken_at,
        my_uid: uid,
        my_user: names::user_name(uid),
        admin: state.elevated.status(),
        firewall: system::firewall(fw_text.as_deref()),
    })
}

#[tauri::command]
async fn checkup_facts(state: State<'_, AppState>) -> Result<system::Facts, String> {
    let fw = state.elevated.latest().and_then(|r| r.firewall);
    Ok(system::facts(fw.as_deref()))
}

#[tauri::command]
fn admin_status(state: State<'_, AppState>) -> elevated::Status {
    state.elevated.status()
}

#[tauri::command]
fn admin_start(state: State<'_, AppState>) -> Result<elevated::Status, String> {
    state.elevated.start()?;
    Ok(state.elevated.status())
}

#[tauri::command]
fn admin_stop(state: State<'_, AppState>) -> elevated::Status {
    state.elevated.stop();
    state.elevated.status()
}

#[tauri::command]
async fn fix_enable_firewall() -> Result<(), String> {
    system::enable_firewall()
}

#[tauri::command]
fn open_updater() -> Result<(), String> {
    system::open_updater()
}

#[tauri::command]
fn get_pref(state: State<'_, AppState>, key: String) -> Option<String> {
    state.prefs.lock().unwrap().get(&key).cloned()
}

#[tauri::command]
fn set_pref(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    let mut p = state.prefs.lock().unwrap();
    p.insert(key, value);
    let json = serde_json::to_string_pretty(&*p).map_err(|e| e.to_string())?;
    let tmp = state.prefs_path.with_extension("tmp");
    std::fs::write(&tmp, json).and_then(|_| std::fs::rename(&tmp, &state.prefs_path)).map_err(|e| e.to_string())
}

pub fn run() {
    let mut builder = tauri::Builder::default();
    if std::env::var_os("WOLFMAN_SECURITY_MULTI").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    builder
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&dir)?;
            let prefs_path = dir.join("settings.json");
            let prefs = std::fs::read_to_string(&prefs_path)
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or_default();
            app.manage(AppState {
                resolver: names::Resolver::new(),
                elevated: elevated::Elevated::default(),
                prefs_path,
                prefs: Mutex::new(prefs),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            network_snapshot,
            checkup_facts,
            admin_status,
            admin_start,
            admin_stop,
            fix_enable_firewall,
            open_updater,
            get_pref,
            set_pref,
        ])
        .build(tauri::generate_context!())
        .expect("error while running Wolfman Security")
        .run(|app, event| {
            // the admin helper never outlives the app
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    state.elevated.stop();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::scope;

    #[test]
    fn tells_where_addresses_are() {
        let s = |a: &str| scope(&a.parse().unwrap());
        assert_eq!(s("127.0.0.1"), "loopback");
        assert_eq!(s("192.168.1.20"), "lan");
        assert_eq!(s("10.0.0.5"), "lan");
        assert_eq!(s("142.250.74.14"), "internet");
        assert_eq!(s("224.0.0.251"), "multicast");
        assert_eq!(s("::1"), "loopback");
        assert_eq!(s("fe80::1"), "lan");
        assert_eq!(s("2a00:1450:4001::200e"), "internet");
        assert_eq!(s("0.0.0.0"), "none");
    }
}
