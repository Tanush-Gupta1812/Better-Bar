mod analytics;
mod backdrop;
mod dock;
mod models;
mod providers;

use analytics::AnalyticsStore;
use chrono::Utc;
use models::{AppSnapshot, BarConfig, BatterySample, DockAppItem};
use providers::{collect_all_devices, system::poll_system_stats};
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State,
};

struct AppState {
    analytics: Mutex<AnalyticsStore>,
    config: Mutex<BarConfig>,
    snapshot: Mutex<AppSnapshot>,
    config_path: Option<PathBuf>,
    hotkey_thread_id: Mutex<Option<u32>>,
}

fn load_config(path: Option<&PathBuf>) -> BarConfig {
    path.and_then(|p| fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<BarConfig>(&raw).ok())
        .unwrap_or_default()
}

fn persist_config(path: Option<&PathBuf>, config: &BarConfig) {
    if let Some(p) = path {
        if let Some(parent) = p.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(config) {
            let _ = fs::write(p, json);
        }
    }
}

fn build_snapshot(state: &AppState) -> AppSnapshot {
    let now_ts = Utc::now().timestamp();
    let include_laptop = {
        let cfg = state.config.lock().unwrap();
        cfg.show_laptop_battery
    };

    let mut devices = collect_all_devices(now_ts, include_laptop);
    {
        let mut analytics = state.analytics.lock().unwrap();
        analytics.record_and_enrich(&mut devices, now_ts);
    }

    let system = poll_system_stats();
    let snap = AppSnapshot {
        devices,
        system,
        timestamp: now_ts,
    };

    *state.snapshot.lock().unwrap() = snap.clone();
    snap
}

fn position_bar_window(app: &AppHandle, mode: &str) {
    let Some(bar) = app.get_webview_window("bar") else {
        return;
    };
    let Ok(Some(monitor)) = bar.primary_monitor() else {
        return;
    };
    let screen = monitor.size();
    let scale = monitor.scale_factor();

    match mode {
        "top_bar" => {
            let h = (40.0 * scale) as u32;
            let _ = bar.set_size(PhysicalSize::new(screen.width, h));
            let _ = bar.set_position(PhysicalPosition::new(0, 0));
        }
        "bottom_pill" => {
            let w = (540.0 * scale) as u32;
            let h = (56.0 * scale) as u32;
            let x = (screen.width as i32 - w as i32) / 2;
            let y = screen.height as i32 - h as i32 - (56.0 * scale) as i32;
            let _ = bar.set_size(PhysicalSize::new(w, h));
            let _ = bar.set_position(PhysicalPosition::new(x, y));
        }
        "taskbar" => {
            let w = (360.0 * scale) as u32;
            let h = (38.0 * scale) as u32;
            #[cfg(windows)]
            let pos = unsafe {
                use windows::core::w;
                use windows::Win32::Foundation::RECT;
                use windows::Win32::UI::WindowsAndMessaging::{
                    FindWindowExW, FindWindowW, GetWindowRect,
                };

                if let Ok(tray_hwnd) = FindWindowW(w!("Shell_TrayWnd"), None) {
                    let mut rc_bar = RECT::default();
                    let _ = GetWindowRect(tray_hwnd, &mut rc_bar);
                    let bar_h = (rc_bar.bottom - rc_bar.top).max(h as i32);
                    let y = rc_bar.top + (bar_h - h as i32) / 2;

                    let x = if let Ok(notify_hwnd) =
                        FindWindowExW(tray_hwnd, None, w!("TrayNotifyWnd"), None)
                    {
                        let mut rc_notify = RECT::default();
                        if GetWindowRect(notify_hwnd, &mut rc_notify).is_ok() {
                            (rc_notify.left - w as i32 - (8.0 * scale) as i32).max(8)
                        } else {
                            (rc_bar.right - w as i32 - (220.0 * scale) as i32).max(8)
                        }
                    } else {
                        (rc_bar.right - w as i32 - (220.0 * scale) as i32).max(8)
                    };
                    (x, y)
                } else {
                    (
                        (screen.width as i32 - w as i32 - (220.0 * scale) as i32).max(8),
                        screen.height as i32 - h as i32 - (5.0 * scale) as i32,
                    )
                }
            };
            #[cfg(not(windows))]
            let pos = (
                (screen.width as i32 - w as i32 - (220.0 * scale) as i32).max(8),
                screen.height as i32 - h as i32 - (5.0 * scale) as i32,
            );

            let _ = bar.set_always_on_top(true);
            let _ = bar.set_size(PhysicalSize::new(w, h));
            let _ = bar.set_position(PhysicalPosition::new(pos.0, pos.1));
        }
        "island" => {
            let w = (540.0 * scale) as u32;
            let h = (56.0 * scale) as u32;
            let x = (screen.width as i32 - w as i32) / 2;
            let y = (10.0 * scale) as i32;
            let _ = bar.set_size(PhysicalSize::new(w, h));
            let _ = bar.set_position(PhysicalPosition::new(x, y));
        }
        _ => {
            // "free" mode: keep current user-dragged position
        }
    }
}

fn position_flyout_near_bar(app: &AppHandle) {
    let Some(flyout) = app.get_webview_window("flyout") else {
        return;
    };
    let Some(bar) = app.get_webview_window("bar") else {
        return;
    };

    let Ok(Some(monitor)) = bar.primary_monitor() else {
        return;
    };
    let screen = monitor.size();
    let scale = monitor.scale_factor();
    let fly_size = flyout
        .outer_size()
        .unwrap_or(PhysicalSize::new((420.0 * scale) as u32, (580.0 * scale) as u32));

    if let (Ok(bar_pos), Ok(bar_size)) = (bar.outer_position(), bar.outer_size()) {
        let mut x = bar_pos.x + (bar_size.width as i32 - fly_size.width as i32) / 2;
        x = x.clamp(8, (screen.width as i32 - fly_size.width as i32 - 8).max(8));

        let gap = (8.0 * scale) as i32;
        let y = if bar_pos.y > (screen.height as i32 / 2) {
            (bar_pos.y - fly_size.height as i32 - gap).max(8)
        } else {
            bar_pos.y + bar_size.height as i32 + gap
        };
        let _ = flyout.set_position(PhysicalPosition::new(x, y));
    }
}

#[tauri::command]
fn get_snapshot(state: State<'_, Arc<AppState>>) -> AppSnapshot {
    state.snapshot.lock().unwrap().clone()
}

#[tauri::command]
fn refresh_now(app: AppHandle, state: State<'_, Arc<AppState>>) -> AppSnapshot {
    let snap = build_snapshot(&state);
    let _ = app.emit("better-bar://snapshot", &snap);
    snap
}

#[tauri::command]
fn get_device_history(device_id: String, state: State<'_, Arc<AppState>>) -> Vec<BatterySample> {
    state.analytics.lock().unwrap().get_history(&device_id)
}

#[tauri::command]
fn get_config(state: State<'_, Arc<AppState>>) -> BarConfig {
    state.config.lock().unwrap().clone()
}

#[cfg(windows)]
fn parse_hotkey(spec: &str) -> (u32, u32) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        HOT_KEY_MODIFIERS, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
    };
    let mut mods = MOD_NOREPEAT.0;
    let mut vk: u32 = 0x42; // 'B'
    for part in spec.split('+').map(|s| s.trim().to_lowercase()) {
        match part.as_str() {
            "ctrl" | "control" => mods |= HOT_KEY_MODIFIERS(MOD_CONTROL.0).0,
            "shift" => mods |= HOT_KEY_MODIFIERS(MOD_SHIFT.0).0,
            "alt" => mods |= HOT_KEY_MODIFIERS(MOD_ALT.0).0,
            "space" => vk = 0x20,
            s if s.len() == 1 => {
                let b = s.as_bytes()[0].to_ascii_uppercase();
                if b.is_ascii_alphanumeric() {
                    vk = b as u32;
                }
            }
            _ => {}
        }
    }
    (mods, vk)
}

#[cfg(windows)]
fn spawn_hotkey_listener(app: AppHandle, state: Arc<AppState>) {
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, MSG, WM_APP, WM_HOTKEY,
    };

    std::thread::spawn(move || unsafe {
        let tid = GetCurrentThreadId();
        *state.hotkey_thread_id.lock().unwrap() = Some(tid);

        let register_current = || {
            let _ = UnregisterHotKey(None, 1);
            let spec = state.config.lock().unwrap().shortcut.clone();
            let (mods, vk) = parse_hotkey(&spec);
            let _ = RegisterHotKey(None, 1, HOT_KEY_MODIFIERS(mods), vk);
        };

        register_current();

        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            if msg.message == WM_HOTKEY && msg.wParam.0 == 1 {
                toggle_flyout(app.clone());
            } else if msg.message == WM_APP + 1 {
                register_current();
            }
        }
        let _ = UnregisterHotKey(None, 1);
    });
}

fn apply_capture_affinity(app: &AppHandle, config: &BarConfig) {
    let exclude = config.theme == "liquid_glass" && !config.allow_screenshots;
    for label in ["bar", "flyout", "dock", "status_pill"] {
        if let Some(win) = app.get_webview_window(label) {
            if let Ok(hwnd) = win.hwnd() {
                backdrop::set_window_capture_excluded(hwnd.0 as isize, exclude);
            }
        }
    }
}

#[tauri::command]
fn save_config(app: AppHandle, config: BarConfig, state: State<'_, Arc<AppState>>) {
    let mode = config.mode.clone();
    let click_through = config.click_through;
    {
        let mut cfg = state.config.lock().unwrap();
        *cfg = config.clone();
    }
    persist_config(state.config_path.as_ref(), &config);
    position_bar_window(&app, &mode);
    if let Some(bar) = app.get_webview_window("bar") {
        let _ = bar.set_ignore_cursor_events(click_through);
    }
    apply_dock_mode(&app, config.dock_enabled);
    apply_capture_affinity(&app, &config);
    #[cfg(windows)]
    if let Some(tid) = *state.hotkey_thread_id.lock().unwrap() {
        unsafe {
            use windows::Win32::Foundation::{LPARAM, WPARAM};
            use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_APP};
            let _ = PostThreadMessageW(tid, WM_APP + 1, WPARAM(0), LPARAM(0));
        }
    }
    let _ = app.emit("better-bar://config", &config);
}

fn apply_dock_mode(app: &AppHandle, enabled: bool) {
    dock::set_windows_taskbar_visible(!enabled);
    if let Some(dock_win) = app.get_webview_window("dock") {
        if enabled {
            if let Ok(Some(monitor)) = dock_win.primary_monitor() {
                let screen = monitor.size();
                let scale = monitor.scale_factor();
                let w = ((920.0 * scale) as u32).min(screen.width.saturating_sub((280.0 * scale) as u32));
                let h = (44.0 * scale) as u32;
                let x = ((screen.width as i32 - w as i32 - (260.0 * scale) as i32) / 2).max(8);
                let y = screen.height as i32 - (46.0 * scale) as i32;
                let _ = dock_win.set_size(PhysicalSize::new(w, h));
                let _ = dock_win.set_position(PhysicalPosition::new(x, y));
            }
            let _ = dock_win.show();
        } else {
            let _ = dock_win.hide();
        }
    }
    if let Some(pill_win) = app.get_webview_window("status_pill") {
        if enabled {
            if let Ok(Some(monitor)) = pill_win.primary_monitor() {
                let screen = monitor.size();
                let scale = monitor.scale_factor();
                let w = (248.0 * scale) as u32;
                let h = (44.0 * scale) as u32;
                let x = (screen.width as i32 - w as i32 - (10.0 * scale) as i32).max(8);
                let y = screen.height as i32 - (46.0 * scale) as i32;
                let _ = pill_win.set_size(PhysicalSize::new(w, h));
                let _ = pill_win.set_position(PhysicalPosition::new(x, y));
            }
            let _ = pill_win.show();
        } else {
            let _ = pill_win.hide();
        }
    }
}

#[tauri::command]
fn get_dock_apps() -> Vec<DockAppItem> {
    dock::list_dock_apps()
}

#[tauri::command]
fn activate_dock_app(hwnd: Option<isize>, target_path: Option<String>) {
    dock::activate_dock_app(hwnd, target_path);
}

#[tauri::command]
fn toggle_flyout(app: AppHandle) {
    if let Some(flyout) = app.get_webview_window("flyout") {
        let visible = flyout.is_visible().unwrap_or(false);
        if visible {
            let _ = flyout.hide();
        } else {
            position_flyout_near_bar(&app);
            let _ = flyout.show();
            let _ = flyout.set_focus();
        }
    }
}

#[tauri::command]
fn hide_flyout(app: AppHandle) {
    if let Some(flyout) = app.get_webview_window("flyout") {
        let _ = flyout.hide();
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    dock::set_windows_taskbar_visible(true);
    app.exit(0);
}

#[tauri::command]
fn capture_bar_backdrop(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    window_label: Option<String>,
    offset_x: Option<i32>,
    offset_y: Option<i32>,
    width: Option<i32>,
    height: Option<i32>,
) -> tauri::ipc::Response {
    if state.config.lock().unwrap().allow_screenshots {
        return tauri::ipc::Response::new(Vec::new());
    }
    let label = window_label.as_deref().unwrap_or("bar");
    if let Some(win) = app.get_webview_window(label) {
        if let (Ok(pos), Ok(size)) = (win.outer_position(), win.outer_size()) {
            let x = pos.x + offset_x.unwrap_or(0);
            let y = pos.y + offset_y.unwrap_or(0);
            let w = width.unwrap_or(size.width as i32);
            let h = height.unwrap_or(size.height as i32);
            if let Some(packet) = backdrop::capture_screen_rect_bgra_packet(x, y, w, h) {
                return tauri::ipc::Response::new(packet);
            }
        }
    }
    tauri::ipc::Response::new(Vec::new())
}

#[tauri::command]
fn open_windows_uri(uri: String) {
    #[cfg(windows)]
    unsafe {
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide: Vec<u16> = uri.encode_utf16().chain(std::iter::once(0)).collect();
        let _ = ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), None, None, SW_SHOWNORMAL);
    }
    #[cfg(not(windows))]
    {
        let _ = uri;
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    dock::install_taskbar_restore_guard();
    tauri::Builder::default()
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir().ok();
            let config_path = app_data_dir.as_ref().map(|d| d.join("config.json"));
            let config = load_config(config_path.as_ref());

            let initial_state = Arc::new(AppState {
                analytics: Mutex::new(AnalyticsStore::new(app_data_dir)),
                config: Mutex::new(config.clone()),
                snapshot: Mutex::new(AppSnapshot {
                    devices: Vec::new(),
                    system: poll_system_stats(),
                    timestamp: Utc::now().timestamp(),
                }),
                config_path,
                hotkey_thread_id: Mutex::new(None),
            });

            // Perform initial device scan
            let initial_snap = build_snapshot(&initial_state);
            app.manage(initial_state.clone());

            position_bar_window(app.handle(), &config.mode);

            if let Some(bar) = app.get_webview_window("bar") {
                let _ = bar.set_ignore_cursor_events(config.click_through);
            }

            #[cfg(windows)]
            spawn_hotkey_listener(app.handle().clone(), initial_state.clone());

            apply_capture_affinity(app.handle(), &config);
            apply_dock_mode(app.handle(), config.dock_enabled);

            // System Tray setup
            let open_dash_item = MenuItem::with_id(app, "open_dashboard", "Open Dashboard", true, None::<&str>)?;
            let toggle_dock_item = MenuItem::with_id(app, "toggle_dock", "Toggle macOS Dock", true, None::<&str>)?;
            let toggle_ss_item = MenuItem::with_id(app, "toggle_screenshots", "Allow Screenshots (Pause Prism)", true, None::<&str>)?;
            let toggle_ct_item = MenuItem::with_id(app, "toggle_click_through", "Toggle Click-Through Bar", true, None::<&str>)?;
            let toggle_bar_item = MenuItem::with_id(app, "toggle_bar", "Show / Hide Bar", true, None::<&str>)?;
            let refresh_item = MenuItem::with_id(app, "refresh", "Refresh Devices", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Better-Bar", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_dash_item, &toggle_dock_item, &toggle_ss_item, &toggle_ct_item, &toggle_bar_item, &refresh_item, &quit_item])?;

            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Better-Bar — Wireless Battery & Status")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open_dashboard" => toggle_flyout(app.clone()),
                    "toggle_screenshots" => {
                        if let Some(st) = app.try_state::<Arc<AppState>>() {
                            let new_cfg = {
                                let mut cfg = st.config.lock().unwrap();
                                cfg.allow_screenshots = !cfg.allow_screenshots;
                                cfg.clone()
                            };
                            persist_config(st.config_path.as_ref(), &new_cfg);
                            apply_capture_affinity(app, &new_cfg);
                            let _ = app.emit("better-bar://config", &new_cfg);
                        }
                    }
                    "toggle_dock" => {
                        if let Some(st) = app.try_state::<Arc<AppState>>() {
                            let new_cfg = {
                                let mut cfg = st.config.lock().unwrap();
                                cfg.dock_enabled = !cfg.dock_enabled;
                                cfg.clone()
                            };
                            persist_config(st.config_path.as_ref(), &new_cfg);
                            apply_dock_mode(app, new_cfg.dock_enabled);
                            let _ = app.emit("better-bar://config", &new_cfg);
                        }
                    }
                    "toggle_click_through" => {
                        if let Some(st) = app.try_state::<Arc<AppState>>() {
                            let new_cfg = {
                                let mut cfg = st.config.lock().unwrap();
                                cfg.click_through = !cfg.click_through;
                                cfg.clone()
                            };
                            persist_config(st.config_path.as_ref(), &new_cfg);
                            if let Some(bar) = app.get_webview_window("bar") {
                                let _ = bar.set_ignore_cursor_events(new_cfg.click_through);
                            }
                            let _ = app.emit("better-bar://config", &new_cfg);
                        }
                    }
                    "toggle_bar" => {
                        if let Some(bar) = app.get_webview_window("bar") {
                            if bar.is_visible().unwrap_or(true) {
                                let _ = bar.hide();
                            } else {
                                let _ = bar.show();
                            }
                        }
                    }
                    "refresh" => {
                        if let Some(st) = app.try_state::<Arc<AppState>>() {
                            let snap = build_snapshot(&st);
                            let _ = app.emit("better-bar://snapshot", &snap);
                        }
                    }
                    "quit" => {
                        dock::set_dock_work_area(false, 0, 0, 0);
                        dock::set_windows_taskbar_visible(true);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_flyout(tray.app_handle().clone());
                    }
                })
                .build(app)?;

            let _ = app.emit("better-bar://snapshot", &initial_snap);

            // Background polling loop
            let handle = app.handle().clone();
            let poll_state = initial_state.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    let secs = {
                        let cfg = poll_state.config.lock().unwrap();
                        cfg.poll_interval_secs.max(2)
                    };
                    tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
                    let snap = build_snapshot(&poll_state);
                    let _ = handle.emit("better-bar://snapshot", &snap);
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            refresh_now,
            get_device_history,
            get_config,
            save_config,
            toggle_flyout,
            hide_flyout,
            quit_app,
            capture_bar_backdrop,
            open_windows_uri,
            get_dock_apps,
            activate_dock_app
        ])
        .build(tauri::generate_context!())
        .expect("error while running Better-Bar")
        .run(|_app, event| {
            if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
                dock::set_dock_work_area(false, 0, 0, 0);
                dock::set_windows_taskbar_visible(true);
            }
        });
}
