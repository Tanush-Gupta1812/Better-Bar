use crate::models::DockAppItem;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

#[cfg(windows)]
use base64::{engine::general_purpose::STANDARD as B64, Engine};
#[cfg(windows)]
use std::path::PathBuf;
#[cfg(windows)]
use windows::{
    core::{w, PCWSTR},
    Win32::Foundation::{BOOL, HWND, LPARAM, RECT},
    Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC,
        BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    },
    Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES,
    Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    },
    Win32::UI::Shell::{SHGetFileInfoW, ShellExecuteW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON},
    Win32::UI::WindowsAndMessaging::{
        DestroyIcon, EnumWindows, FindWindowExW, FindWindowW, GetIconInfo, GetWindowLongW,
        GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        SetForegroundWindow, ShowWindow, SystemParametersInfoW, GWL_EXSTYLE, HICON, ICONINFO,
        SPIF_SENDCHANGE, SPI_GETWORKAREA, SPI_SETWORKAREA, SW_HIDE, SW_RESTORE, SW_SHOW,
        SW_SHOWNORMAL, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS, WS_EX_TOOLWINDOW,
    },
};

static ICON_CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
#[cfg(windows)]
static ORIG_WORK_AREA: OnceLock<Mutex<Option<RECT>>> = OnceLock::new();

pub fn set_dock_work_area(enabled: bool, screen_w: i32, screen_h: i32, dock_height_px: i32) {
    #[cfg(windows)]
    unsafe {
        let store = ORIG_WORK_AREA.get_or_init(|| Mutex::new(None));
        if enabled {
            let mut guard = store.lock().unwrap();
            if guard.is_none() {
                let mut rc = RECT::default();
                if SystemParametersInfoW(
                    SPI_GETWORKAREA,
                    0,
                    Some(&mut rc as *mut _ as *mut _),
                    SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
                )
                .is_ok()
                {
                    *guard = Some(rc);
                }
            }
            let mut work = RECT {
                left: 0,
                top: 0,
                right: screen_w,
                bottom: (screen_h - dock_height_px).max(200),
            };
            let _ = SystemParametersInfoW(
                SPI_SETWORKAREA,
                0,
                Some(&mut work as *mut _ as *mut _),
                SPIF_SENDCHANGE,
            );
        } else {
            let mut guard = store.lock().unwrap();
            if let Some(mut orig) = guard.take() {
                let _ = SystemParametersInfoW(
                    SPI_SETWORKAREA,
                    0,
                    Some(&mut orig as *mut _ as *mut _),
                    SPIF_SENDCHANGE,
                );
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (enabled, screen_w, screen_h, dock_height_px);
    }
}

pub fn install_taskbar_restore_guard() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Console::SetConsoleCtrlHandler;
        unsafe extern "system" fn handler(_ctrl_type: u32) -> BOOL {
            set_dock_work_area(false, 0, 0, 0);
            set_windows_taskbar_visible(true);
            BOOL(0)
        }
        let _ = SetConsoleCtrlHandler(Some(handler), true);
    }

    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        set_dock_work_area(false, 0, 0, 0);
        set_windows_taskbar_visible(true);
        prev(info);
    }));
}

pub fn set_windows_taskbar_visible(visible: bool) {
    #[cfg(windows)]
    unsafe {
        let cmd = if visible { SW_SHOW } else { SW_HIDE };
        if let Ok(hwnd) = FindWindowW(w!("Shell_TrayWnd"), None) {
            let _ = ShowWindow(hwnd, cmd);
        }
        let mut sec = HWND::default();
        while let Ok(found) = FindWindowExW(None, sec, w!("Shell_SecondaryTrayWnd"), None) {
            if found.0.is_null() {
                break;
            }
            let _ = ShowWindow(found, cmd);
            sec = found;
        }
    }
    #[cfg(not(windows))]
    {
        let _ = visible;
    }
}

pub fn activate_dock_app(hwnd_raw: Option<isize>, target_path: Option<String>) {
    #[cfg(windows)]
    unsafe {
        if let Some(h) = hwnd_raw {
            let hwnd = HWND(h as *mut core::ffi::c_void);
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = SetForegroundWindow(hwnd);
            return;
        }
        if let Some(path) = target_path {
            let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
            let _ = ShellExecuteW(
                None,
                w!("open"),
                PCWSTR(wide.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            );
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (hwnd_raw, target_path);
    }
}

pub fn list_dock_apps() -> Vec<DockAppItem> {
    #[cfg(windows)]
    {
        collect_windows_dock_apps()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

#[cfg(windows)]
fn extract_icon_data_url(path: &str) -> Option<String> {
    let cache = ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(existing) = cache.lock().unwrap().get(path) {
        return Some(existing.clone());
    }

    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let mut sfi = SHFILEINFOW::default();
    let res = unsafe {
        SHGetFileInfoW(
            PCWSTR(wide.as_ptr()),
            FILE_FLAGS_AND_ATTRIBUTES(0),
            Some(&mut sfi),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        )
    };
    if res == 0 || sfi.hIcon.0.is_null() {
        return None;
    }

    let data_url = hicon_to_png_data_url(sfi.hIcon);
    unsafe {
        let _ = DestroyIcon(sfi.hIcon);
    }

    if let Some(ref url) = data_url {
        cache.lock().unwrap().insert(path.to_string(), url.clone());
    }
    data_url
}

#[cfg(windows)]
fn hicon_to_png_data_url(hicon: HICON) -> Option<String> {
    unsafe {
        let mut ii = ICONINFO::default();
        if GetIconInfo(hicon, &mut ii).is_err() {
            return None;
        }
        let hbm = ii.hbmColor;
        if hbm.0.is_null() {
            if !ii.hbmMask.0.is_null() {
                let _ = DeleteObject(ii.hbmMask);
            }
            return None;
        }

        let mut bmp = BITMAP::default();
        if GetObjectW(
            hbm,
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut _ as *mut _),
        ) == 0
            || bmp.bmWidth <= 0
            || bmp.bmHeight <= 0
        {
            let _ = DeleteObject(hbm);
            if !ii.hbmMask.0.is_null() {
                let _ = DeleteObject(ii.hbmMask);
            }
            return None;
        }

        let hdc_screen = GetDC(None);
        let hdc_mem = CreateCompatibleDC(hdc_screen);

        let w = bmp.bmWidth;
        let h = bmp.bmHeight;
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bgra = vec![0u8; (w * h * 4) as usize];
        let lines = GetDIBits(
            hdc_mem,
            hbm,
            0,
            h as u32,
            Some(bgra.as_mut_ptr() as *mut _),
            &mut bmi,
            DIB_RGB_COLORS,
        );

        let _ = DeleteDC(hdc_mem);
        ReleaseDC(None, hdc_screen);
        let _ = DeleteObject(hbm);
        if !ii.hbmMask.0.is_null() {
            let _ = DeleteObject(ii.hbmMask);
        }

        if lines <= 0 {
            return None;
        }

        for px in bgra.chunks_exact_mut(4) {
            px.swap(0, 2);
        }

        let mut png_bytes = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut png_bytes, w as u32, h as u32);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            let mut writer = enc.write_header().ok()?;
            writer.write_image_data(&bgra).ok()?;
        }

        Some(format!("data:image/png;base64,{}", B64.encode(&png_bytes)))
    }
}

#[cfg(windows)]
unsafe extern "system" fn enum_win_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if !IsWindowVisible(hwnd).as_bool() {
        return BOOL(1);
    }
    let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
    if (ex_style & WS_EX_TOOLWINDOW.0) != 0 {
        return BOOL(1);
    }

    let len = GetWindowTextLengthW(hwnd);
    if len <= 0 {
        return BOOL(1);
    }

    let mut title_buf = vec![0u16; (len + 1) as usize];
    let read_len = GetWindowTextW(hwnd, &mut title_buf);
    if read_len <= 0 {
        return BOOL(1);
    }
    let title = String::from_utf16_lossy(&title_buf[..read_len as usize])
        .trim()
        .to_string();

    if title.is_empty()
        || title.starts_with("Better-Bar")
        || title == "Program Manager"
        || title == "Windows Input Experience"
    {
        return BOOL(1);
    }

    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 {
        return BOOL(1);
    }

    let Ok(proc_handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
        return BOOL(1);
    };
    let mut exe_buf = [0u16; 512];
    let mut exe_len = exe_buf.len() as u32;
    let ok = QueryFullProcessImageNameW(
        proc_handle,
        PROCESS_NAME_WIN32,
        windows::core::PWSTR(exe_buf.as_mut_ptr()),
        &mut exe_len,
    );
    let _ = windows::Win32::Foundation::CloseHandle(proc_handle);

    if ok.is_err() || exe_len == 0 {
        return BOOL(1);
    }

    let exe_path = String::from_utf16_lossy(&exe_buf[..exe_len as usize]);
    let list = &mut *(lparam.0 as *mut Vec<(HWND, String, String)>);
    list.push((hwnd, title, exe_path));
    BOOL(1)
}

#[cfg(windows)]
fn collect_windows_dock_apps() -> Vec<DockAppItem> {
    let mut running_raw: Vec<(HWND, String, String)> = Vec::new();
    unsafe {
        let _ = EnumWindows(
            Some(enum_win_cb),
            LPARAM(&mut running_raw as *mut _ as isize),
        );
    }

    let mut running_by_exe: HashMap<String, (isize, String, String)> = HashMap::new();
    for (hwnd, title, exe_path) in running_raw {
        let exe_key = exe_path.to_lowercase();
        running_by_exe
            .entry(exe_key)
            .or_insert((hwnd.0 as isize, title, exe_path));
    }

    let mut items: Vec<DockAppItem> = Vec::new();
    let mut seen_names: HashSet<String> = HashSet::new();

    // 1. Pinned Taskbar shortcuts (sorted deterministically)
    let mut pinned_items: Vec<DockAppItem> = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        let pinned_dir = PathBuf::from(appdata)
            .join("Microsoft")
            .join("Internet Explorer")
            .join("Quick Launch")
            .join("User Pinned")
            .join("TaskBar");

        if let Ok(entries) = std::fs::read_dir(&pinned_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()).map(|s| s.eq_ignore_ascii_case("lnk")) == Some(true) {
                    let name = path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("App")
                        .to_string();
                    let lnk_str = path.to_string_lossy().to_string();
                    let norm = name.to_lowercase();
                    seen_names.insert(norm.clone());

                    let matched = running_by_exe.iter().find(|(exe, (_, title, _))| {
                        exe.contains(&norm) || title.to_lowercase().contains(&norm)
                    });

                    let (hwnd, is_running, exe_path) = if let Some((_k, (h, _t, ex))) = matched {
                        (Some(*h), true, ex.clone())
                    } else {
                        (None, false, String::new())
                    };

                    let icon_source = if !exe_path.is_empty() {
                        &exe_path
                    } else {
                        &lnk_str
                    };
                    let icon_data_url = extract_icon_data_url(icon_source);
                    pinned_items.push(DockAppItem {
                        id: format!("pin:{}", lnk_str),
                        name,
                        exe_path,
                        lnk_path: Some(lnk_str),
                        hwnd,
                        is_running,
                        icon_data_url,
                    });
                }
            }
        }
    }
    pinned_items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    items.extend(pinned_items);

    // 2. Other running apps not already in pinned list (filtered + sorted deterministically)
    let mut running_items: Vec<DockAppItem> = Vec::new();
    for (_exe_key, (hwnd, title, exe_path)) in running_by_exe {
        let exe_stem = std::path::Path::new(&exe_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&title)
            .to_string();
        let norm = exe_stem.to_lowercase();
        if matches!(
            norm.as_str(),
            "textinputhost"
                | "searchhost"
                | "startmenuexperiencehost"
                | "shellexperiencehost"
                | "applicationframehost"
                | "lockapp"
                | "systemsettings"
                | "widgetservice"
                | "widgets"
        ) {
            continue;
        }
        if seen_names.iter().any(|p| norm.contains(p) || p.contains(&norm)) {
            continue;
        }
        seen_names.insert(norm);

        let icon_data_url = extract_icon_data_url(&exe_path);
        running_items.push(DockAppItem {
            id: format!("run:{}", exe_path),
            name: exe_stem,
            exe_path,
            lnk_path: None,
            hwnd: Some(hwnd),
            is_running: true,
            icon_data_url,
        });
    }
    running_items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    items.extend(running_items);

    items.truncate(16);
    items
}
