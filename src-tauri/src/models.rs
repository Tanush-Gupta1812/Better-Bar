use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DeviceKind {
    Mouse,
    Keyboard,
    Headset,
    Earbuds,
    Speaker,
    Controller,
    Laptop,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionType {
    Bluetooth,
    Wireless24Ghz,
    XboxWireless,
    Usb,
    System,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceBattery {
    pub id: String,
    pub name: String,
    pub brand: String,
    pub kind: DeviceKind,
    pub connection: ConnectionType,
    pub percentage: u8,
    pub is_charging: bool,
    pub is_connected: bool,
    pub provider: String,
    pub last_updated: i64,
    pub discharge_rate_per_hour: Option<f32>,
    pub estimated_minutes_remaining: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatterySample {
    pub timestamp: i64,
    pub percentage: u8,
    pub is_charging: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStats {
    pub cpu_percent: f32,
    pub ram_used_gb: f32,
    pub ram_total_gb: f32,
    pub ram_percent: f32,
    pub gpu_percent: Option<f32>,
    pub ac_plugged_in: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub devices: Vec<DeviceBattery>,
    pub system: SystemStats,
    pub timestamp: i64,
}

fn default_true() -> bool {
    true
}

fn default_shortcut() -> String {
    "Ctrl+Shift+B".to_string()
}

fn default_time_format() -> String {
    "24h".to_string()
}

fn default_gpu_mode() -> String {
    "auto".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockAppItem {
    pub id: String,
    pub name: String,
    pub exe_path: String,
    pub lnk_path: Option<String>,
    pub hwnd: Option<isize>,
    pub is_running: bool,
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BarConfig {
    pub mode: String, // "island" | "top_bar" | "bottom_pill" | "taskbar" | "free"
    pub theme: String, // "obsidian" | "frosted" | "nord" | "cyber" | "liquid_glass"
    pub show_system_stats: bool,
    pub show_laptop_battery: bool,
    pub low_battery_threshold: u8,
    pub poll_interval_secs: u64,
    #[serde(default = "default_true")]
    pub click_through: bool,
    #[serde(default = "default_shortcut")]
    pub shortcut: String,
    #[serde(default)]
    pub dock_enabled: bool,
    #[serde(default)]
    pub allow_screenshots: bool,
    #[serde(default = "default_time_format")]
    pub time_format: String, // "12h" | "24h"
    #[serde(default = "default_gpu_mode")]
    pub gpu_preference: String, // "auto" | "dgpu" | "igpu"
}

impl Default for BarConfig {
    fn default() -> Self {
        Self {
            mode: "island".to_string(),
            theme: "obsidian".to_string(),
            show_system_stats: true,
            show_laptop_battery: true,
            low_battery_threshold: 20,
            poll_interval_secs: 5,
            click_through: true,
            shortcut: default_shortcut(),
            dock_enabled: false,
            allow_screenshots: false,
            time_format: default_time_format(),
            gpu_preference: default_gpu_mode(),
        }
    }
}
