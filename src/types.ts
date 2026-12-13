export type DeviceKind =
  | "mouse"
  | "keyboard"
  | "headset"
  | "earbuds"
  | "speaker"
  | "controller"
  | "laptop"
  | "other";

export type ConnectionType =
  | "bluetooth"
  | "wireless24_ghz"
  | "xbox_wireless"
  | "usb"
  | "system";

export interface DeviceBattery {
  id: string;
  name: string;
  brand: string;
  kind: DeviceKind;
  connection: ConnectionType;
  percentage: number;
  isCharging: boolean;
  isConnected: boolean;
  provider: string;
  lastUpdated: number;
  dischargeRatePerHour: number | null;
  estimatedMinutesRemaining: number | null;
}

export interface BatterySample {
  timestamp: number;
  percentage: number;
  isCharging: boolean;
}

export interface SystemStats {
  cpuPercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
  ramPercent: number;
  gpuPercent: number | null;
  acPluggedIn: boolean;
}

export interface AppSnapshot {
  devices: DeviceBattery[];
  system: SystemStats;
  timestamp: number;
}

export interface DockAppItem {
  id: string;
  name: string;
  exePath: string;
  lnkPath: string | null;
  hwnd: number | null;
  isRunning: boolean;
  iconDataUrl: string | null;
}

export interface BarConfig {
  mode: "island" | "top_bar" | "bottom_pill" | "taskbar" | "free";
  theme: "obsidian" | "frosted" | "nord" | "cyber" | "liquid_glass";
  showSystemStats: boolean;
  showLaptopBattery: boolean;
  lowBatteryThreshold: number;
  pollIntervalSecs: number;
  clickThrough: boolean;
  shortcut: string;
  dockEnabled: boolean;
  allowScreenshots: boolean;
  timeFormat: "12h" | "24h";
  gpuPreference: "auto" | "dgpu" | "igpu";
}

export const THEME_STYLES: Record<
  BarConfig["theme"],
  {
    surface: string;
    card: string;
    border: string;
    text: string;
    muted: string;
    accent: string;
  }
> = {
  obsidian: {
    surface: "bg-slate-950/88 backdrop-blur-2xl",
    card: "bg-slate-900/75 hover:bg-slate-800/80",
    border: "border-white/12",
    text: "text-slate-100",
    muted: "text-slate-400",
    accent: "text-sky-400",
  },
  frosted: {
    surface: "bg-zinc-900/72 backdrop-blur-3xl",
    card: "bg-white/8 hover:bg-white/12",
    border: "border-white/20",
    text: "text-white",
    muted: "text-zinc-300",
    accent: "text-cyan-300",
  },
  nord: {
    surface: "bg-[#2e3440]/92 backdrop-blur-2xl",
    card: "bg-[#3b4252]/80 hover:bg-[#434c5e]/85",
    border: "border-[#4c566a]/70",
    text: "text-[#eceff4]",
    muted: "text-[#d8dee9]/70",
    accent: "text-[#88c0d0]",
  },
  cyber: {
    surface: "bg-neutral-950/92 backdrop-blur-2xl",
    card: "bg-neutral-900/85 hover:bg-neutral-800/90",
    border: "border-emerald-500/30",
    text: "text-emerald-50",
    muted: "text-emerald-300/65",
    accent: "text-emerald-400",
  },
  liquid_glass: {
    surface: "liquid-glass",
    card: "liquid-glass-card",
    border: "border-transparent",
    text: "text-[#F5F5F7]",
    muted: "text-[#A1A1A6]",
    accent: "text-[#0A84FF]",
  },
};
