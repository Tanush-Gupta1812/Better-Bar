import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, Cpu, GripVertical, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppSnapshot, BarConfig } from "../types";
import { THEME_STYLES } from "../types";
import {
  DeviceIcon,
  getBatteryBarBg,
  getBatteryColor,
} from "./DeviceIcon";
import { PrismBarCanvas } from "./PrismBarCanvas";

interface BarViewProps {
  snapshot: AppSnapshot;
  config: BarConfig;
}

export function BarView({ snapshot, config }: BarViewProps) {
  const theme = THEME_STYLES[config.theme] ?? THEME_STYLES.obsidian;
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(id);
  }, []);

  const timeStr = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: config.timeFormat === "12h",
  });

  const isTopBar = config.mode === "top_bar";
  const isTaskbar = config.mode === "taskbar";
  const isLiquidGlass = config.theme === "liquid_glass";

  return (
    <div
      className={`w-full h-full flex items-center ${
        isTopBar
          ? "px-3 justify-between"
          : isTaskbar
          ? "p-0 justify-end"
          : "p-1 justify-center"
      }`}
    >
      <div
        className={`relative overflow-hidden flex items-center gap-2 border shadow-lg transition-all duration-200 ${
          isLiquidGlass && !config.allowScreenshots
            ? "bg-transparent border-white/30"
            : `${theme.surface} ${theme.border}`
        } ${theme.text} ${
          isTopBar
            ? "w-full h-full rounded-none border-x-0 border-t-0 px-4 justify-between"
            : isTaskbar
            ? "h-full rounded-xl px-2.5 shadow-none"
            : "h-12 rounded-full px-3.5"
        }`}
      >
        {isLiquidGlass && (
          <PrismBarCanvas
            borderRadius={isTopBar ? 0 : isTaskbar ? 12 : 24}
            pauseCapture={config.allowScreenshots}
            gpuPreference={config.gpuPreference}
            acPluggedIn={snapshot.system.acPluggedIn}
          />
        )}
        <div className="relative z-10 flex items-center gap-2 w-full justify-between">
        {config.mode === "free" && !config.clickThrough && (
          <div
            data-tauri-drag-region
            title="Drag Better-Bar"
            className={`cursor-grab active:cursor-grabbing pr-0.5 ${theme.muted}`}
          >
            <GripVertical className="w-3.5 h-3.5 pointer-events-none" />
          </div>
        )}

        {/* Devices strip */}
        <button
          type="button"
          onClick={() => void invoke("toggle_flyout")}
          className="flex items-center gap-2 cursor-pointer bg-transparent border-0 p-0 text-inherit focus:outline-none active:scale-[0.985] transition-transform duration-100 ease-out"
          title="Open Better-Bar Dashboard"
        >
          {snapshot.devices.length === 0 ? (
            <span className={`text-xs font-medium px-2 ${theme.muted}`}>
              No wireless devices
            </span>
          ) : (
            snapshot.devices.slice(0, 5).map((dev) => {
              const colorCls = getBatteryColor(
                dev.percentage,
                dev.isCharging,
                config.lowBatteryThreshold
              );
              const barCls = getBatteryBarBg(
                dev.percentage,
                dev.isCharging,
                config.lowBatteryThreshold
              );
              const isLow =
                !dev.isCharging && dev.percentage <= config.lowBatteryThreshold;

              return (
                <div
                  key={dev.id}
                  className="relative flex items-center gap-1.5 px-2 py-1 rounded-full bg-white/[0.06] hover:bg-white/[0.11] transition-colors duration-150"
                  title={`${dev.name}: ${dev.percentage}%${
                    dev.isCharging ? " (Charging)" : ""
                  }`}
                >
                  <DeviceIcon kind={dev.kind} className={`w-3.5 h-3.5 ${colorCls}`} />
                  <span
                    className={`text-xs font-semibold tabular-nums ${
                      isLow ? "text-rose-400" : ""
                    }`}
                  >
                    {dev.percentage}%
                  </span>
                  {dev.isCharging && (
                    <Zap className="w-3 h-3 text-emerald-400 fill-emerald-400" />
                  )}
                  <div className="absolute bottom-0 left-2 right-2 h-[2px] rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ease-out ${barCls}`}
                      style={{ width: `${dev.percentage}%` }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </button>

        {/* System stats & clock */}
        <div className="flex items-center gap-2 pl-2 border-l border-white/[0.08]">
          {config.showSystemStats && (
            <div className={`flex items-center gap-1.5 text-[11px] tabular-nums ${theme.muted}`}>
              <Cpu className="w-3 h-3" />
              <span>{Math.round(snapshot.system.cpuPercent)}%</span>
              <span className="opacity-40">·</span>
              <span>{Math.round(snapshot.system.ramPercent)}%</span>
              {snapshot.system.gpuPercent != null && (
                <>
                  <span className="opacity-40">·</span>
                  <span>G {Math.round(snapshot.system.gpuPercent)}%</span>
                </>
              )}
            </div>
          )}

          <span className="text-xs font-medium tabular-nums opacity-90">
            {timeStr}
          </span>

          {!config.clickThrough && (
            <button
              type="button"
              onClick={() => void invoke("toggle_flyout")}
              className={`p-1 rounded-full hover:bg-white/10 active:scale-90 transition-all duration-100 cursor-pointer ${theme.muted}`}
              title="Expand Dashboard"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}
