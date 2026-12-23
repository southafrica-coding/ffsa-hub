import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthedUser } from "@/lib/api-auth";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { isApprovedMember, isPrayerRoomStaff } from "@/lib/auth/prayer-room-access";
import {
  mapSlotRowToDto,
  resolveSlotClaimTransition,
  type BurnSlotRole,
  type PrayerBurnSlotRow,
  type SlotClaimPatch,
} from "@/lib/prayer-burn";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const BURN_COLUMNS = "id, title, starts_at, ends_at, slot_minutes, status, created_at";
export const SLOT_COLUMNS = "id, burn_id, starts_at, ends_at, worship_leader_id, intercessor_id, notes";
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BurnAuthContext {
  admin: Client;
  userId: string;
  isManager: boolean;
}

export async function requireBurnAuth(
  options?: { managersOnly?: boolean }
): Promise<{ ok: true; ctx: BurnAuthContext } | { ok: false; response: NextResponse }> {
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return { ok: false, response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  if (!(await accountIsActive(supabase, user.id))) {
    return { ok: false, response: NextResponse.json({ error: "Not authorized" }, { status: 403 }) };
  }
  const isManager = await isPrayerRoomStaff(supabase, user.id);
  if (!isManager) {
    if (options?.managersOnly || !(await isApprovedMember(supabase, user.id))) {
      return { ok: false, response: NextResponse.json({ error: "You do not have access to Prayer Burn" }, { status: 403 }) };
    }
  }
  return { ok: true, ctx: { admin: createAdminClient(), userId: user.id, isManager } };
}

/** 503 when migration 524 tables are not there yet; 500 otherwise. Never leaks DB text. */
export function dbError(error: unknown, fallback: string): NextResponse {
  const code = (error as { code?: string } | null)?.code;
  console.error(`[prayer-room/burns] ${fallback}`, error);
  if (code === "42P01" || code === "PGRST205") {
    return NextResponse.json({ error: "Prayer Burn is not set up yet" }, { status: 503 });
  }
  return NextResponse.json({ error: fallback }, { status: 500 });
}

export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
}

export async function loadUserNameMap(admin: Client, userIds: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(userIds.filter((id): id is string => Boolean(id))));
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const { data } = await admin.from("users").select("id, first_name, last_name, preferred_name").in("id", unique);
  for (const row of (data ?? []) as Array<{ id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null }>) {
    const name = `${row.preferred_name?.trim() || row.first_name?.trim() || ""} ${row.last_name?.trim() || ""}`.trim();
    if (name) map.set(row.id, name);
  }
  return map;
}

/** Returns the subset of ids that are not existing, active users. */
export async function findInvalidUserIds(admin: Client, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const { data } = await admin.from("users").select("id, is_active").in("id", ids);
  const ok = new Set(((data ?? []) as Array<{ id: string; is_active?: boolean | null }>).filter((u) => u.is_active !== false).map((u) => u.id));
  return ids.filter((id) => !ok.has(id));
}

export async function handleSlotClaimRequest(request: Request, burnId: string, slotId: string): Promise<NextResponse> {
  const auth = await requireBurnAuth();
  if (!auth.ok) return auth.response;
  if (!UUID_RE.test(burnId) || !UUID_RE.test(slotId)) return NextResponse.json({ error: "Watch slot not found" }, { status: 404 });

  const body = await readJsonObject(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const patch: SlotClaimPatch = {
    role: body.role as BurnSlotRole | undefined,
    action: body.action as "claim" | "release" | undefined,
    userId: (body.userId ?? body.user_id) as string | null | undefined,
    worshipLeaderId:
      "worshipLeaderId" in body || "worship_leader_id" in body ? ((body.worshipLeaderId ?? body.worship_leader_id) as string | null) : undefined,
    intercessorId:
      "intercessorId" in body || "intercessor_id" in body ? ((body.intercessorId ?? body.intercessor_id) as string | null) : undefined,
    notes: "notes" in body ? (body.notes as string | null) : undefined,
  };

  const { data: burn, error: burnErr } = await auth.ctx.admin.from("prayer_burns").select("id, status").eq("id", burnId).maybeSingle();
  if (burnErr) return dbError(burnErr, "Could not load prayer burn");
  if (!burn) return NextResponse.json({ error: "Prayer burn not found" }, { status: 404 });
  if (!auth.ctx.isManager && burn.status !== "open" && burn.status !== "active") {
    return NextResponse.json({ error: "Slots cannot be changed while this prayer burn is not open" }, { status: 409 });
  }

  const { data: slot, error: slotErr } = await auth.ctx.admin
    .from("prayer_burn_slots").select(SLOT_COLUMNS).eq("id", slotId).eq("burn_id", burnId).maybeSingle();
  if (slotErr) return dbError(slotErr, "Could not load watch slot");
  if (!slot) return NextResponse.json({ error: "Watch slot not found" }, { status: 404 });

  const resolved = resolveSlotClaimTransition(slot as PrayerBurnSlotRow, auth.ctx.userId, auth.ctx.isManager, patch);
  if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: resolved.status });

  const targets = [resolved.update.worship_leader_id, resolved.update.intercessor_id].filter((x): x is string => typeof x === "string");
  if (targets.some((t) => !UUID_RE.test(t))) return NextResponse.json({ error: "userId must be a valid user id" }, { status: 400 });
  if (targets.length > 0 && (await findInvalidUserIds(auth.ctx.admin, targets)).length > 0) {
    return NextResponse.json({ error: "That person is not an active Hub user" }, { status: 400 });
  }

  // Optimistic concurrency: the update only lands if the seats still hold what we
  // checked, so two people racing for one seat cannot both win.
  let q = auth.ctx.admin.from("prayer_burn_slots").update(resolved.update).eq("id", slotId).eq("burn_id", burnId);
  if ("worship_leader_id" in resolved.update) {
    q = slot.worship_leader_id === null ? q.is("worship_leader_id", null) : q.eq("worship_leader_id", slot.worship_leader_id);
  }
  if ("intercessor_id" in resolved.update) {
    q = slot.intercessor_id === null ? q.is("intercessor_id", null) : q.eq("intercessor_id", slot.intercessor_id);
  }
  const { data: updatedRows, error: updateErr } = await q.select(SLOT_COLUMNS);
  if (updateErr) return dbError(updateErr, "Could not update watch slot");
  const updated = (updatedRows ?? [])[0];
  if (!updated) return NextResponse.json({ error: "This watch slot just changed. Reload and try again." }, { status: 409 });

  const names = await loadUserNameMap(auth.ctx.admin, [updated.worship_leader_id, updated.intercessor_id]);
  return NextResponse.json({ slot: mapSlotRowToDto(updated as PrayerBurnSlotRow, names) });
}
