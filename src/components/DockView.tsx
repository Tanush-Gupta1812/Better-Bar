import { invoke } from "@tauri-apps/api/core";
import { AppWindow, BatteryCharging, LayoutGrid } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AppSnapshot, BarConfig, DockAppItem } from "../types";
import { THEME_STYLES } from "../types";
import { PrismBarCanvas } from "./PrismBarCanvas";

interface DockViewProps {
  snapshot: AppSnapshot;
  config: BarConfig;
}

export function DockView({ snapshot, config }: DockViewProps) {
  const theme = THEME_STYLES[config.theme] ?? THEME_STYLES.obsidian;
  const isLiquidGlass = config.theme === "liquid_glass";
  const [apps, setApps] = useState<DockAppItem[]>([]);
  const [mouseX, setMouseX] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    const load = () => {
      invoke<DockAppItem[]>("get_dock_apps")
        .then(setApps)
        .catch(() => {});
    };
    load();
    const id = window.setInterval(load, 2500);
    return () => window.clearInterval(id);
  }, []);

  const getScale = (id: string): number => {
    if (mouseX == null) return 1;
    const el = itemRefs.current[id];
    if (!el) return 1;
    const rect = el.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const dist = Math.abs(mouseX - center);
    const radius = 84;
    if (dist >= radius) return 1;
    const norm = Math.cos((dist / radius) * (Math.PI / 2));
    return 1 + 0.34 * norm * norm;
  };

  const primaryDevice = snapshot.devices[0];

  return (
    <div className="w-full h-full flex items-center justify-center py-0.5 px-3 select-none">
      <div
        ref={containerRef}
        onMouseMove={(e) => setMouseX(e.clientX)}
        onMouseLeave={() => setMouseX(null)}
        className={`relative flex items-center gap-2 px-3 py-0.5 rounded-[14px] border shadow-2xl transition-colors duration-200 ${
          isLiquidGlass && !config.allowScreenshots
            ? "bg-transparent border-white/25 overflow-hidden"
            : `${theme.surface} ${theme.border}`
        }`}
      >
        {isLiquidGlass && (
          <PrismBarCanvas
            windowLabel="dock"
            borderRadius={14}
            pauseCapture={config.allowScreenshots}
            gpuPreference={config.gpuPreference}
            acPluggedIn={snapshot.system.acPluggedIn}
          />
        )}

        {/* Running & Pinned Apps */}
        <div className="relative z-10 flex items-center gap-2">
          {apps.map((app) => {
            const scale = getScale(app.id);

            return (
              <div
                key={app.id}
                className="relative flex flex-col items-center"
              >
                <button
                  ref={(el) => {
                    itemRefs.current[app.id] = el;
                  }}
                  type="button"
                  title={app.name}
                  onClick={() =>
                    void invoke("activate_dock_app", {
                      hwnd: app.hwnd,
                      targetPath: app.lnkPath ?? app.exePath,
                    })
                  }
                  style={{
                    transform: `scale(${scale.toFixed(3)})`,
                  }}
                  className={`w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer active:scale-95 origin-center ${
                    mouseX == null
                      ? "transition-transform duration-150 ease-out"
                      : ""
                  }`}
                >
                  {app.iconDataUrl ? (
                    <img
                      src={app.iconDataUrl}
                      alt={app.name}
                      className="w-6 h-6 object-contain pointer-events-none"
                      draggable={false}
                    />
                  ) : (
                    <AppWindow className="w-5 h-5 text-slate-200 pointer-events-none" />
                  )}
                </button>

                <div
                  className={`mt-0.5 w-1 h-1 rounded-full transition-opacity ${
                    app.isRunning ? "bg-white/90 opacity-100" : "opacity-0"
                  }`}
                />
              </div>
            );
          })}
        </div>

        {/* Divider */}
        <div className="relative z-10 h-6 w-[1px] bg-white/15 mx-0.5 self-center" />

        {/* Better-Bar Dashboard / Battery Launcher */}
        <div className="relative z-10 flex flex-col items-center">
          <button
            type="button"
            title="Better-Bar Dashboard"
            onClick={() => void invoke("toggle_flyout")}
            className="w-8 h-8 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/30 flex flex-col items-center justify-center cursor-pointer active:scale-95 transition-all duration-100 text-sky-200"
          >
            {primaryDevice ? (
              <>
                <BatteryCharging className="w-4 h-4 text-sky-300" />
                <span className="text-[10px] font-bold tabular-nums leading-none mt-0.5">
                  {primaryDevice.percentage}%
                </span>
              </>
            ) : (
              <LayoutGrid className="w-5 h-5" />
            )}
          </button>
          <div className="mt-1 w-1 h-1 rounded-full bg-sky-400" />
        </div>
      </div>
    </div>
  );
}
