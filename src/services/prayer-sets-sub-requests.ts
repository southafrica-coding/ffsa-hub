// Prayer Set Scheduling — sub requests.
//
//   open ──claim──▶ claimed ──fill (manager)──▶ filled
//     └──cancel (requester or manager)──▶ cancelled      (claimed can be cancelled by a manager)
//
// Writes go through the caller's client, so 518's RLS decides: a member opens
// a request only for their own cell on a final rotation, cancels only their
// own open request, and claims someone else's open request as themselves.
// The admin client only READS (slot / date / names) to describe the request.
//
// A member may claim only when they would appear in the sub finder for that
// cell (eligible, said they can serve, free that weekday, not away, cleared
// for the position, not already on a set that day) — Jaden's "only people
// cleared for that position and free that day see it and can claim it".
// Managers are not held to it.
//
// Jaden is DM'd on Slack when a request is posted or claimed; worship leaders
// are not notified automatically.

import { dateLabel } from "@/lib/prayer-sets/dates";
import { ServiceError, throwIfDbError, type Db } from "@/lib/prayer-sets/errors";
import { loadRotationContext, subCandidates, type RotationContext } from "./prayer-sets-grid";
import { notifySubRequest, type DmResult } from "./prayer-sets-notify";

const REQUEST_COLUMNS =
  "id, rotation_id, slot_id, requested_by, reason, status, claimed_by_person_id, resolved_by, created_at, updated_at";

export type SubRequestRow = {
  id: string;
  rotation_id: string;
  slot_id: string;
  requested_by: string | null;
  reason: string | null;
  status: "open" | "claimed" | "filled" | "cancelled";
  claimed_by_person_id: string | null;
  resolved_by: string | null;
  created_at: string;
  updated_at: string;
};

type SlotInfo = {
  slot_id: string;
  rotation_id: string;
  rotation_name: string;
  rotation_status: string;
  date: string;
  colour: string;
  section: string;
  position_id: string;
  position_label: string;
  slot_index: number;
  person_id: string | null;
  person_name: string | null;
};

async function slotInfo(admin: Db, slotIds: string[]): Promise<Map<string, SlotInfo>> {
  const out = new Map<string, SlotInfo>();
  const ids = [...new Set(slotIds)];
  if (!ids.length) return out;
  const { data: slots, error } = await admin
    .from("prayer_set_slots")
    .select("id, rotation_id, date_id, section, position_id, slot_index, person_id")
    .in("id", ids);
  throwIfDbError(error, "Could not load the cells");
  const rows = (slots ?? []) as {
    id: string;
    rotation_id: string;
    date_id: string;
    section: string;
    position_id: string;
    slot_index: number;
    person_id: string | null;
  }[];
  if (!rows.length) return out;
  const personIds = [...new Set(rows.map((r) => r.person_id).filter((p): p is string => !!p))];
  const [datesRes, rotRes, posRes, peopleRes] = await Promise.all([
    admin.from("prayer_set_rotation_dates").select("id, set_date, colour").in("id", [...new Set(rows.map((r) => r.date_id))]),
    admin.from("prayer_set_rotations").select("id, name, status").in("id", [...new Set(rows.map((r) => r.rotation_id))]),
    admin.from("prayer_set_positions").select("id, label"),
    personIds.length
      ? admin.from("prayer_set_people").select("id, display_name").in("id", personIds)
      : Promise.resolve({ data: [] }),
  ]);
  const dates = new Map(((datesRes.data ?? []) as { id: string; set_date: string; colour: string }[]).map((d) => [d.id, d]));
  const rots = new Map(((rotRes.data ?? []) as { id: string; name: string; status: string }[]).map((r) => [r.id, r]));
  const labels = new Map(((posRes.data ?? []) as { id: string; label: string }[]).map((p) => [p.id, p.label]));
  const names = new Map(((peopleRes.data ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));
  for (const r of rows) {
    out.set(r.id, {
      slot_id: r.id,
      rotation_id: r.rotation_id,
      rotation_name: rots.get(r.rotation_id)?.name ?? "",
      rotation_status: rots.get(r.rotation_id)?.status ?? "",
      date: dates.get(r.date_id)?.set_date ?? "",
      colour: dates.get(r.date_id)?.colour ?? "",
      section: r.section,
      position_id: r.position_id,
      position_label: labels.get(r.position_id) ?? r.position_id,
      slot_index: r.slot_index,
      person_id: r.person_id,
      person_name: r.person_id ? (names.get(r.person_id) ?? null) : null,
    });
  }
  return out;
}

async function personForUser(admin: Db, userId: string) {
  const { data } = await admin
    .from("prayer_set_people")
    .select("id, display_name, eligible")
    .eq("user_id", userId)
    .maybeSingle();
  return data as { id: string; display_name: string; eligible: boolean } | null;
}

async function personName(admin: Db, personId: string | null): Promise<string | null> {
  if (!personId) return null;
  const { data } = await admin.from("prayer_set_people").select("display_name").eq("id", personId).maybeSingle();
  return (data as { display_name: string } | null)?.display_name ?? null;
}

async function getRequest(admin: Db, id: string): Promise<SubRequestRow> {
  const { data, error } = await admin.from("prayer_set_sub_requests").select(REQUEST_COLUMNS).eq("id", id).maybeSingle();
  throwIfDbError(error, "Could not load the sub request");
  if (!data) throw new ServiceError(404, "Sub request not found");
  return data as SubRequestRow;
}

function canSub(ctx: RotationContext, info: SlotInfo, personId: string): boolean {
  try {
    return subCandidates(ctx, info.date, info.position_id).some((c) => c.person_id === personId);
  } catch {
    return false;
  }
}

export async function listSubRequests(
  db: Db,
  admin: Db,
  opts: { userId: string; isManager: boolean; rotationId?: string | null; status?: string | null }
) {
  let q = db.from("prayer_set_sub_requests").select(REQUEST_COLUMNS);
  if (opts.rotationId) q = q.eq("rotation_id", opts.rotationId);
  if (opts.status) q = q.eq("status", opts.status);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(500);
  throwIfDbError(error, "Could not load sub requests");
  const rows = (data ?? []) as SubRequestRow[];
  const info = await slotInfo(admin, rows.map((r) => r.slot_id));
  const claimantIds = [...new Set(rows.map((r) => r.claimed_by_person_id).filter((p): p is string => !!p))];
  const claimants = new Map<string, string>();
  if (claimantIds.length) {
    const { data: ps } = await admin.from("prayer_set_people").select("id, display_name").in("id", claimantIds);
    for (const p of (ps ?? []) as { id: string; display_name: string }[]) claimants.set(p.id, p.display_name);
  }

  // Members: can I claim this one?
  const me = opts.isManager ? null : await personForUser(admin, opts.userId);
  const ctxByRotation = new Map<string, RotationContext>();
  if (me?.eligible) {
    for (const rid of new Set(rows.filter((r) => r.status === "open").map((r) => r.rotation_id))) {
      ctxByRotation.set(rid, await loadRotationContext(admin, rid));
    }
  }

  return rows.map((r) => {
    const s = info.get(r.slot_id) ?? null;
    const ctx = ctxByRotation.get(r.rotation_id);
    return {
      ...r,
      slot: s,
      claimed_by_name: r.claimed_by_person_id ? (claimants.get(r.claimed_by_person_id) ?? null) : null,
      mine: r.requested_by === opts.userId,
      can_claim:
        r.status === "open" &&
        r.requested_by !== opts.userId &&
        (opts.isManager || (!!me?.eligible && !!ctx && !!s && canSub(ctx, s, me.id))),
    };
  });
}

export async function createSubRequest(
  db: Db,
  admin: Db,
  opts: { userId: string; isManager: boolean; slotId: string; reason: string | null }
): Promise<{ request: SubRequestRow; notified: DmResult }> {
  const info = (await slotInfo(admin, [opts.slotId])).get(opts.slotId);
  if (!info) throw new ServiceError(404, "Cell not found");
  if (info.rotation_status !== "final") throw new ServiceError(409, "Sub requests are for final rotations");
  if (!info.person_id) throw new ServiceError(409, "Nobody is on that cell");
  if (!opts.isManager) {
    const me = await personForUser(admin, opts.userId);
    if (!me || me.id !== info.person_id) throw new ServiceError(403, "You can only ask for a sub for your own set");
  }
  const { data, error } = await db
    .from("prayer_set_sub_requests")
    .insert({
      rotation_id: info.rotation_id,
      slot_id: info.slot_id,
      requested_by: opts.userId,
      reason: opts.reason,
      status: "open",
    })
    .select(REQUEST_COLUMNS)
    .single();
  if (error?.code === "23505") throw new ServiceError(409, "There is already an open sub request for that set");
  throwIfDbError(error, "Could not post the sub request");
  const notified = await notifySubRequest(admin, {
    kind: "posted",
    rotationName: info.rotation_name,
    dateLabel: dateLabel(info.date),
    colour: info.colour,
    positionLabel: info.position_label,
    requesterName: info.person_name,
    reason: opts.reason,
  });
  return { request: data as SubRequestRow, notified };
}

export async function claimSubRequest(
  db: Db,
  admin: Db,
  opts: { userId: string; isManager: boolean; requestId: string; personId?: string | null }
): Promise<{ request: SubRequestRow; notified: DmResult }> {
  const req = await getRequest(admin, opts.requestId);
  if (req.status !== "open") throw new ServiceError(409, `This request is already ${req.status}`);
  const info = (await slotInfo(admin, [req.slot_id])).get(req.slot_id);
  if (!info) throw new ServiceError(404, "Cell not found");

  let claimantId: string;
  if (opts.isManager && opts.personId) {
    claimantId = opts.personId;
  } else {
    if (req.requested_by === opts.userId) throw new ServiceError(400, "You can't claim your own sub request");
    const me = await personForUser(admin, opts.userId);
    if (!me || !me.eligible) throw new ServiceError(403, "You are not on the prayer set eligible list");
    claimantId = me.id;
    if (!opts.isManager) {
      const ctx = await loadRotationContext(admin, req.rotation_id);
      if (!canSub(ctx, info, me.id)) {
        throw new ServiceError(403, `Only people cleared for ${info.position_label} and free that day can claim this`);
      }
    }
  }

  const { data, error } = await db
    .from("prayer_set_sub_requests")
    .update({ status: "claimed", claimed_by_person_id: claimantId })
    .eq("id", req.id)
    .eq("status", "open")
    .select(REQUEST_COLUMNS)
    .maybeSingle();
  throwIfDbError(error, "Could not claim the sub request");
  if (!data) throw new ServiceError(409, "Someone else got there first");

  const notified = await notifySubRequest(admin, {
    kind: "claimed",
    rotationName: info.rotation_name,
    dateLabel: dateLabel(info.date),
    colour: info.colour,
    positionLabel: info.position_label,
    requesterName: info.person_name,
    claimantName: await personName(admin, claimantId),
  });
  return { request: data as SubRequestRow, notified };
}

export async function resolveSubRequest(
  db: Db,
  admin: Db,
  opts: { userId: string; isManager: boolean; requestId: string; action: "fill" | "cancel"; personId?: string | null }
): Promise<{ request: SubRequestRow; slot_updated: boolean }> {
  const req = await getRequest(admin, opts.requestId);
  if (req.status === "filled" || req.status === "cancelled") throw new ServiceError(409, `This request is already ${req.status}`);

  if (opts.action === "cancel") {
    if (!opts.isManager) {
      if (req.requested_by !== opts.userId) throw new ServiceError(403, "Only the person who asked (or a manager) can cancel");
      if (req.status !== "open") throw new ServiceError(409, "A claimed request can only be cancelled by a manager");
    }
    const { data, error } = await db
      .from("prayer_set_sub_requests")
      .update(opts.isManager ? { status: "cancelled", resolved_by: opts.userId } : { status: "cancelled" })
      .eq("id", req.id)
      .eq("status", req.status)
      .select(REQUEST_COLUMNS)
      .maybeSingle();
    throwIfDbError(error, "Could not cancel the sub request");
    if (!data) throw new ServiceError(409, "The request changed — reload and try again");
    return { request: data as SubRequestRow, slot_updated: false };
  }

  // fill — managers only: put the sub on the cell, then close the request.
  if (!opts.isManager) throw new ServiceError(403, "Only a prayer set manager can mark a sub request filled");
  const personId = opts.personId ?? req.claimed_by_person_id;
  if (!personId) throw new ServiceError(400, "Say who is covering (person_id), or wait for a claim");
  const { data: slot, error: slotErr } = await db
    .from("prayer_set_slots")
    .update({ person_id: personId, is_open: false, updated_by: opts.userId })
    .eq("id", req.slot_id)
    .eq("rotation_id", req.rotation_id)
    .select("id")
    .maybeSingle();
  throwIfDbError(slotErr, "Could not update the cell");
  if (!slot) throw new ServiceError(404, "Cell not found");
  const { data, error } = await db
    .from("prayer_set_sub_requests")
    .update({ status: "filled", claimed_by_person_id: personId, resolved_by: opts.userId })
    .eq("id", req.id)
    .select(REQUEST_COLUMNS)
    .single();
  throwIfDbError(error, "Could not close the sub request");
  return { request: data as SubRequestRow, slot_updated: true };
}
