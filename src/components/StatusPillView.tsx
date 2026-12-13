import { invoke } from "@tauri-apps/api/core";
import { BatteryCharging, SlidersHorizontal, Volume2, Wifi } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppSnapshot, BarConfig } from "../types";
import { THEME_STYLES } from "../types";
import { PrismBarCanvas } from "./PrismBarCanvas";

interface StatusPillViewProps {
  snapshot: AppSnapshot;
  config: BarConfig;
}

export function StatusPillView({ snapshot, config }: StatusPillViewProps) {
  const theme = THEME_STYLES[config.theme] ?? THEME_STYLES.obsidian;
  const isLiquidGlass = config.theme === "liquid_glass";
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);

  const timeStr = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: config.timeFormat === "12h",
  });

  const sysBat =
    snapshot.devices.find((d) => d.kind === "laptop") ?? snapshot.devices[0];

  return (
    <div className="w-full h-full flex items-center justify-end py-0.5 px-1 select-none">
      <div
        className={`relative overflow-hidden h-9 flex items-center gap-2 px-3 rounded-[14px] border shadow-2xl ${
          isLiquidGlass && !config.allowScreenshots
            ? "bg-transparent border-white/25"
            : `${theme.surface} ${theme.border}`
        } ${theme.text}`}
      >
        {isLiquidGlass && (
          <PrismBarCanvas
            windowLabel="status_pill"
            borderRadius={14}
            pauseCapture={config.allowScreenshots}
            gpuPreference={config.gpuPreference}
            acPluggedIn={snapshot.system.acPluggedIn}
          />
        )}

        <div className="relative z-10 flex items-center gap-2">
          <button
            type="button"
            title="Wi-Fi Settings"
            onClick={() =>
              void invoke("open_windows_uri", { uri: "ms-settings:network-wifi" })
            }
            className="p-1 rounded-md hover:bg-white/10 active:scale-90 transition-all cursor-pointer"
          >
            <Wifi className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title="Sound & Volume"
            onClick={() =>
              void invoke("open_windows_uri", { uri: "ms-settings:sound" })
            }
            className="p-1 rounded-md hover:bg-white/10 active:scale-90 transition-all cursor-pointer"
          >
            <Volume2 className="w-3.5 h-3.5" />
          </button>

          {sysBat && (
            <button
              type="button"
              title={`${sysBat.name}: ${sysBat.percentage}%`}
              onClick={() => void invoke("toggle_flyout")}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-white/10 active:scale-95 transition-all cursor-pointer text-xs font-semibold tabular-nums"
            >
              <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
              <span>{sysBat.percentage}%</span>
            </button>
          )}

          <span className="text-xs font-medium tabular-nums pl-1 border-l border-white/15">
            {timeStr}
          </span>

          <button
            type="button"
            title="Open Better-Bar Dashboard"
            onClick={() => void invoke("toggle_flyout")}
            className="p-1 rounded-md hover:bg-white/10 active:scale-90 transition-all cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-sky-300" />
          </button>
        </div>
      </div>
    </div>
  );
}
