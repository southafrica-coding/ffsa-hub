// Operations — data access (migrations 438/439). Pure queries: callers
// pick the client (user client for pages and routes, admin client for the
// Slack intake, morning messages and reminders).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

// ────────────────────────────────────────────────────────────
// Items
// ────────────────────────────────────────────────────────────

export const ITEM_SELECT =
  "id, area, title, details, location, status, owner_user_id, due_on, source, requested_by_name, requested_by_slack_id, requested_by_user_id, slack_channel, slack_ts, created_by, created_at, updated_at, last_activity_at, closed_at, urgency, urgency_reason, urgency_source, photo_count, out_of_hours, requester_dm_channel, requester_dm_ts, room_id, owner:users!ops_items_owner_user_id_fkey(display_name, slack_user_id)";

export function listOpenItems(supabase: Client, options?: { area?: string; ownerUserId?: string }) {
  let query = supabase.from("ops_items").select(ITEM_SELECT).is("closed_at", null).order("created_at", { ascending: false });
  if (options?.area) query = query.eq("area", options.area);
  if (options?.ownerUserId) query = query.eq("owner_user_id", options.ownerUserId);
  return query;
}

export function listClosedSince(supabase: Client, sinceIso: string, options?: { area?: string }) {
  let query = supabase
    .from("ops_items")
    .select(ITEM_SELECT)
    .gte("closed_at", sinceIso)
    .order("closed_at", { ascending: false });
  if (options?.area) query = query.eq("area", options.area);
  return query;
}

/** Open items with a due date in [from, to] (SAST dates), owner set. */
export function listDueBetween(supabase: Client, from: string, to: string) {
  return supabase
    .from("ops_items")
    .select(ITEM_SELECT)
    .is("closed_at", null)
    .not("owner_user_id", "is", null)
    .gte("due_on", from)
    .lte("due_on", to);
}

/** Maintenance requests for a month's report: came in before `end`, still open at `start` or later. */
export function listMaintenanceForReport(supabase: Client, start: string, end: string) {
  return supabase
    .from("ops_items")
    .select(ITEM_SELECT)
    .eq("area", "maintenance")
    .lt("created_at", end)
    .or(`closed_at.is.null,closed_at.gte.${start}`)
    .order("created_at", { ascending: true })
    .limit(2000);
}

/** Maintenance requests that came in since `sinceIso`, any status (the duplicate check). */
export function listMaintenanceSince(supabase: Client, sinceIso: string) {
  return supabase
    .from("ops_items")
    .select(ITEM_SELECT)
    .eq("area", "maintenance")
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(500);
}

// ── Who has used the request flow (migration 463, service role only) ──

export function getMaintenancePerson(admin: Client, slackUserId: string) {
  return admin
    .from("ops_maintenance_people")
    .select("slack_user_id, last_used_at, rules_agreed_at")
    .eq("slack_user_id", slackUserId)
    .maybeSingle();
}

export function touchMaintenancePerson(admin: Client, slackUserId: string, opts: { agreed?: boolean } = {}) {
  const now = new Date().toISOString();
  return admin.from("ops_maintenance_people").upsert(
    {
      slack_user_id: slackUserId,
      last_used_at: now,
      updated_at: now,
      ...(opts.agreed ? { rules_agreed_at: now } : {}),
    },
    { onConflict: "slack_user_id" }
  );
}

export function getItem(supabase: Client, id: string) {
  return supabase.from("ops_items").select(ITEM_SELECT).eq("id", id).maybeSingle();
}

export function createItem(
  supabase: Client,
  row: {
    area: string;
    title: string;
    details?: string | null;
    location?: string | null;
    owner_user_id?: string | null;
    due_on?: string | null;
    source: "slack" | "hub" | "meeting";
    requested_by_name?: string | null;
    requested_by_slack_id?: string | null;
    requested_by_user_id?: string | null;
    slack_channel?: string | null;
    slack_ts?: string | null;
    created_by?: string | null;
    created_at?: string;
    urgency?: string | null;
    urgency_reason?: string | null;
    urgency_source?: string | null;
    photo_count?: number;
    out_of_hours?: boolean;
    room_id?: string | null;
  }
) {
  return supabase.from("ops_items").insert(row).select("id").single();
}

/** Insert a Slack request; a post already imported is skipped (null data). */
export function createItemFromSlack(supabase: Client, row: Parameters<typeof createItem>[1]) {
  return supabase
    .from("ops_items")
    .upsert(row, { onConflict: "slack_channel,slack_ts", ignoreDuplicates: true })
    .select("id");
}

export function updateItem(
  supabase: Client,
  id: string,
  patch: Partial<{
    status: string;
    owner_user_id: string | null;
    due_on: string | null;
    title: string;
    details: string | null;
    location: string | null;
    area: string;
    slack_channel: string | null;
    slack_ts: string | null;
    photo_count: number;
    requester_dm_channel: string | null;
    requester_dm_ts: string | null;
    urgency: string;
    urgency_reason: string | null;
    urgency_source: string;
  }>
) {
  return supabase.from("ops_items").update(patch).eq("id", id).select("id").single();
}

// ────────────────────────────────────────────────────────────
// Updates (the log)
// ────────────────────────────────────────────────────────────

export type UpdateRow = {
  item_id: string;
  author_user_id: string | null;
  author_name?: string | null;
  kind: "created" | "status" | "note" | "assign" | "due" | "urgency";
  status_to?: string | null;
  owner_to?: string | null;
  due_to?: string | null;
  note?: string | null;
  via: "hub" | "slack" | "meeting";
};

export function addUpdates(supabase: Client, rows: UpdateRow[]) {
  return supabase.from("ops_item_updates").insert(rows);
}

export function getItemUpdates(supabase: Client, itemId: string) {
  return supabase
    .from("ops_item_updates")
    .select(
      "id, kind, status_to, due_to, note, via, author_name, created_at, author:users!ops_item_updates_author_user_id_fkey(display_name), owner:users!ops_item_updates_owner_to_fkey(display_name)"
    )
    .eq("item_id", itemId)
    .order("created_at", { ascending: true });
}

// ────────────────────────────────────────────────────────────
// Settings
// ────────────────────────────────────────────────────────────

export type OpsSettings = {
  maintenance_intake_channel: string | null;
  ops_channel: string | null;
  area_channels: Record<string, string>;
  last_intake_ts: string | null;
  // Maintenance requests (migration 442)
  maintenance_button_channel: string | null;
  maintenance_button_ts: string | null;
  maintenance_followup_channel: string | null;
  maintenance_status_user_ids: string[];
  maintenance_rules: string | null;
  maintenance_hours_notice: string;
  /** Crew hours by weekday, SAST: {"1": {"open": "08:00", "close": "16:00"}, …} */
  maintenance_hours: Record<string, { open: string; close: string }>;
  // Request flow v2 (migration 463)
  maintenance_locations: { group: string; name: string }[];
  maintenance_rules_days: number;
  maintenance_rules_changed_at: string;
  maintenance_rules_post: boolean;
};

const SETTINGS_SELECT =
  "maintenance_intake_channel, ops_channel, area_channels, last_intake_ts, maintenance_button_channel, maintenance_button_ts, maintenance_followup_channel, maintenance_status_user_ids, maintenance_rules, maintenance_hours_notice, maintenance_hours, maintenance_locations, maintenance_rules_days, maintenance_rules_changed_at, maintenance_rules_post";

export function getSettings(supabase: Client) {
  return supabase
    .from("ops_settings")
    .select(SETTINGS_SELECT)
    .eq("id", true)
    .maybeSingle();
}

export function updateSettings(supabase: Client, patch: Partial<OpsSettings>) {
  return supabase
    .from("ops_settings")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id")
    .single();
}

// ────────────────────────────────────────────────────────────
// People who can be given a task
// ────────────────────────────────────────────────────────────

/**
 * Who a task can be given to: the Operations department's active members
 * and leaders, plus operations.team helpers (direct or via a role bundle).
 * Admins are not added just for being admins. Active accounts only.
 * Read with the admin client.
 */
export async function listOpsTeam(admin: Client): Promise<{ id: string; name: string; slackUserId: string | null }[]> {
  const { data: perm } = await admin.from("permissions").select("id").eq("key", "operations.team").maybeSingle();
  const ids = new Set<string>();
  if (perm?.id) {
    const [{ data: direct }, { data: bundles }] = await Promise.all([
      admin.from("user_permissions").select("user_id").eq("permission_id", perm.id),
      admin.from("role_permissions").select("role_id").eq("permission_id", perm.id),
    ]);
    for (const r of (direct ?? []) as { user_id: string }[]) ids.add(r.user_id);
    const roleIds = ((bundles ?? []) as { role_id: string }[]).map((r) => r.role_id);
    if (roleIds.length) {
      const { data: holders } = await admin.from("user_roles").select("user_id").in("role_id", roleIds);
      for (const r of (holders ?? []) as { user_id: string }[]) ids.add(r.user_id);
    }
  }
  // The Operations department's roster (staff ministry slug 'operations').
  const { data: members } = await admin
    .from("staff_ministry_members")
    .select("user_id, staff_ministries!inner(slug, is_active)")
    .eq("status", "active")
    .eq("staff_ministries.slug", "operations")
    .eq("staff_ministries.is_active", true);
  for (const r of (members ?? []) as { user_id: string }[]) ids.add(r.user_id);
  if (ids.size === 0) return [];
  const { data: users } = await admin
    .from("users")
    .select("id, display_name, slack_user_id, is_active, person:people(first_name, last_name)")
    .in("id", [...ids])
    .eq("is_active", true);
  return ((users ?? []) as {
    id: string;
    display_name: string | null;
    slack_user_id: string | null;
    person: { first_name?: string; last_name?: string } | null;
  }[])
    .map((u) => ({
      id: u.id,
      name: u.display_name || [u.person?.first_name, u.person?.last_name].filter(Boolean).join(" ") || "Unnamed",
      slackUserId: u.slack_user_id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getUserBrief(admin: Client, userId: string) {
  return admin
    .from("users")
    .select("id, display_name, slack_user_id, person:people(first_name, last_name)")
    .eq("id", userId)
    .maybeSingle();
}

// ────────────────────────────────────────────────────────────
// Sent-message logs (admin client)
// ────────────────────────────────────────────────────────────

export type DigestKind = "morning" | "weekly" | "recap" | "followup" | "rules_post";

export function lastDigest(admin: Client, kind: DigestKind, area?: string) {
  let query = admin.from("ops_digest_log").select("sent_at").eq("kind", kind).order("sent_at", { ascending: false }).limit(1);
  query = area ? query.eq("area", area) : query.is("area", null);
  return query.maybeSingle();
}

export function logDigest(
  admin: Client,
  row: { kind: DigestKind; area?: string | null; channel?: string | null; slack_ts?: string | null }
) {
  return admin.from("ops_digest_log").insert(row);
}

/** Claim a reminder; false if it was already sent. */
export async function claimReminder(
  admin: Client,
  row: { item_id: string; kind: string; due_on: string | null; user_id: string }
): Promise<boolean> {
  const { error } = await admin.from("ops_reminder_log").insert(row);
  return !error;
}

// ────────────────────────────────────────────────────────────
// The base map: buildings, rooms and what's in them (migration 464)
// ────────────────────────────────────────────────────────────

const BUILDING_SELECT = "id, code, name, colour, colour_hex, kitchen, sort_order";
const ROOM_SELECT = "id, building_id, code, kind, use, who_for, beds, kitchen, details, aliases, sort_order, in_charge_user_id";

export function listBuildings(supabase: Client) {
  return supabase.from("ops_buildings").select(BUILDING_SELECT).eq("is_active", true).order("sort_order").order("code");
}

export function listRooms(supabase: Client) {
  return supabase.from("ops_rooms").select(ROOM_SELECT).eq("is_active", true).order("sort_order").order("code").limit(1000);
}

export function getRoom(supabase: Client, id: string) {
  return supabase.from("ops_rooms").select(ROOM_SELECT).eq("id", id).maybeSingle();
}

export function getBuilding(supabase: Client, id: string) {
  return supabase.from("ops_buildings").select(BUILDING_SELECT).eq("id", id).maybeSingle();
}

/** Open items the map counts: anything given a room, plus all open Maintenance and Buildings & spaces. */
export function listOpenBaseItems(supabase: Client) {
  return supabase
    .from("ops_items")
    .select(ITEM_SELECT)
    .is("closed_at", null)
    .or("room_id.not.is.null,area.in.(maintenance,buildings)")
    .order("created_at", { ascending: false })
    .limit(2000);
}

/** Everything ever logged for one room, newest first. */
export function listRoomItems(supabase: Client, roomId: string) {
  return supabase.from("ops_items").select(ITEM_SELECT).eq("room_id", roomId).order("created_at", { ascending: false }).limit(1000);
}

/** For the buildings report: came in before `end`, and still open at `start` or later. */
export function listBaseItemsForReport(supabase: Client, start: string, end: string) {
  return supabase
    .from("ops_items")
    .select(ITEM_SELECT)
    .or("room_id.not.is.null,area.in.(maintenance,buildings)")
    .lt("created_at", end)
    .or(`closed_at.is.null,closed_at.gte.${start}`)
    .order("created_at", { ascending: true })
    .limit(5000);
}

/** Items with no room yet that might be matched from what was typed. */
export function listUnlinkedBaseItems(supabase: Client) {
  return supabase
    .from("ops_items")
    .select("id, location")
    .is("room_id", null)
    .not("location", "is", null)
    .in("area", ["maintenance", "buildings"])
    .limit(5000);
}

export function setItemRoom(supabase: Client, itemId: string, roomId: string | null) {
  return supabase.from("ops_items").update({ room_id: roomId }).eq("id", itemId).select("id").single();
}

// ────────────────────────────────────────────────────────────
// Who lives in a room, and room messages (migration 465)
// Personal information: the operations team and Hospitality only (RLS).
// ────────────────────────────────────────────────────────────

const PERSON_SELECT = "id, room_id, role, user_id, name, visiting_team_id, from_on, to_on, source";

export function listRoomPeople(supabase: Client, roomId: string) {
  return supabase.from("ops_room_people").select(PERSON_SELECT).eq("room_id", roomId).order("role").order("name");
}

/** Everyone on base (residents and kitchen parents): for kitchen messages and the upload. */
export function listAllRoomPeople(supabase: Client) {
  return supabase.from("ops_room_people").select(PERSON_SELECT).limit(5000);
}

export function addRoomPeople(
  supabase: Client,
  rows: { room_id: string; role: string; user_id: string | null; name: string; visiting_team_id?: string | null; from_on?: string | null; to_on?: string | null; source: string; created_by: string }[]
) {
  return supabase.from("ops_room_people").insert(rows).select("id");
}

export function updateRoomPerson(
  supabase: Client,
  id: string,
  patch: Partial<{ room_id: string; user_id: string | null; name: string; from_on: string | null; to_on: string | null; source: string; visiting_team_id: string | null }>
) {
  return supabase.from("ops_room_people").update(patch).eq("id", id).select("id").single();
}

export function deleteRoomPeople(supabase: Client, ids: string[]) {
  return supabase.from("ops_room_people").delete().in("id", ids);
}

export function setRoomInCharge(supabase: Client, roomId: string, userId: string | null) {
  return supabase.from("ops_rooms").update({ in_charge_user_id: userId }).eq("id", roomId).select("id").single();
}

export function listRoomMessages(supabase: Client, roomId: string) {
  return supabase
    .from("ops_room_messages")
    .select("id, body, sent_by_name, sent_at, recipients:ops_room_message_recipients(name, why, delivered)")
    .eq("room_id", roomId)
    .order("sent_at", { ascending: false })
    .limit(50);
}

export function createRoomMessage(supabase: Client, row: { room_id: string; sent_by: string; sent_by_name: string | null; body: string }) {
  return supabase.from("ops_room_messages").insert(row).select("id").single();
}

export function addRoomMessageRecipients(
  supabase: Client,
  rows: { message_id: string; user_id: string | null; name: string; why: string; delivered: boolean }[]
) {
  return supabase.from("ops_room_message_recipients").insert(rows);
}

/** The Hospitality person over all the base buildings (465). */
export function getHospitalityLead(supabase: Client) {
  return supabase.from("ops_settings").select("hospitality_lead_user_id").eq("id", true).maybeSingle();
}

/** Admins only (RLS on ops_settings): returns no row for anyone else. */
export function setHospitalityLead(supabase: Client, userId: string | null) {
  return supabase
    .from("ops_settings")
    .update({ hospitality_lead_user_id: userId, updated_at: new Date().toISOString() })
    .eq("id", true)
    .select("id");
}

/** Every active Hub account with name parts and Slack link (admin client, after an access check). */
export function listActiveUsers(admin: Client) {
  return admin.from("users").select("id, display_name, slack_user_id, person:people(first_name, last_name)").eq("is_active", true).limit(5000);
}

/** Slack ids and names for some users (admin client, after an access check). */
export function listUsersSlack(admin: Client, ids: string[]) {
  return admin.from("users").select("id, slack_user_id, display_name, is_active, person:people(first_name, last_name)").in("id", ids);
}

export function listTeamHosts(admin: Client, teamIds: string[]) {
  return admin.from("visiting_teams").select("id, host_user_id").in("id", teamIds);
}

// ────────────────────────────────────────────────────────────
// Room notes and photos (migration 466). Files are handled in
// src/lib/operations/photos.ts; these are the rows only.
// ────────────────────────────────────────────────────────────

export function listRoomNotes(supabase: Client, roomId: string) {
  return supabase
    .from("ops_room_notes")
    .select("id, body, author_name, created_at")
    .eq("room_id", roomId)
    .order("created_at", { ascending: false })
    .limit(200);
}

export function addRoomNote(supabase: Client, row: { room_id: string; body: string; author_user_id: string; author_name: string | null }) {
  return supabase.from("ops_room_notes").insert(row).select("id").single();
}

const PHOTO_SELECT = "id, room_id, item_id, path, content_type, caption, source, taken_by_user_id, taken_by_name, created_at";

/** A room's photos: uploaded on it, or sent with a request that is in it now. */
export function listRoomPhotos(supabase: Client, roomId: string, itemIds: string[]) {
  const ids = itemIds.filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  const filter = ids.length ? `room_id.eq.${roomId},item_id.in.(${ids.join(",")})` : `room_id.eq.${roomId}`;
  return supabase.from("ops_photos").select(PHOTO_SELECT).or(filter).order("created_at", { ascending: false }).limit(200);
}

export function listItemPhotos(supabase: Client, itemId: string) {
  return supabase.from("ops_photos").select(PHOTO_SELECT).eq("item_id", itemId).order("created_at", { ascending: true });
}

export function getPhoto(supabase: Client, id: string) {
  return supabase.from("ops_photos").select(PHOTO_SELECT).eq("id", id).maybeSingle();
}

export function addPhoto(
  supabase: Client,
  row: { id: string; room_id: string | null; item_id: string | null; path: string; content_type: string; caption: string | null; source: "upload" | "request"; taken_by_user_id: string | null; taken_by_name: string | null }
) {
  return supabase.from("ops_photos").insert(row);
}

/** Returns the deleted rows: none when RLS refused. */
export function deletePhoto(supabase: Client, id: string) {
  return supabase.from("ops_photos").delete().eq("id", id).select("id");
}
