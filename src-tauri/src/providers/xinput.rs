use crate::models::{ConnectionType, DeviceBattery, DeviceKind};
use crate::providers::BatteryProvider;

#[cfg(windows)]
use windows::Win32::UI::Input::XboxController::{
    XInputGetBatteryInformation, XInputGetState, BATTERY_DEVTYPE_GAMEPAD,
    BATTERY_LEVEL_EMPTY, BATTERY_LEVEL_FULL, BATTERY_LEVEL_LOW, BATTERY_LEVEL_MEDIUM,
    BATTERY_TYPE_ALKALINE, BATTERY_TYPE_DISCONNECTED, BATTERY_TYPE_NIMH, BATTERY_TYPE_WIRED,
    XINPUT_BATTERY_INFORMATION, XINPUT_STATE,
};

pub struct XInputBatteryProvider;

impl BatteryProvider for XInputBatteryProvider {
    fn name(&self) -> &'static str {
        "xinput"
    }

    fn poll(&self, now_ts: i64) -> Vec<DeviceBattery> {
        #[cfg(windows)]
        {
            poll_xinput_controllers(now_ts)
        }
        #[cfg(not(windows))]
        {
            let _ = now_ts;
            Vec::new()
        }
    }
}

#[cfg(windows)]
fn poll_xinput_controllers(now_ts: i64) -> Vec<DeviceBattery> {
    let mut devices = Vec::new();

    for slot in 0..4u32 {
        let mut state = XINPUT_STATE::default();
        if unsafe { XInputGetState(slot, &mut state) } != 0 {
            continue;
        }

        let mut bat = XINPUT_BATTERY_INFORMATION::default();
        if unsafe { XInputGetBatteryInformation(slot, BATTERY_DEVTYPE_GAMEPAD, &mut bat) } != 0 {
            continue;
        }

        if bat.BatteryType == BATTERY_TYPE_DISCONNECTED {
            continue;
        }

        let is_charging = bat.BatteryType == BATTERY_TYPE_WIRED;
        let percentage = match bat.BatteryLevel {
            BATTERY_LEVEL_EMPTY => 5,
            BATTERY_LEVEL_LOW => 25,
            BATTERY_LEVEL_MEDIUM => 60,
            BATTERY_LEVEL_FULL => 100,
            _ => {
                if is_charging {
                    100
                } else {
                    50
                }
            }
        };

        let conn = if bat.BatteryType == BATTERY_TYPE_WIRED {
            ConnectionType::Usb
        } else if bat.BatteryType == BATTERY_TYPE_ALKALINE || bat.BatteryType == BATTERY_TYPE_NIMH {
            ConnectionType::XboxWireless
        } else {
            ConnectionType::XboxWireless
        };

        devices.push(DeviceBattery {
            id: format!("xinput:slot-{}", slot),
            name: format!("Xbox Controller #{}", slot + 1),
            brand: "Xbox".to_string(),
            kind: DeviceKind::Controller,
            connection: conn,
            percentage,
            is_charging,
            is_connected: true,
            provider: "xinput".to_string(),
            last_updated: now_ts,
            discharge_rate_per_hour: None,
            estimated_minutes_remaining: None,
        });
    }

    devices
}
