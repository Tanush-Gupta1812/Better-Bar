use crate::models::{ConnectionType, DeviceBattery, DeviceKind, SystemStats};

#[cfg(windows)]
use windows::Win32::Foundation::FILETIME;
#[cfg(windows)]
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
#[cfg(windows)]
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
#[cfg(windows)]
use windows::Win32::System::Threading::GetSystemTimes;

use std::sync::Mutex;

static PREV_CPU: Mutex<Option<(u64, u64)>> = Mutex::new(None);

pub fn poll_system_battery(now_ts: i64) -> Option<DeviceBattery> {
    #[cfg(windows)]
    {
        let mut status = SYSTEM_POWER_STATUS::default();
        if unsafe { GetSystemPowerStatus(&mut status) }.is_err() {
            return None;
        }
        // 128 = no system battery (desktop PC), 255 = unknown
        if status.BatteryFlag == 128 || status.BatteryLifePercent == 255 {
            return None;
        }
        let is_charging = status.ACLineStatus == 1 || (status.BatteryFlag & 8) != 0;
        let pct = status.BatteryLifePercent.min(100);

        Some(DeviceBattery {
            id: "system:battery".to_string(),
            name: "This PC".to_string(),
            brand: "Windows".to_string(),
            kind: DeviceKind::Laptop,
            connection: ConnectionType::System,
            percentage: pct,
            is_charging,
            is_connected: true,
            provider: "system".to_string(),
            last_updated: now_ts,
            discharge_rate_per_hour: None,
            estimated_minutes_remaining: if status.BatteryLifeTime != u32::MAX {
                Some(status.BatteryLifeTime / 60)
            } else {
                None
            },
        })
    }
    #[cfg(not(windows))]
    {
        let _ = now_ts;
        None
    }
}

pub fn is_ac_plugged_in() -> bool {
    #[cfg(windows)]
    {
        let mut status = SYSTEM_POWER_STATUS::default();
        if unsafe { GetSystemPowerStatus(&mut status) }.is_ok() {
            return status.ACLineStatus == 1;
        }
        true
    }
    #[cfg(not(windows))]
    {
        true
    }
}

pub fn poll_system_stats() -> SystemStats {
    #[cfg(windows)]
    {
        let cpu_percent = read_cpu_percent();
        let (ram_used_gb, ram_total_gb, ram_percent) = read_ram_stats();
        let gpu_percent = read_gpu_percent();
        let ac_plugged_in = is_ac_plugged_in();
        SystemStats {
            cpu_percent,
            ram_used_gb,
            ram_total_gb,
            ram_percent,
            gpu_percent,
            ac_plugged_in,
        }
    }
    #[cfg(not(windows))]
    {
        SystemStats {
            cpu_percent: 0.0,
            ram_used_gb: 0.0,
            ram_total_gb: 0.0,
            ram_percent: 0.0,
            gpu_percent: None,
            ac_plugged_in: true,
        }
    }
}

#[cfg(windows)]
fn read_gpu_percent() -> Option<f32> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new("nvidia-smi")
        .args(["--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let val = text.lines().next()?.trim().parse::<f32>().ok()?;
    Some(val.clamp(0.0, 100.0))
}

#[cfg(windows)]
fn filetime_to_u64(ft: FILETIME) -> u64 {
    ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
}

#[cfg(windows)]
fn read_cpu_percent() -> f32 {
    let mut idle = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();

    if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
        return 0.0;
    }

    let idle_u = filetime_to_u64(idle);
    let total_u = filetime_to_u64(kernel) + filetime_to_u64(user);

    let mut guard = PREV_CPU.lock().unwrap();
    let pct = if let Some((prev_idle, prev_total)) = *guard {
        let d_idle = idle_u.saturating_sub(prev_idle);
        let d_total = total_u.saturating_sub(prev_total);
        if d_total > 0 {
            let busy = d_total.saturating_sub(d_idle) as f32;
            ((busy / d_total as f32) * 100.0).clamp(0.0, 100.0)
        } else {
            0.0
        }
    } else {
        0.0
    };

    *guard = Some((idle_u, total_u));
    (pct * 10.0).round() / 10.0
}

#[cfg(windows)]
fn read_ram_stats() -> (f32, f32, f32) {
    let mut mem = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GlobalMemoryStatusEx(&mut mem) }.is_err() {
        return (0.0, 0.0, 0.0);
    }

    let total_gb = mem.ullTotalPhys as f32 / (1024.0 * 1024.0 * 1024.0);
    let avail_gb = mem.ullAvailPhys as f32 / (1024.0 * 1024.0 * 1024.0);
    let used_gb = (total_gb - avail_gb).max(0.0);
    let pct = mem.dwMemoryLoad as f32;

    (
        (used_gb * 10.0).round() / 10.0,
        (total_gb * 10.0).round() / 10.0,
        pct,
    )
}
