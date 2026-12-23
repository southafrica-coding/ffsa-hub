/**
 * Additive Wave 4 UI types matching PR #895 (origin/hub-backend/hulc-comms-v2).
 * Kept separate from Data-owned @/lib/hulc/contract so UI has zero overlap with Data files.
 */
import type { HulcInbox, HulcInboxPerson, HulcMyPerson } from "@/lib/hulc/contract";

export const HULC_DEFAULT_OVERDUE_HOURS = 48;

export interface HulcWhatsAppTemplate {
  /** Pre-filled South African warm first-message text (plain, not URL-encoded). */
  message: string;
  /** https://wa.me/<digits>?text=<encoded>. Null when caller has no phone access or person is minor/no-contact. */
  url: string | null;
  /** Normalised E.164 (+27...) number, or null when hidden/unusable. */
  phoneE164: string | null;
  templateVersion: string;
}

export interface HulcFollowUpExtras {
  hoursWaiting?: number;
  isOverdue48h?: boolean;
  whatsappTemplate?: HulcWhatsAppTemplate;
}

export type HulcInboxPersonWave4 = HulcInboxPerson & HulcFollowUpExtras;

export interface HulcInboxWave4 extends Omit<HulcInbox, "people"> {
  people: HulcInboxPersonWave4[];
  overdueAfterHours?: number;
}

export type HulcMyPersonWave4 = HulcMyPerson & HulcFollowUpExtras;

/** True when PR #895 marks the person overdue (>48h waiting) or waitingHours exceeds threshold. */
export function isInboxOverdue48h(person: HulcInboxPersonWave4, thresholdHours = HULC_DEFAULT_OVERDUE_HOURS): boolean {
  if (typeof person.isOverdue48h === "boolean") return person.isOverdue48h;
  const waited = typeof person.hoursWaiting === "number" ? person.hoursWaiting : person.waitingHours;
  return waited > thresholdHours;
}

/** True when PR #895 marks an assigned uncontacted person overdue (>48h). */
export function isMyPersonOverdue48h(person: HulcMyPersonWave4): boolean {
  return person.isOverdue48h === true;
}

/**
 * S7 defence in depth: only accept WhatsApp links the backend builds
 * (https://wa.me/<digits>?text=...). Anything else renders no link.
 */
export function safeWhatsAppHref(url: string | null | undefined): string | null {
  if (typeof url !== "string") return null;
  return /^https:\/\/wa\.me\/[0-9]+(\?|$)/.test(url) ? url : null;
}

/**
 * Converts a stored phone number into a safe clickable tel: href.
 * Preserves leading "+" and digits only; returns null when too short.
 */
export function telHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/[^0-9]/g, "");
  if (digits.length < 7) return null;
  return `tel:${hasPlus ? "+" : ""}${digits}`;
}
