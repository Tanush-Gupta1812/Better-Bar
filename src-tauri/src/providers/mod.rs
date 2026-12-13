pub mod bluetooth;
pub mod hid;
pub mod system;
pub mod xinput;

use crate::models::{DeviceBattery, DeviceKind};

pub trait BatteryProvider: Send + Sync {
    fn name(&self) -> &'static str;
    fn poll(&self, now_ts: i64) -> Vec<DeviceBattery>;
}

pub fn infer_brand_and_kind(name: &str, fallback_kind: DeviceKind) -> (String, DeviceKind) {
    let lower = name.to_lowercase();

    let brand = if lower.contains("logitech") || lower.contains("mx ") || lower.contains("g pro") || lower.contains("g502") || lower.contains("g305") || lower.contains("superlight") {
        "Logitech"
    } else if lower.contains("razer") || lower.contains("deathadder") || lower.contains("viper") || lower.contains("blackshark") {
        "Razer"
    } else if lower.contains("steelseries") || lower.contains("arctis") || lower.contains("aerox") {
        "SteelSeries"
    } else if lower.contains("corsair") || lower.contains("hs80") || lower.contains("virtuoso") {
        "Corsair"
    } else if lower.contains("hyperx") || lower.contains("cloud") {
        "HyperX"
    } else if lower.contains("keychron") {
        "Keychron"
    } else if lower.contains("sony") || lower.contains("dualsense") || lower.contains("dualshock") || lower.contains("wh-1000") || lower.contains("wf-1000") || lower.contains("pulse") {
        "Sony"
    } else if lower.contains("xbox") || lower.contains("microsoft") {
        "Xbox"
    } else if lower.contains("apple") || lower.contains("airpods") || lower.contains("magic ") {
        "Apple"
    } else if lower.contains("samsung") || lower.contains("galaxy buds") {
        "Samsung"
    } else if lower.contains("jbl") || lower.contains("quantum") {
        "JBL"
    } else if lower.contains("bose") || lower.contains("quietcomfort") {
        "Bose"
    } else if lower.contains("sennheiser") || lower.contains("momentum") {
        "Sennheiser"
    } else if lower.contains("glorious") {
        "Glorious"
    } else if lower.contains("nuphy") {
        "NuPhy"
    } else if lower.contains("8bitdo") {
        "8BitDo"
    } else if lower.contains("tribit") || lower.contains("stormbox") {
        "Tribit"
    } else if lower.contains("soundcore") || lower.contains("anker") {
        "Soundcore"
    } else if lower.contains("marshall") || lower.contains("emberton") {
        "Marshall"
    } else {
        "Generic"
    };

    let kind = if lower.contains("mouse") || lower.contains("mx master") || lower.contains("mx anywhere") || lower.contains("superlight") || lower.contains("viper") || lower.contains("deathadder") || lower.contains("g502") || lower.contains("g305") || lower.contains("aerox") {
        DeviceKind::Mouse
    } else if lower.contains("keyboard") || lower.contains("keychron") || lower.contains("nuphy") || lower.contains("rainy75") || lower.contains("mx keys") || lower.contains("mx mechanical") {
        DeviceKind::Keyboard
    } else if lower.contains("buds") || lower.contains("airpods") || lower.contains("earbud") || lower.contains("wf-1000") || lower.contains("in-ear") {
        DeviceKind::Earbuds
    } else if lower.contains("speaker") || lower.contains("stormbox") || lower.contains("emberton") || lower.contains("soundlink") || lower.contains("boombox") {
        DeviceKind::Speaker
    } else if lower.contains("headset") || lower.contains("headphone") || lower.contains("arctis") || lower.contains("blackshark") || lower.contains("wh-1000") || lower.contains("quietcomfort") || lower.contains("momentum") || lower.contains("cloud") || lower.contains("quantum") || lower.contains("audio") {
        DeviceKind::Headset
    } else if lower.contains("controller") || lower.contains("xbox") || lower.contains("dualsense") || lower.contains("dualshock") || lower.contains("gamepad") || lower.contains("8bitdo") {
        DeviceKind::Controller
    } else {
        fallback_kind
    };

    (brand.to_string(), kind)
}

pub fn collect_all_devices(now_ts: i64, include_laptop: bool) -> Vec<DeviceBattery> {
    let providers: Vec<Box<dyn BatteryProvider>> = vec![
        Box::new(bluetooth::BluetoothBatteryProvider),
        Box::new(xinput::XInputBatteryProvider),
        Box::new(hid::HidBatteryProvider),
    ];

    let mut all = Vec::new();
    for provider in providers {
        all.extend(provider.poll(now_ts));
    }

    if include_laptop {
        if let Some(sys_bat) = system::poll_system_battery(now_ts) {
            all.push(sys_bat);
        }
    }

    // Deduplicate by normalized name+kind if multiple providers see the same device
    let mut deduped: Vec<DeviceBattery> = Vec::new();
    for dev in all {
        if let Some(existing) = deduped.iter_mut().find(|d| d.id == dev.id || (d.name.eq_ignore_ascii_case(&dev.name) && d.kind == dev.kind)) {
            // Prefer HID or XInput over generic Bluetooth if both report
            if dev.provider == "hid" || dev.provider == "xinput" {
                *existing = dev;
            }
        } else {
            deduped.push(dev);
        }
    }

    deduped
}
