# Better-Bar

A modern, lightweight **Windows 11 wireless device battery & system status bar** built with **Rust + Tauri v2 + React + Tailwind CSS** — inspired by [BatteryHub](https://github.com/krisgfx9/Wireless-Device-Battery-Monitor), with a customizable floating/docked bar, glassmorphic flyout dashboard, and battery discharge analytics.

## Features

- **Native Windows Battery Providers (Zero Vendor Bloat):**
  - **Bluetooth / BLE (`DEVPKEY_Bluetooth_Battery`)**: Reads battery levels for Bluetooth mice, keyboards, headphones, earbuds, and controllers via Windows SetupAPI.
  - **Xbox Wireless / XInput**: Polls connected Xbox controllers (`XInputGetBatteryInformation`).
  - **Direct HID (`HidD_*`)**: Supports Sony DualSense / DualShock 4 and Logitech HID++ devices, with a modular `BatteryProvider` trait for adding more protocols.
  - **System Power & Telemetry**: Optional laptop/UPS battery (`GetSystemPowerStatus`), CPU load (`GetSystemTimes`), and RAM usage (`GlobalMemoryStatusEx`).
- **Customizable Bar Modes & Themes:**
  - Modes: **Dynamic Island**, **Top Full Bar**, **Bottom Pill**, and **Free Drag**.
  - Themes: **Obsidian**, **Frosted Glass**, **Liquid Glass**, **Nord**, and **Cyber Emerald**.
- **Battery Analytics:**
  - Persists battery history in `%APPDATA%/Better-Bar/battery_history.json`.
  - Calculates discharge rate (`%/hr`), estimated time remaining, and renders an interactive SVG sparkline per device.

## Prerequisites

1. **Node.js** (v18+) — already installed (`v24.18.0`).
2. **Rust** (`rustc` / `cargo`) — already installed via `rustup`.
3. **One C++ Linker** (either):
   - **Recommended:** Install **Visual Studio 2022 Build Tools** with the **Desktop development with C++** workload (and remove `src-tauri/.cargo/config.toml` to use the default `x86_64-pc-windows-msvc` target).
   - **Or (MinGW-w64 GNU):** Run `rustup target add x86_64-pc-windows-gnu` (uses the installed WinLibs `gcc.exe` via `src-tauri/.cargo/config.toml`).

## Development

```powershell
npm install
npm run tauri dev
```

## Production Build

```powershell
npm run tauri build
```
