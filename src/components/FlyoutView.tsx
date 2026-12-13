import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  BatteryCharging,
  Clock,
  Cpu,
  HardDrive,
  RefreshCw,
  Settings2,
  TrendingDown,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import "../lib/liquid-glass.js";
import type { Glass } from "../lib/liquid-glass.js";
import type {
  AppSnapshot,
  BarConfig,
  BatterySample,
  DeviceBattery,
} from "../types";
import { THEME_STYLES } from "../types";
import {
  DeviceIcon,
  formatBrandAccent,
  getBatteryBarBg,
  getBatteryColor,
} from "./DeviceIcon";
import { PrismBarCanvas } from "./PrismBarCanvas";

interface FlyoutViewProps {
  snapshot: AppSnapshot;
  config: BarConfig;
}

function formatEta(minutes: number | null): string {
  if (minutes == null) return "Learning usage…";
  if (minutes < 60) return `~${minutes}m left`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `~${h}h ${m}m left` : `~${h}h left`;
}

function formatConnection(conn: DeviceBattery["connection"]): string {
  switch (conn) {
    case "bluetooth":
      return "Bluetooth";
    case "wireless24_ghz":
      return "2.4 GHz";
    case "xbox_wireless":
      return "Xbox Wireless";
    case "usb":
      return "USB";
    case "system":
      return "Internal";
  }
}

function BatterySparkline({ samples }: { samples: BatterySample[] }) {
  if (samples.length < 2) {
    return (
      <div className="h-20 flex items-center justify-center text-xs text-slate-400 border border-white/[0.08] rounded-xl bg-black/20">
        Collecting discharge samples…
      </div>
    );
  }

  const w = 340;
  const h = 72;
  const pad = 6;
  const coords = samples.map((s, idx) => {
    const x = pad + (idx / (samples.length - 1)) * (w - pad * 2);
    const y = h - pad - (s.percentage / 100) * (h - pad * 2);
    return { x, y };
  });
  const points = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const areaPoints = `${pad},${h - pad} ${points} ${w - pad},${h - pad}`;

  return (
    <div className="rounded-xl border border-white/[0.08] bg-black/25 p-2">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-16 overflow-visible">
        <defs>
          <linearGradient id="batAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgb(56, 189, 248)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="rgb(56, 189, 248)" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <polygon fill="url(#batAreaGrad)" points={areaPoints} />
        <polyline
          fill="none"
          stroke="rgb(56, 189, 248)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={points}
        />
      </svg>
      <div className="flex justify-between text-[11px] tabular-nums text-slate-400 px-1 mt-1">
        <span>{samples.length} samples</span>
        <span>
          {samples[0].percentage}% → {samples[samples.length - 1].percentage}%
        </span>
      </div>
    </div>
  );
}

export function FlyoutView({ snapshot, config }: FlyoutViewProps) {
  const theme = THEME_STYLES[config.theme] ?? THEME_STYLES.obsidian;
  const [tab, setTab] = useState<"devices" | "settings">("devices");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<BatterySample[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const prismHeroRef = useRef<HTMLDivElement | null>(null);
  const glassInstanceRef = useRef<Glass | null>(null);

  const isLiquidGlass = config.theme === "liquid_glass";

  useEffect(() => {
    if (!isLiquidGlass || tab !== "devices" || !prismHeroRef.current) {
      glassInstanceRef.current?.destroy();
      glassInstanceRef.current = null;
      return;
    }

    let cancelled = false;
    const host = prismHeroRef.current;

    window.LiquidGlass.attach(host, {
      look: "prism",
      mode: "follow",
      size: 108,
      at: [0.78, 0.5],
      dot: false,
    }).then((g: Glass) => {
      if (cancelled) {
        g.destroy();
      } else {
        glassInstanceRef.current = g;
      }
    });

    return () => {
      cancelled = true;
      glassInstanceRef.current?.destroy();
      glassInstanceRef.current = null;
    };
  }, [isLiquidGlass, tab]);

  useEffect(() => {
    if (isLiquidGlass && glassInstanceRef.current) {
      void glassInstanceRef.current.refresh();
    }
  }, [isLiquidGlass, snapshot.devices.length, snapshot.timestamp]);

  useEffect(() => {
    if (!selectedId) {
      setHistory([]);
      return;
    }
    invoke<BatterySample[]>("get_device_history", { deviceId: selectedId })
      .then(setHistory)
      .catch(() => setHistory([]));
  }, [selectedId, snapshot.timestamp]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await invoke("refresh_now");
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const updateConfig = (patch: Partial<BarConfig>) => {
    const next = { ...config, ...patch };
    void invoke("save_config", { config: next });
  };

  return (
    <div className="w-full h-full p-2">
      <div
        className={`relative w-full h-full rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${
          isLiquidGlass && !config.allowScreenshots
            ? "bg-transparent border-white/25"
            : `${theme.surface} ${theme.border}`
        } ${theme.text}`}
      >
        {isLiquidGlass && (
          <PrismBarCanvas
            windowLabel="flyout"
            borderRadius={16}
            pauseCapture={config.allowScreenshots}
            gpuPreference={config.gpuPreference}
            acPluggedIn={snapshot.system.acPluggedIn}
          />
        )}
        {/* Header */}
        <div
          className={`sticky top-0 z-20 flex items-center justify-between px-4 py-3 border-b border-white/[0.08] ${
            isLiquidGlass ? "bg-black/25 backdrop-blur-md" : ""
          }`}
        >
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full bg-emerald-400" />
            <h1 className="text-sm font-semibold tracking-tight">Better-Bar</h1>
            <span className="text-[11px] tabular-nums px-1.5 py-0.5 rounded-md bg-white/[0.08] text-slate-300">
              {snapshot.devices.length}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <div className="flex items-center p-0.5 rounded-lg bg-white/[0.06] mr-1">
              <button
                type="button"
                onClick={() => setTab("devices")}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer active:scale-[0.97] transition-all duration-100 ${
                  tab === "devices"
                    ? "bg-white/[0.14] text-white shadow-sm"
                    : `${theme.muted} hover:text-white`
                }`}
              >
                Devices
              </button>
              <button
                type="button"
                onClick={() => setTab("settings")}
                className={`p-1.5 rounded-md cursor-pointer active:scale-[0.97] transition-all duration-100 ${
                  tab === "settings"
                    ? "bg-white/[0.14] text-white shadow-sm"
                    : `${theme.muted} hover:text-white`
                }`}
                title="Settings & Layout"
              >
                <Settings2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              className={`p-1.5 rounded-lg cursor-pointer hover:bg-white/10 active:scale-90 transition-all duration-100 ${theme.muted}`}
              title="Refresh devices"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={() => void invoke("hide_flyout")}
              className={`p-1.5 rounded-lg cursor-pointer hover:bg-white/10 active:scale-90 transition-all duration-100 ${theme.muted}`}
              title="Close"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="relative z-10 flex-1 overflow-y-auto p-3 space-y-2.5">
          {tab === "devices" ? (
            <>
              {isLiquidGlass && (
                <div
                  ref={prismHeroRef}
                  className="relative h-24 rounded-xl overflow-hidden border border-white/15 bg-neutral-950 flex items-center px-4 select-none"
                  style={{
                    backgroundImage:
                      "linear-gradient(135deg, rgba(10,10,14,0.96) 24%, rgba(255,59,48,0.75) 44%, rgba(255,204,0,0.8) 54%, rgba(52,199,89,0.75) 64%, rgba(10,132,255,0.8) 76%, rgba(10,10,14,0.96) 92%)",
                  }}
                >
                  <div
                    data-glass
                    className="flex flex-col leading-none tracking-tight"
                  >
                    <span className="text-[30px] font-black text-white">
                      Better-Bar
                    </span>
                    <span className="text-xs font-semibold text-white/85 mt-1 tabular-nums">
                      {snapshot.devices.length} connected · Prism Warp
                    </span>
                  </div>
                </div>
              )}

              {/* System Telemetry Strip */}
              <div className="grid grid-cols-3 gap-2">
                <div className={`rounded-xl border p-2.5 ${theme.card} ${theme.border}`}>
                  <div className={`flex items-center gap-1.5 text-[11px] ${theme.muted}`}>
                    <Cpu className="w-3.5 h-3.5 text-sky-400" />
                    <span>CPU</span>
                  </div>
                  <div className="mt-1 text-base font-semibold tabular-nums">
                    {snapshot.system.cpuPercent.toFixed(1)}%
                  </div>
                </div>
                <div className={`rounded-xl border p-2.5 ${theme.card} ${theme.border}`}>
                  <div className={`flex items-center gap-1.5 text-[11px] ${theme.muted}`}>
                    <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Memory</span>
                  </div>
                  <div className="mt-1 text-base font-semibold tabular-nums">
                    {snapshot.system.ramUsedGb.toFixed(1)}
                    <span className={`text-[11px] font-normal ${theme.muted}`}>
                      /{snapshot.system.ramTotalGb.toFixed(0)}G
                    </span>
                  </div>
                </div>
                <div className={`rounded-xl border p-2.5 ${theme.card} ${theme.border}`}>
                  <div className={`flex items-center gap-1.5 text-[11px] ${theme.muted}`}>
                    <Activity className="w-3.5 h-3.5 text-amber-400" />
                    <span>GPU</span>
                  </div>
                  <div className="mt-1 text-base font-semibold tabular-nums">
                    {snapshot.system.gpuPercent != null
                      ? `${snapshot.system.gpuPercent.toFixed(0)}%`
                      : "N/A"}
                  </div>
                </div>
              </div>

              {/* Device Cards */}
              {snapshot.devices.length === 0 ? (
                <div
                  className={`rounded-xl border p-6 text-center ${theme.card} ${theme.border}`}
                >
                  <Activity className="w-7 h-7 mx-auto mb-2 text-slate-400 opacity-70" />
                  <p className="text-sm font-medium">No wireless batteries detected</p>
                  <p className={`text-xs mt-1 ${theme.muted}`}>
                    Connect a Bluetooth headset/mouse, Xbox controller, DualSense, or Logitech HID++ device.
                  </p>
                </div>
              ) : (
                snapshot.devices.map((dev) => {
                  const isSelected = selectedId === dev.id;
                  const pctColor = getBatteryColor(
                    dev.percentage,
                    dev.isCharging,
                    config.lowBatteryThreshold
                  );
                  const barBg = getBatteryBarBg(
                    dev.percentage,
                    dev.isCharging,
                    config.lowBatteryThreshold
                  );

                  return (
                    <div
                      key={dev.id}
                      onClick={() =>
                        setSelectedId(isSelected ? null : dev.id)
                      }
                      className={`rounded-xl border p-3 cursor-pointer active:scale-[0.985] transition-all duration-150 ${theme.card} ${theme.border}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-lg bg-white/8 flex items-center justify-center shrink-0">
                            <DeviceIcon
                              kind={dev.kind}
                              className={`w-4 h-4 ${pctColor}`}
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">
                              {dev.name}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span
                                className={`text-[10px] px-1.5 py-0.2 rounded border ${formatBrandAccent(
                                  dev.brand
                                )}`}
                              >
                                {dev.brand}
                              </span>
                              <span className={`text-[11px] ${theme.muted}`}>
                                {formatConnection(dev.connection)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className={`text-lg font-bold tabular-nums flex items-center justify-end gap-1 ${pctColor}`}>
                            {dev.isCharging && (
                              <BatteryCharging className="w-4 h-4" />
                            )}
                            <span>{dev.percentage}%</span>
                          </div>
                        </div>
                      </div>

                      {/* Progress bar */}
                      <div className="mt-2.5 h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${barBg}`}
                          style={{ width: `${dev.percentage}%` }}
                        />
                      </div>

                      {/* Analytics footer */}
                      <div
                        className={`mt-2 flex items-center justify-between text-[11px] ${theme.muted}`}
                      >
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {dev.isCharging
                            ? "Charging"
                            : formatEta(dev.estimatedMinutesRemaining)}
                        </span>
                        {dev.dischargeRatePerHour != null && !dev.isCharging && (
                          <span className="flex items-center gap-1">
                            <TrendingDown className="w-3 h-3" />
                            {dev.dischargeRatePerHour}%/hr
                          </span>
                        )}
                      </div>

                      {isSelected && (
                        <div className="mt-3 pt-2.5 border-t border-white/10">
                          <div className="text-[11px] font-medium mb-1.5 text-slate-300">
                            Battery Discharge History
                          </div>
                          <BatterySparkline samples={history} />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          ) : (
            <div className="space-y-3">
              {/* Bar Mode */}
              <div className={`rounded-xl border p-3 ${theme.card} ${theme.border}`}>
                <div className="text-xs font-semibold mb-2">Bar Layout Mode</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ["island", "Dynamic Island"],
                      ["top_bar", "Top Full Bar"],
                      ["bottom_pill", "Bottom Pill"],
                      ["taskbar", "Taskbar"],
                      ["free", "Free Drag"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updateConfig({ mode: val })}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                        config.mode === val
                          ? "bg-sky-500/25 border-sky-400/50 text-sky-200"
                          : "bg-white/5 border-white/10 hover:bg-white/10"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Theme */}
              <div className={`rounded-xl border p-3 ${theme.card} ${theme.border}`}>
                <div className="text-xs font-semibold mb-2">Theme</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ["obsidian", "Obsidian"],
                      ["frosted", "Frosted Glass"],
                      ["liquid_glass", "Liquid Glass"],
                      ["nord", "Nord"],
                      ["cyber", "Cyber Emerald"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updateConfig({ theme: val })}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                        config.theme === val
                          ? "bg-sky-500/25 border-sky-400/50 text-sky-200"
                          : "bg-white/5 border-white/10 hover:bg-white/10"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Toggles & Shortcut */}
              <div className={`rounded-xl border p-3 space-y-2.5 ${theme.card} ${theme.border}`}>
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>macOS Dock (replaces Windows taskbar)</span>
                  <input
                    type="checkbox"
                    checked={config.dockEnabled}
                    onChange={(e) =>
                      updateConfig({ dockEnabled: e.target.checked })
                    }
                    className="accent-sky-400"
                  />
                </label>
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Allow Screenshots (disables capture lock)</span>
                  <input
                    type="checkbox"
                    checked={config.allowScreenshots}
                    onChange={(e) =>
                      updateConfig({ allowScreenshots: e.target.checked })
                    }
                    className="accent-sky-400"
                  />
                </label>
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Click-through Bar (uncheck to drag)</span>
                  <input
                    type="checkbox"
                    checked={config.clickThrough}
                    onChange={(e) =>
                      updateConfig({ clickThrough: e.target.checked })
                    }
                    className="accent-sky-400"
                  />
                </label>
                <div className="flex items-center justify-between text-xs">
                  <span>Time Format</span>
                  <select
                    value={config.timeFormat}
                    onChange={(e) =>
                      updateConfig({
                        timeFormat: e.target.value as "12h" | "24h",
                      })
                    }
                    className="px-2 py-1 rounded bg-black/40 border border-white/15 text-xs text-slate-100"
                  >
                    <option value="24h">24-hour</option>
                    <option value="12h">12-hour (AM/PM)</option>
                  </select>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span>
                    Prism GPU ({snapshot.system.acPluggedIn ? "AC" : "Battery"})
                  </span>
                  <select
                    value={config.gpuPreference}
                    onChange={(e) =>
                      updateConfig({
                        gpuPreference: e.target.value as "auto" | "dgpu" | "igpu",
                      })
                    }
                    className="px-2 py-1 rounded bg-black/40 border border-white/15 text-xs text-slate-100"
                  >
                    <option value="auto">Auto (AC→dGPU / Bat→iGPU)</option>
                    <option value="dgpu">dGPU (High Performance)</option>
                    <option value="igpu">iGPU (Power Saver)</option>
                  </select>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span>Dropdown Shortcut</span>
                  <select
                    value={config.shortcut}
                    onChange={(e) => updateConfig({ shortcut: e.target.value })}
                    className="px-2 py-1 rounded bg-black/40 border border-white/15 text-xs text-slate-100"
                  >
                    <option value="Ctrl+Shift+B">Ctrl + Shift + B</option>
                    <option value="Ctrl+Alt+B">Ctrl + Alt + B</option>
                    <option value="Alt+B">Alt + B</option>
                    <option value="Ctrl+Shift+Space">Ctrl + Shift + Space</option>
                  </select>
                </div>
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Show CPU & RAM on Bar</span>
                  <input
                    type="checkbox"
                    checked={config.showSystemStats}
                    onChange={(e) =>
                      updateConfig({ showSystemStats: e.target.checked })
                    }
                    className="accent-sky-400"
                  />
                </label>
                <label className="flex items-center justify-between text-xs cursor-pointer">
                  <span>Include Laptop / System Battery</span>
                  <input
                    type="checkbox"
                    checked={config.showLaptopBattery}
                    onChange={(e) =>
                      updateConfig({ showLaptopBattery: e.target.checked })
                    }
                    className="accent-sky-400"
                  />
                </label>
                <div className="flex items-center justify-between text-xs">
                  <span>Low Battery Alert (%)</span>
                  <input
                    type="number"
                    min={5}
                    max={50}
                    value={config.lowBatteryThreshold}
                    onChange={(e) =>
                      updateConfig({
                        lowBatteryThreshold: Number(e.target.value) || 20,
                      })
                    }
                    className="w-16 px-2 py-1 rounded bg-black/30 border border-white/15 text-right tabular-nums"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => void invoke("quit_app")}
                className="w-full py-2 rounded-xl border border-rose-500/35 bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold cursor-pointer active:scale-[0.985] transition-all"
              >
                Quit Better-Bar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
