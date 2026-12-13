use crate::models::{ConnectionType, DeviceBattery, DeviceKind};
use crate::providers::{infer_brand_and_kind, BatteryProvider};
use std::collections::HashSet;

#[cfg(windows)]
use windows::{
    core::GUID,
    Win32::Devices::DeviceAndDriverInstallation::{
        SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW,
        SetupDiGetDevicePropertyW, DIGCF_ALLCLASSES, DIGCF_PRESENT, HDEVINFO, SP_DEVINFO_DATA,
    },
    Win32::Devices::Properties::{
        DEVPROPKEY, DEVPROPTYPE, DEVPROP_TYPE_BOOLEAN, DEVPROP_TYPE_BYTE, DEVPROP_TYPE_STRING,
    },
};

pub struct BluetoothBatteryProvider;

impl BatteryProvider for BluetoothBatteryProvider {
    fn name(&self) -> &'static str {
        "bluetooth"
    }

    fn poll(&self, now_ts: i64) -> Vec<DeviceBattery> {
        #[cfg(windows)]
        {
            poll_windows_bt_batteries(now_ts)
        }
        #[cfg(not(windows))]
        {
            let _ = now_ts;
            Vec::new()
        }
    }
}

#[cfg(windows)]
const DEVPKEY_BLUETOOTH_BATTERY: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x104EA319_6EE2_4701_BD47_8DDBF425BBE5),
    pid: 2,
};

#[cfg(windows)]
const DEVPKEY_DEVICE_FRIENDLY_NAME: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0xA45C254E_DF1C_4EFD_8020_67D146A850E0),
    pid: 14,
};

#[cfg(windows)]
const DEVPKEY_DEVICE_DESC: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0xA45C254E_DF1C_4EFD_8020_67D146A850E0),
    pid: 2,
};

#[cfg(windows)]
const DEVPKEY_DEVICE_INSTANCE_ID: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x78C34FC8_104A_4ACA_9EA4_524D52996E57),
    pid: 256,
};

#[cfg(windows)]
const DEVPKEY_DEVICE_IS_CONNECTED: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x83DA6326_97A6_4088_9453_A1923F573B29),
    pid: 15,
};

#[cfg(windows)]
fn get_prop_byte(dev_info: HDEVINFO, dev_data: &SP_DEVINFO_DATA, key: &DEVPROPKEY) -> Option<u8> {
    let mut prop_type = DEVPROPTYPE::default();
    let mut buf = [0u8; 8];
    let mut req_size = 0u32;
    let ok = unsafe {
        SetupDiGetDevicePropertyW(
            dev_info,
            dev_data,
            key,
            &mut prop_type,
            Some(&mut buf),
            Some(&mut req_size),
            0,
        )
    };
    if ok.is_ok() && prop_type == DEVPROP_TYPE_BYTE && req_size >= 1 {
        Some(buf[0])
    } else {
        None
    }
}

#[cfg(windows)]
fn get_prop_bool(dev_info: HDEVINFO, dev_data: &SP_DEVINFO_DATA, key: &DEVPROPKEY) -> Option<bool> {
    let mut prop_type = DEVPROPTYPE::default();
    let mut buf = [0u8; 4];
    let mut req_size = 0u32;
    let ok = unsafe {
        SetupDiGetDevicePropertyW(
            dev_info,
            dev_data,
            key,
            &mut prop_type,
            Some(&mut buf),
            Some(&mut req_size),
            0,
        )
    };
    if ok.is_ok() && prop_type == DEVPROP_TYPE_BOOLEAN && req_size >= 1 {
        Some(buf[0] != 0)
    } else {
        None
    }
}

#[cfg(windows)]
fn get_prop_string(dev_info: HDEVINFO, dev_data: &SP_DEVINFO_DATA, key: &DEVPROPKEY) -> Option<String> {
    let mut prop_type = DEVPROPTYPE::default();
    let mut buf = vec![0u8; 512];
    let mut req_size = 0u32;
    let ok = unsafe {
        SetupDiGetDevicePropertyW(
            dev_info,
            dev_data,
            key,
            &mut prop_type,
            Some(&mut buf),
            Some(&mut req_size),
            0,
        )
    };
    if ok.is_ok() && prop_type == DEVPROP_TYPE_STRING && req_size >= 2 {
        let len_u16 = (req_size as usize) / 2;
        let u16_slice: Vec<u16> = buf
            .chunks_exact(2)
            .take(len_u16)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .take_while(|&w| w != 0)
            .collect();
        let s = String::from_utf16_lossy(&u16_slice).trim().to_string();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    } else {
        None
    }
}

#[cfg(windows)]
fn clean_bt_name(raw: &str) -> String {
    let mut s = raw
        .replace(" Hands-Free AG Audio", "")
        .replace(" Hands-Free AG", "")
        .replace(" Hands-Free", "")
        .replace(" Stereo", "")
        .replace(" Avrcp Transport", "")
        .trim()
        .to_string();

    for prefix in [
        "Speakers (",
        "Headphones (",
        "Headset (",
        "Headset Earphone (",
        "Headset Microphone (",
    ] {
        if let Some(rest) = s.strip_prefix(prefix) {
            if let Some(inner) = rest.strip_suffix(')') {
                s = inner.trim().to_string();
                break;
            }
        }
    }

    s
}

#[cfg(windows)]
fn poll_windows_bt_batteries(now_ts: i64) -> Vec<DeviceBattery> {
    let mut devices = Vec::new();
    let mut seen_names = HashSet::new();

    let dev_info = match unsafe {
        SetupDiGetClassDevsW(None, None, None, DIGCF_ALLCLASSES | DIGCF_PRESENT)
    } {
        Ok(handle) => handle,
        Err(_) => return devices,
    };

    // Collect connected device names (including AudioEndpoints like "Speakers (Tribit StormBox Mini+)")
    // and battery-bearing nodes in a single enumeration pass.
    let mut connected_names: HashSet<String> = HashSet::new();
    let mut candidates: Vec<(String, String, u8, bool)> = Vec::new();

    let mut idx = 0u32;
    loop {
        let mut dev_data = SP_DEVINFO_DATA {
            cbSize: std::mem::size_of::<SP_DEVINFO_DATA>() as u32,
            ..Default::default()
        };

        let res = unsafe { SetupDiEnumDeviceInfo(dev_info, idx, &mut dev_data) };
        if res.is_err() {
            break;
        }
        idx += 1;

        let is_connected = get_prop_bool(dev_info, &dev_data, &DEVPKEY_DEVICE_IS_CONNECTED);
        let raw_name = get_prop_string(dev_info, &dev_data, &DEVPKEY_DEVICE_FRIENDLY_NAME)
            .or_else(|| get_prop_string(dev_info, &dev_data, &DEVPKEY_DEVICE_DESC));

        if is_connected == Some(true) {
            if let Some(ref name) = raw_name {
                connected_names.insert(clean_bt_name(name).to_lowercase());
            }
        }

        let Some(pct) = get_prop_byte(dev_info, &dev_data, &DEVPKEY_BLUETOOTH_BATTERY) else {
            continue;
        };

        if pct > 100 {
            continue;
        }

        let clean_name = clean_bt_name(raw_name.as_deref().unwrap_or("Bluetooth Device"));
        let instance_id = get_prop_string(dev_info, &dev_data, &DEVPKEY_DEVICE_INSTANCE_ID)
            .unwrap_or_else(|| format!("bt:{}", clean_name));

        candidates.push((clean_name, instance_id, pct, is_connected == Some(true)));
    }

    let _ = unsafe { SetupDiDestroyDeviceInfoList(dev_info) };

    for (clean_name, instance_id, pct, self_connected) in candidates {
        let key = clean_name.to_lowercase();
        let active = self_connected || connected_names.contains(&key);
        if !active || !seen_names.insert(key) {
            continue;
        }

        let (brand, kind) = infer_brand_and_kind(&clean_name, DeviceKind::Other);

        devices.push(DeviceBattery {
            id: format!("bt:{}", instance_id),
            name: clean_name,
            brand,
            kind,
            connection: ConnectionType::Bluetooth,
            percentage: pct,
            is_charging: false,
            is_connected: true,
            provider: "bluetooth".to_string(),
            last_updated: now_ts,
            discharge_rate_per_hour: None,
            estimated_minutes_remaining: None,
        });
    }

    devices
}
