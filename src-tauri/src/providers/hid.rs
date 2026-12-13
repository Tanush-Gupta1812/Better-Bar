use crate::models::{ConnectionType, DeviceBattery, DeviceKind};
use crate::providers::{infer_brand_and_kind, BatteryProvider};
use std::collections::HashSet;

#[cfg(windows)]
use windows::{
    core::PCWSTR,
    Win32::Devices::DeviceAndDriverInstallation::{
        SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW,
        SetupDiGetDeviceInterfaceDetailW, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT,
        SP_DEVICE_INTERFACE_DATA, SP_DEVICE_INTERFACE_DETAIL_DATA_W,
    },
    Win32::Devices::HumanInterfaceDevice::{
        HidD_GetAttributes, HidD_GetHidGuid, HidD_GetProductString, HidD_SetOutputReport,
        HidD_GetInputReport, HIDD_ATTRIBUTES,
    },
    Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE},
    Win32::Storage::FileSystem::{
        CreateFileW, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    },
};

pub struct HidBatteryProvider;

impl BatteryProvider for HidBatteryProvider {
    fn name(&self) -> &'static str {
        "hid"
    }

    fn poll(&self, now_ts: i64) -> Vec<DeviceBattery> {
        #[cfg(windows)]
        {
            poll_hid_devices(now_ts)
        }
        #[cfg(not(windows))]
        {
            let _ = now_ts;
            Vec::new()
        }
    }
}

#[cfg(windows)]
fn poll_hid_devices(now_ts: i64) -> Vec<DeviceBattery> {
    let mut devices = Vec::new();
    let mut seen_ids = HashSet::new();

    let hid_guid = unsafe { HidD_GetHidGuid() };
    let dev_info = match unsafe {
        SetupDiGetClassDevsW(
            Some(&hid_guid),
            None,
            None,
            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
        )
    } {
        Ok(h) => h,
        Err(_) => return devices,
    };

    let mut idx = 0u32;
    loop {
        let mut iface_data = SP_DEVICE_INTERFACE_DATA {
            cbSize: std::mem::size_of::<SP_DEVICE_INTERFACE_DATA>() as u32,
            ..Default::default()
        };

        if unsafe { SetupDiEnumDeviceInterfaces(dev_info, None, &hid_guid, idx, &mut iface_data) }.is_err() {
            break;
        }
        idx += 1;

        let mut req_size = 0u32;
        let _ = unsafe {
            SetupDiGetDeviceInterfaceDetailW(dev_info, &iface_data, None, 0, Some(&mut req_size), None)
        };
        if req_size == 0 || req_size > 4096 {
            continue;
        }

        let mut detail_buf = vec![0u8; req_size as usize];
        let detail_ptr = detail_buf.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
        unsafe {
            (*detail_ptr).cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;
        }

        if unsafe {
            SetupDiGetDeviceInterfaceDetailW(
                dev_info,
                &iface_data,
                Some(detail_ptr),
                req_size,
                None,
                None,
            )
        }
        .is_err()
        {
            continue;
        }

        let path_ptr = unsafe { (*detail_ptr).DevicePath.as_ptr() };
        let handle = unsafe {
            CreateFileW(
                PCWSTR(path_ptr),
                0xC000_0000, // GENERIC_READ | GENERIC_WRITE
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                Default::default(),
                None,
            )
        };

        let Ok(handle) = handle else {
            continue;
        };
        if handle == INVALID_HANDLE_VALUE {
            continue;
        }

        let mut attrs = HIDD_ATTRIBUTES {
            Size: std::mem::size_of::<HIDD_ATTRIBUTES>() as u32,
            ..Default::default()
        };

        if unsafe { HidD_GetAttributes(handle, &mut attrs) }.as_bool() {
            // Sony DualSense / DualShock 4
            if attrs.VendorID == 0x054C && matches!(attrs.ProductID, 0x0CE6 | 0x0DF2 | 0x05C4 | 0x09CC) {
                let id = format!("hid:{:04x}:{:04x}", attrs.VendorID, attrs.ProductID);
                if seen_ids.insert(id.clone()) {
                    if let Some((pct, charging)) = read_sony_controller_battery(handle, attrs.ProductID) {
                        let name = read_product_name(handle).unwrap_or_else(|| {
                            if attrs.ProductID == 0x0CE6 || attrs.ProductID == 0x0DF2 {
                                "Sony DualSense".to_string()
                            } else {
                                "Sony DualShock 4".to_string()
                            }
                        });
                        let (brand, kind) = infer_brand_and_kind(&name, DeviceKind::Controller);
                        devices.push(DeviceBattery {
                            id,
                            name,
                            brand,
                            kind,
                            connection: ConnectionType::Usb,
                            percentage: pct,
                            is_charging: charging,
                            is_connected: true,
                            provider: "hid".to_string(),
                            last_updated: now_ts,
                            discharge_rate_per_hour: None,
                            estimated_minutes_remaining: None,
                        });
                    }
                }
            }
            // Logitech HID++ receiver / device (0x046D)
            else if attrs.VendorID == 0x046D {
                let id = format!("hid:046d:{:04x}", attrs.ProductID);
                if !seen_ids.contains(&id) {
                    if let Some((pct, charging)) = try_logitech_hidpp_battery(handle) {
                        seen_ids.insert(id.clone());
                        let name = read_product_name(handle)
                            .unwrap_or_else(|| format!("Logitech Device ({:04X})", attrs.ProductID));
                        let (brand, kind) = infer_brand_and_kind(&name, DeviceKind::Mouse);
                        devices.push(DeviceBattery {
                            id,
                            name,
                            brand,
                            kind,
                            connection: ConnectionType::Wireless24Ghz,
                            percentage: pct,
                            is_charging: charging,
                            is_connected: true,
                            provider: "hid".to_string(),
                            last_updated: now_ts,
                            discharge_rate_per_hour: None,
                            estimated_minutes_remaining: None,
                        });
                    }
                }
            }
        }

        let _ = unsafe { CloseHandle(handle) };
    }

    let _ = unsafe { SetupDiDestroyDeviceInfoList(dev_info) };
    devices
}

#[cfg(windows)]
fn read_product_name(handle: HANDLE) -> Option<String> {
    let mut buf = [0u16; 128];
    if unsafe { HidD_GetProductString(handle, buf.as_mut_ptr() as *mut _, (buf.len() * 2) as u32) }.as_bool() {
        let s: String = buf
            .iter()
            .take_while(|&&c| c != 0)
            .map(|&c| char::from_u32(c as u32).unwrap_or(' '))
            .collect();
        let trimmed = s.trim().to_string();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }
    None
}

#[cfg(windows)]
fn read_sony_controller_battery(handle: HANDLE, pid: u16) -> Option<(u8, bool)> {
    // DualSense USB input report ID 0x01 (64 bytes): byte 53 = battery level + status
    let mut report = [0u8; 64];
    report[0] = 0x01;
    if !unsafe { HidD_GetInputReport(handle, report.as_mut_ptr() as *mut _, report.len() as u32) }.as_bool() {
        return None;
    }

    let bat_byte = if pid == 0x0CE6 || pid == 0x0DF2 {
        report[53]
    } else {
        report[30]
    };

    let level_nibble = bat_byte & 0x0F;
    let status_nibble = (bat_byte >> 4) & 0x0F;
    let charging = status_nibble == 0x01;
    let pct = ((level_nibble.min(10) as u16 * 100) / 10).min(100) as u8;
    Some((pct, charging))
}

#[cfg(windows)]
fn try_logitech_hidpp_battery(handle: HANDLE) -> Option<(u8, bool)> {
    // Non-blocking quick HID++ 1.0/2.0 probe via output report + input report
    // Report ID 0x10 (short 7-byte): [0x10, 0xFF (receiver/device), 0x81, 0x07, 0x00, 0x00, 0x00]
    let mut out = [0u8; 7];
    out[0] = 0x10;
    out[1] = 0x01;
    out[2] = 0x00;
    out[3] = 0x00;

    if !unsafe { HidD_SetOutputReport(handle, out.as_ptr() as *const _, out.len() as u32) }.as_bool() {
        return None;
    }

    let mut inp = [0u8; 20];
    inp[0] = 0x11;
    if unsafe { HidD_GetInputReport(handle, inp.as_mut_ptr() as *mut _, inp.len() as u32) }.as_bool() {
        if inp[2] == 0x10 && inp[4] <= 100 {
            return Some((inp[4], inp[6] == 0x01 || inp[6] == 0x03));
        }
    }
    None
}
