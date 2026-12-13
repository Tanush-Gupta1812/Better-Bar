import {
  Battery,
  Bluetooth,
  Gamepad2,
  Headphones,
  Keyboard,
  Laptop,
  Mouse,
  Speaker,
} from "lucide-react";
import type { DeviceKind } from "../types";

export function DeviceIcon({
  kind,
  className = "w-3.5 h-3.5",
}: {
  kind: DeviceKind;
  className?: string;
}) {
  switch (kind) {
    case "mouse":
      return <Mouse className={className} />;
    case "keyboard":
      return <Keyboard className={className} />;
    case "headset":
    case "earbuds":
      return <Headphones className={className} />;
    case "speaker":
      return <Speaker className={className} />;
    case "controller":
      return <Gamepad2 className={className} />;
    case "laptop":
      return <Laptop className={className} />;
    default:
      return <Bluetooth className={className} />;
  }
}

export function getBatteryColor(
  pct: number,
  isCharging: boolean,
  lowThreshold: number
): string {
  if (isCharging) return "text-emerald-400";
  if (pct <= lowThreshold) return "text-rose-400";
  if (pct <= 45) return "text-amber-300";
  return "text-sky-300";
}

export function getBatteryBarBg(
  pct: number,
  isCharging: boolean,
  lowThreshold: number
): string {
  if (isCharging) return "bg-emerald-400";
  if (pct <= lowThreshold) return "bg-rose-500";
  if (pct <= 45) return "bg-amber-400";
  return "bg-sky-400";
}

export function formatBrandAccent(brand: string): string {
  switch (brand.toLowerCase()) {
    case "logitech":
      return "text-sky-400 bg-sky-500/15 border-sky-400/25";
    case "razer":
      return "text-emerald-400 bg-emerald-500/15 border-emerald-400/25";
    case "sony":
      return "text-indigo-300 bg-indigo-500/15 border-indigo-400/25";
    case "xbox":
      return "text-green-400 bg-green-500/15 border-green-400/25";
    case "apple":
      return "text-zinc-200 bg-white/10 border-white/20";
    case "steelseries":
      return "text-orange-300 bg-orange-500/15 border-orange-400/25";
    default:
      return "text-slate-300 bg-slate-500/15 border-slate-400/20";
  }
}

export function BatteryLevelIcon({
  pct,
  className = "w-3.5 h-3.5",
}: {
  pct: number;
  className?: string;
}) {
  return <Battery className={className} aria-label={`${pct}%`} />;
}
