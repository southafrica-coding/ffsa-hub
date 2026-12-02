/** Small display helpers for contract data. SAST, en-ZA, never the device's zone. */
import type { HulcNightSummary } from "@/lib/hulc/contract";

const TIME_ZONE = "Africa/Johannesburg";

/** "Thu 4 Dec". Empty for an unreadable date. */
export function shortDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  // Built from parts: en-ZA pads the day ("04") and its order varies by runtime.
  const parts = new Intl.DateTimeFormat("en-ZA", { weekday: "short", day: "numeric", month: "short", timeZone: TIME_ZONE }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${Number(part("day"))} ${part("month")}`;
}

/** "19:30". */
export function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-ZA", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TIME_ZONE }).format(date);
}

/** "Jesus Night · Thu 4 Dec", or the night's own title when it has one. */
export function nightLabel(night: Pick<HulcNightSummary, "title" | "nightTypeName" | "startsAt">): string {
  const name = night.title?.trim() || night.nightTypeName;
  const day = shortDay(night.startsAt);
  return day ? `${name} · ${day}` : name;
}

/** "Lerato" from "Lerato M.". */
export function firstNameOf(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? displayName;
}
