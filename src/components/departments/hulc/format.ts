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

/** "Thu 4 Dec, 19:30". Empty for an unreadable date. */
export function dayAndTime(iso: string): string {
  const day = shortDay(iso);
  return day ? `${day}, ${shortTime(iso)}` : "";
}

/** An ISO time as a datetime-local value in SAST ("2026-12-04T19:30"). Empty if unreadable. */
export function toSastInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: TIME_ZONE,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = part("hour") === "24" ? "00" : part("hour");
  return `${part("year")}-${part("month")}-${part("day")}T${hour}:${part("minute")}`;
}

/** A datetime-local value read as SAST (UTC+2, no daylight saving) to ISO with offset. Null if blank or bad. */
export function fromSastInput(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const iso = `${match[1]}T${match[2]}:${match[3]}:00+02:00`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** "Lerato" from "Lerato M.". */
export function firstNameOf(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? displayName;
}
