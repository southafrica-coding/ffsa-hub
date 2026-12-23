// Prayer Burn (24/7 prayer watch) types and pure helpers.
// Schema comes from Hub Data migration 524 (not yet on this branch):
//   prayer_burns(id, title, starts_at, ends_at, slot_minutes, status)
//   prayer_burn_slots(id, burn_id, starts_at, ends_at, worship_leader_id, intercessor_id, notes)

export const PRAYER_BURN_STATUSES = ["draft", "open", "live", "completed", "cancelled"] as const;
export type PrayerBurnStatus = (typeof PRAYER_BURN_STATUSES)[number];

export interface PrayerBurnRow {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  slot_minutes: number;
  status: PrayerBurnStatus;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface PrayerBurnSlotRow {
  id: string;
  burn_id: string;
  starts_at: string;
  ends_at: string;
  worship_leader_id: string | null;
  intercessor_id: string | null;
  notes: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface PrayerBurnSlotWindow { starts_at: string; ends_at: string }

export interface PrayerBurnSummaryDto {
  totalSlots: number;
  filledWorshipSlots: number;
  filledIntercessorSlots: number;
  fullyFilledSlots: number;
  openSlots: number;
}

export interface PrayerBurnDto {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  slotMinutes: number;
  status: PrayerBurnStatus;
  createdAt: string | null;
  summary?: PrayerBurnSummaryDto;
}

export interface PrayerBurnSlotDto {
  id: string;
  burnId: string;
  startsAt: string;
  endsAt: string;
  worshipLeaderId: string | null;
  worshipLeaderName: string | null;
  intercessorId: string | null;
  intercessorName: string | null;
  notes: string | null;
}

export type BurnSlotRole = "worship_leader" | "intercessor";

export interface SlotClaimPatch {
  role?: BurnSlotRole;
  action?: "claim" | "release";
  userId?: string | null;
  worshipLeaderId?: string | null;
  intercessorId?: string | null;
  notes?: string | null;
}

export type SlotClaimResolution =
  | { ok: true; update: { worship_leader_id?: string | null; intercessor_id?: string | null; notes?: string | null } }
  | { ok: false; status: 400 | 403 | 409; error: string };

export const MIN_SLOT_MINUTES = 15;
export const MAX_SLOT_MINUTES = 360;
export const MAX_GENERATED_SLOTS = 336;
export const MAX_NOTES_LENGTH = 500;

export function isPrayerBurnStatus(value: unknown): value is PrayerBurnStatus {
  return typeof value === "string" && (PRAYER_BURN_STATUSES as readonly string[]).includes(value);
}

export function isBurnSlotRole(value: unknown): value is BurnSlotRole {
  return value === "worship_leader" || value === "intercessor";
}

/** Splits [startsAt, endsAt) into slotMinutes windows; the last window is trimmed to endsAt. */
export function generateBurnSlotWindows(
  startsAtIso: string,
  endsAtIso: string,
  slotMinutes: number
): { ok: true; windows: PrayerBurnSlotWindow[] } | { ok: false; error: string } {
  const startMs = Date.parse(startsAtIso);
  const endMs = Date.parse(endsAtIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { ok: false, error: "startsAt and endsAt must be valid ISO timestamps" };
  }
  if (endMs <= startMs) return { ok: false, error: "endsAt must be after startsAt" };
  if (!Number.isInteger(slotMinutes) || slotMinutes < MIN_SLOT_MINUTES || slotMinutes > MAX_SLOT_MINUTES || slotMinutes % 15 !== 0) {
    return { ok: false, error: `slotMinutes must be a multiple of 15 between ${MIN_SLOT_MINUTES} and ${MAX_SLOT_MINUTES}` };
  }
  const stepMs = slotMinutes * 60 * 1000;
  const count = Math.ceil((endMs - startMs) / stepMs);
  if (count > MAX_GENERATED_SLOTS) {
    return { ok: false, error: `Burn would generate ${count} slots, which exceeds the limit of ${MAX_GENERATED_SLOTS}` };
  }
  const windows: PrayerBurnSlotWindow[] = [];
  for (let cursor = startMs; cursor < endMs; cursor += stepMs) {
    windows.push({
      starts_at: new Date(cursor).toISOString(),
      ends_at: new Date(Math.min(cursor + stepMs, endMs)).toISOString(),
    });
  }
  return { ok: true, windows };
}

/**
 * Decides what a claim/release request may change on a slot.
 * Rules: a member may claim an empty seat for themselves, release their own seat,
 * Coordinators may also edit notes. Overwriting someone else's seat is 409 for members. Assigning
 * or releasing another person requires a manager.
 */
export function resolveSlotClaimTransition(
  slot: Pick<PrayerBurnSlotRow, "worship_leader_id" | "intercessor_id" | "notes">,
  actorId: string,
  isManager: boolean,
  patch: SlotClaimPatch
): SlotClaimResolution {
  const update: { worship_leader_id?: string | null; intercessor_id?: string | null; notes?: string | null } = {};

  const apply = (
    key: "worship_leader_id" | "intercessor_id",
    action: "claim" | "release",
    targetUserId: string | null
  ): SlotClaimResolution | null => {
    const current = slot[key];
    if (action === "release") {
      if (current && current !== actorId && !isManager) {
        return { ok: false, status: 403, error: "Only the person who claimed this seat or a coordinator can release it" };
      }
      update[key] = null;
      return null;
    }
    const target = targetUserId ?? actorId;
    if (target !== actorId && !isManager) {
      return { ok: false, status: 403, error: "Only prayer room coordinators can assign another person to a slot" };
    }
    if (current && current !== target && !isManager) {
      return { ok: false, status: 409, error: "This watch seat is already claimed by someone else" };
    }
    update[key] = target;
    return null;
  };

  if (patch.role !== undefined) {
    if (!isBurnSlotRole(patch.role)) return { ok: false, status: 400, error: "role must be worship_leader or intercessor" };
    const action = patch.action ?? "claim";
    if (action !== "claim" && action !== "release") return { ok: false, status: 400, error: "action must be claim or release" };
    const target = typeof patch.userId === "string" && patch.userId.trim() ? patch.userId.trim() : null;
    const err = apply(patch.role === "worship_leader" ? "worship_leader_id" : "intercessor_id", action, target);
    if (err) return err;
  } else {
    const seats = [
      { key: "worship_leader_id" as const, next: patch.worshipLeaderId },
      { key: "intercessor_id" as const, next: patch.intercessorId },
    ];
    for (const seat of seats) {
      if (seat.next === undefined) continue;
      if (seat.next !== null && typeof seat.next !== "string") {
        return { ok: false, status: 400, error: `${seat.key === "worship_leader_id" ? "worshipLeaderId" : "intercessorId"} must be a user id or null` };
      }
      const next = seat.next === null ? null : seat.next.trim() || null;
      const err = next === null ? apply(seat.key, "release", null) : apply(seat.key, "claim", next);
      if (err) return err;
    }
  }

  if (patch.notes !== undefined) {
    if (!isManager) {
      return { ok: false, status: 403, error: "Only prayer room coordinators can edit watch slot notes" };
    }
    if (patch.notes !== null && typeof patch.notes !== "string") {
      return { ok: false, status: 400, error: "notes must be a string or null" };
    }
    const trimmed = patch.notes === null ? null : patch.notes.trim();
    if (trimmed && trimmed.length > MAX_NOTES_LENGTH) {
      return { ok: false, status: 400, error: `notes must be ${MAX_NOTES_LENGTH} characters or fewer` };
    }
    update.notes = trimmed || null;
  }

  if (Object.keys(update).length === 0) return { ok: false, status: 400, error: "No slot changes provided" };
  return { ok: true, update };
}

export function summarizeBurnSlots(slots: readonly PrayerBurnSlotRow[]): PrayerBurnSummaryDto {
  let filledWorshipSlots = 0;
  let filledIntercessorSlots = 0;
  let fullyFilledSlots = 0;
  let openSlots = 0;
  for (const s of slots) {
    const w = Boolean(s.worship_leader_id);
    const i = Boolean(s.intercessor_id);
    if (w) filledWorshipSlots += 1;
    if (i) filledIntercessorSlots += 1;
    if (w && i) fullyFilledSlots += 1;
    if (!w || !i) openSlots += 1;
  }
  return { totalSlots: slots.length, filledWorshipSlots, filledIntercessorSlots, fullyFilledSlots, openSlots };
}

export function mapBurnRowToDto(row: PrayerBurnRow, summary?: PrayerBurnSummaryDto): PrayerBurnDto {
  return {
    id: row.id,
    title: row.title,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    slotMinutes: row.slot_minutes,
    status: row.status,
    createdAt: row.created_at ?? null,
    ...(summary ? { summary } : {}),
  };
}

export function mapSlotRowToDto(row: PrayerBurnSlotRow, names?: ReadonlyMap<string, string>): PrayerBurnSlotDto {
  return {
    id: row.id,
    burnId: row.burn_id,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    worshipLeaderId: row.worship_leader_id,
    worshipLeaderName: row.worship_leader_id ? (names?.get(row.worship_leader_id) ?? null) : null,
    intercessorId: row.intercessor_id,
    intercessorName: row.intercessor_id ? (names?.get(row.intercessor_id) ?? null) : null,
    notes: row.notes ?? null,
  };
}
