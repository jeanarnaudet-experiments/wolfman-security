pub mod blocklist;
pub mod elevated;
pub mod fixes;
pub mod geo;
pub mod history;
pub mod monitor;
pub mod names;
pub mod scan;
pub mod system;

use serde::Serialize;
use std::collections::HashMap;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Listener, Manager, State, WindowEvent};

struct AppState {
    resolver: Arc<names::Resolver>,
    elevated: elevated::Elevated,
    monitor: monitor::Monitor,
    prefs_path: PathBuf,
    prefs: monitor::Prefs,
    geo: geo::Geo,
    /// What the window last said needs attention: (0 fine, 1 worth a look, 2 needs attention; why).
    tray_ui: Arc<Mutex<(u8, String)>>,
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
    /// Country the address is registered in ("DE"), and the bad-server list it's on, if any.
    remote_country: Option<String>,
    remote_bad: Option<&'static str>,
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
    let geo = state.geo.tables.read().unwrap();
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
            let public = remote_scope == "internet";
            SockView {
                local_scope,
                remote_scope,
                remote_host,
                remote_country: if public { geo.country(s.remote_ip) } else { None },
                remote_bad: if public { geo.bad(s.remote_ip) } else { None },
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
fn facts_stamp() -> String {
    system::facts_stamp()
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

/// Runs one change of the fix helper (after the user said yes in the app); returns its message.
#[tauri::command]
async fn apply_fix(args: Vec<String>) -> Result<String, String> {
    fixes::run_fix(&args)
}

#[tauri::command]
async fn screen_lock_on() -> Result<(), String> {
    fixes::screen_lock_on()
}

#[tauri::command]
async fn blocked() -> fixes::BlockView {
    fixes::blocked()
}

#[tauri::command]
fn block_refusal(exe: String) -> Option<String> {
    fixes::block_refusal(&exe)
}

#[tauri::command]
fn open_updater() -> Result<(), String> {
    system::open_updater()
}

#[tauri::command]
fn get_pref(state: State<'_, AppState>, key: String) -> Option<String> {
    state.prefs.lock().unwrap().get(&key).cloned()
}

fn save_prefs(state: &AppState) -> Result<(), String> {
    let json = serde_json::to_string_pretty(&*state.prefs.lock().unwrap()).map_err(|e| e.to_string())?;
    let tmp = state.prefs_path.with_extension("tmp");
    std::fs::write(&tmp, json).and_then(|_| std::fs::rename(&tmp, &state.prefs_path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_pref(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    state.prefs.lock().unwrap().insert(key, value);
    save_prefs(&state)
}

#[tauri::command]
fn usage(state: State<'_, AppState>, days: u32) -> monitor::UsageView {
    state.monitor.usage(days.min(62))
}

#[tauri::command]
fn lists_status(state: State<'_, AppState>) -> geo::Status {
    state.geo.status()
}

/// Downloads all lists now (from Settings).
#[tauri::command]
async fn lists_update(state: State<'_, AppState>) -> Result<geo::Status, String> {
    let g = state.geo.clone();
    tauri::async_runtime::spawn_blocking(move || g.update(true)).await.map_err(|e| e.to_string())?;
    Ok(state.geo.status())
}

#[tauri::command]
fn history(state: State<'_, AppState>, day: String) -> Vec<history::Entry> {
    state.monitor.history(&day)
}

#[tauri::command]
fn history_days(state: State<'_, AppState>) -> Vec<String> {
    state.monitor.history_days()
}

#[tauri::command]
fn history_clear(state: State<'_, AppState>) {
    state.monitor.clear_history()
}

#[tauri::command]
fn trusted(state: State<'_, AppState>) -> Vec<monitor::Trusted> {
    state.monitor.trusted()
}

#[tauri::command]
fn set_trusted(state: State<'_, AppState>, exe: String, name: String, on: bool) {
    state.monitor.set_trusted(&exe, &name, on)
}

#[tauri::command]
fn alerts(state: State<'_, AppState>) -> Vec<monitor::Alert> {
    state.monitor.alerts()
}

#[tauri::command]
fn alerts_mark_seen(app: AppHandle, state: State<'_, AppState>, ids: Option<Vec<u64>>) {
    state.monitor.mark_seen(ids);
    refresh_tray(&app);
}

#[tauri::command]
fn alerts_clear(app: AppHandle, state: State<'_, AppState>) {
    state.monitor.clear_alerts();
    refresh_tray(&app);
}

/// The window tells how things look (Checkup, connections, doors), so the panel icon can show it
/// while the window is closed. level: 0 fine, 1 worth a look, 2 needs attention.
#[tauri::command]
fn set_tray_status(app: AppHandle, state: State<'_, AppState>, level: u8, reason: String) {
    *state.tray_ui.lock().unwrap() = (level.min(2), reason.chars().take(200).collect());
    refresh_tray(&app);
}

/// Colors the panel shield: green when all is fine, amber when something is worth a look, red when
/// something needs attention (from the window's view and from unseen alerts).
fn refresh_tray(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else { return };
    let (ui_level, ui_reason) = state.tray_ui.lock().unwrap().clone();
    let alert_level = state.monitor.unseen_level();
    let level = ui_level.max(alert_level);
    let reason = match (alert_level, ui_level) {
        (2, _) => "A program connected to a known bad server".to_string(),
        (_, l) if l == level && !ui_reason.is_empty() => ui_reason,
        (1, _) => "A new door opened to other computers".to_string(),
        _ => "All good".to_string(),
    };
    let png: &[u8] = match level {
        2 => include_bytes!("../icons/tray-bad.png"),
        1 => include_bytes!("../icons/tray-warn.png"),
        _ => include_bytes!("../icons/tray-ok.png"),
    };
    if let Some(tray) = app.tray_by_id("main") {
        if let Ok(img) = tauri::image::Image::from_bytes(png) {
            let _ = tray.set_icon(Some(img));
        }
        let _ = tray.set_tooltip(Some(format!("Wolfman Security: {reason}")));
    }
}

fn autostart_file() -> Option<PathBuf> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))?;
    Some(base.join("autostart").join("com.wolfman.security.desktop"))
}

#[tauri::command]
fn autostart_enabled() -> bool {
    autostart_file().map(|f| f.exists()).unwrap_or(false)
}

/// Start (hidden, in the panel) when the user logs in, or stop doing so.
#[tauri::command]
fn set_autostart(on: bool) -> Result<(), String> {
    let f = autostart_file().ok_or("No home folder")?;
    if !on {
        if f.exists() {
            std::fs::remove_file(&f).map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(f.parent().unwrap()).map_err(|e| e.to_string())?;
    let text = format!(
        "[Desktop Entry]\nType=Application\nName=Wolfman Security\nComment=Keeps an eye on your network in the background\nExec=\"{}\" --background\nIcon=wolfman-security\nTerminal=false\nX-GNOME-Autostart-enabled=true\n",
        exe.display()
    );
    std::fs::write(&f, text).map_err(|e| e.to_string())
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Wolfman Security", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit (stop watching)", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Wolfman Security")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_main(tray.app_handle());
            }
        });
    tray = tray.icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray-ok.png"))?);
    tray.build(app)?;
    let handle = app.clone();
    app.listen("alerts-changed", move |_| refresh_tray(&handle));
    Ok(())
}

pub fn run() {
    let mut builder = tauri::Builder::default();
    if std::env::var_os("WOLFMAN_SECURITY_MULTI").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)));
    }
    builder
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&dir)?;
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            let prefs_path = dir.join("settings.json");
            let prefs: HashMap<String, String> = std::fs::read_to_string(&prefs_path)
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or_default();
            let prefs = Arc::new(Mutex::new(prefs));
            let resolver = Arc::new(names::Resolver::new());
            let elevated = elevated::Elevated::default();
            let geo = geo::Geo::new(&data);
            let p = prefs.clone();
            geo.start(move || monitor::pref_on(&p, "online_lists", true));
            let monitor = monitor::Monitor::new(&data);
            monitor.start(app.handle().clone(), elevated.clone(), prefs.clone(), resolver.clone(), geo.clone());
            app.manage(AppState { resolver, elevated, monitor, prefs_path, prefs, geo, tray_ui: Arc::new(Mutex::new((0, String::new()))) });
            if let Err(e) = setup_tray(app.handle()) {
                eprintln!("no panel icon: {e}");
            }
            refresh_tray(app.handle());
            // started at login: stay in the panel until asked
            if !std::env::args().any(|a| a == "--background") {
                show_main(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let Some(state) = app.try_state::<AppState>() else { return };
                if !monitor::pref_on(&state.prefs, "keep_running", true) {
                    return;
                }
                api.prevent_close();
                let _ = window.hide();
                let hinted = state.prefs.lock().unwrap().get("bg_hint").is_some();
                if !hinted {
                    state.prefs.lock().unwrap().insert("bg_hint".into(), "1".into());
                    let _ = save_prefs(&state);
                    use tauri_plugin_notification::NotificationExt;
                    let _ = app
                        .notification()
                        .builder()
                        .title("Wolfman Security keeps watching")
                        .body("It counts data and warns you about new programs in the background. Click the shield in the panel to open it, or choose Quit there to stop.")
                        .show();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            network_snapshot,
            checkup_facts,
            facts_stamp,
            admin_status,
            admin_start,
            admin_stop,
            apply_fix,
            screen_lock_on,
            blocked,
            block_refusal,
            open_updater,
            get_pref,
            set_pref,
            usage,
            history,
            lists_status,
            set_tray_status,
            lists_update,
            history_days,
            history_clear,
            trusted,
            set_trusted,
            alerts,
            alerts_mark_seen,
            alerts_clear,
            autostart_enabled,
            set_autostart,
            quit_app,
        ])
        .build(tauri::generate_context!())
        .expect("error while running Wolfman Security")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    // the admin helper never outlives the app; the day's counts are kept
                    state.elevated.stop();
                    state.monitor.save();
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
