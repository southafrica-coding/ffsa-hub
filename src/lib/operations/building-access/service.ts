// OPS Building Access: every action, with its permission check. The API
// routes call these for live and demo alike, so demo mode exercises the
// same server-side checks. Slack is not sent from here: each action
// returns the events it caused and the route decides (slack.ts gates it).

import { ALARM_AREAS, CONDITIONS_VERSION, LOCKUP_CHECKLIST, LOCKUP_CHECKLIST_VERSION } from "./config";
import { EXPECTED_AFTER, OLARM_ACTION, OLARM_READBACK_DELAY_MS, olarmFailureDetail, type AreaConfig, type OlarmClient } from "./olarm";
import {
  canDecide,
  canLinkUser,
  canMarkFace,
  canSign,
  canSponsorInto,
  canTickWalkthrough,
  capCheck,
  isIsoDate,
  selfRequestGroup,
  viewerAlarmAllowed,
} from "./rules";
import type { AccessStore, World } from "./store";
import { ALARM_COMMANDS, REVOKE_REASONS, type AlarmCommand, type AlarmHealth, type AlarmLogEntry, type AlarmState, type RevokeReason, type Viewer } from "./types";

export type AccessEvent =
  | { type: "request_created"; memberId: string }
  | { type: "decided"; memberId: string; decision: "approved" | "declined" }
  | { type: "revoked"; memberId: string; reason: RevokeReason }
  | { type: "face_enrol_needed"; memberId: string }
  | { type: "failed_lockup"; lockupId: string };

export type ActionResult = { ok: true; id?: string; events: AccessEvent[] } | { ok: false; status: number; error: string };

const fail = (status: number, error: string): ActionResult => ({ ok: false, status, error });
const okay = (events: AccessEvent[] = [], id?: string): ActionResult => ({ ok: true, id, events });

const str = (v: unknown, max = 200): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
};

async function world(store: AccessStore): Promise<World | ActionResult> {
  const w = await store.load();
  return w ?? fail(503, "Building access isn't set up yet.");
}
const isWorld = (w: World | ActionResult): w is World => "members" in w;

// ── Requests ───────────────────────────────────────────────

export async function createRequest(store: AccessStore, viewer: Viewer, body: Record<string, unknown>): Promise<ActionResult> {
  const w = await world(store);
  if (!isWorld(w)) return w;
  const group = w.groups.find((g) => g.id === body.group_id);
  if (!group) return fail(400, "Pick a group.");
  if (!canSponsorInto(viewer, group)) {
    return fail(
      403,
      group.kind === "core"
        ? "Only the access admins add people to core groups."
        : "Only that group's ministry leader (or an access admin) can ask for this."
    );
  }
  const userId = typeof body.user_id === "string" && body.user_id ? body.user_id : null;
  // No self-nomination: the sponsor is never the person (486 checks too).
  if (userId === viewer.userId) return fail(403, "You can't put yourself forward. Ask another leader or an access admin.");
  const fullName = str(body.full_name, 120);
  if (!fullName) return fail(400, "Add the person's full name.");
  const email = str(body.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, "That email doesn't look right.");
  const phone = str(body.phone, 40);
  const reason = str(body.reason, 500);
  if (!reason) return fail(400, "Say why they need access.");
  const seasonEnd = body.season_end ? (isIsoDate(body.season_end) ? body.season_end : null) : null;
  if (body.season_end && !seasonEnd) return fail(400, "The end date isn't a valid date.");
  if (group.seasonal && !seasonEnd) return fail(400, "This group is seasonal: add the end date.");

  // The cap check comes first: a full group never gets a pending row.
  const cap = capCheck(group, w.members);
  if (!cap.ok) return fail(409, `${group.name} is full (${cap.used} of ${cap.cap}). Ask OPS to raise the cap or remove someone first.`);

  const core = group.kind === "core";
  const res = await store.insertMember({
    groupId: group.id,
    userId,
    requestType: "sponsored",
    fullName,
    email,
    phone,
    sponsorId: viewer.userId,
    sponsorName: viewer.name,
    reason,
    seasonEnd,
    // Core groups skip the request and go straight to onboarding.
    status: core ? "approved" : "pending",
    decidedAt: core ? new Date().toISOString() : null,
    decidedByName: core ? "Auto-approved (core group)" : null,
  });
  if (!res.ok) {
    if (res.code === "cap_reached") return fail(409, `${group.name} is full.`);
    if (res.code === "denied") return fail(403, "You can't put yourself forward.");
    return fail(500, res.error);
  }
  const id = res.id ?? "";
  return okay(core ? [{ type: "face_enrol_needed", memberId: id }] : [{ type: "request_created", memberId: id }], id);
}

/**
 * The school-leader funnel: a school leader asks for access for THEMSELVES.
 * A distinct request type: always pending, no sponsor, never auto-approved,
 * decided by an access admin who is not them (486 enforces all of it).
 */
export async function requestSelf(store: AccessStore, viewer: Viewer, body: Record<string, unknown>): Promise<ActionResult> {
  const w = await world(store);
  if (!isWorld(w)) return w;
  const group = selfRequestGroup(w.groups);
  if (!group) return fail(404, "School leaders can't ask for access here yet.");
  const fullName = str(body.full_name, 120);
  if (!fullName) return fail(400, "Add your full name.");
  const email = str(body.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, "That email doesn't look right.");
  const phone = str(body.phone, 40);
  const reason = str(body.reason, 500);
  if (!reason) return fail(400, "Say which school and why you need access.");
  const seasonEnd = body.season_end ? (isIsoDate(body.season_end) ? body.season_end : null) : null;
  if (body.season_end && !seasonEnd) return fail(400, "The end date isn't a valid date.");
  if (group.seasonal && !seasonEnd) return fail(400, "Add the date your season ends.");
  if (w.members.some((m) => m.groupId === group.id && m.userId === viewer.userId && ["pending", "approved", "active"].includes(m.status))) {
    return fail(409, "You already have a request in. An access admin will decide it.");
  }
  const cap = capCheck(group, w.members);
  if (!cap.ok) return fail(409, `${group.name} is full (${cap.used} of ${cap.cap}). Ask OPS.`);
  const res = await store.insertMember({
    groupId: group.id,
    userId: viewer.userId,
    requestType: "school_leader_self",
    fullName,
    email,
    phone,
    sponsorId: null,
    sponsorName: null,
    reason,
    seasonEnd,
    status: "pending",
    decidedAt: null,
    decidedByName: null,
  });
  if (!res.ok) {
    if (res.code === "cap_reached") return fail(409, `${group.name} is full.`);
    if (res.code === "conflict") return fail(409, "You already have a request in. An access admin will decide it.");
    if (res.code === "denied") return fail(403, "You can't ask for access here.");
    return fail(500, res.error);
  }
  return okay([{ type: "request_created", memberId: res.id ?? "" }], res.id);
}

export async function decide(store: AccessStore, viewer: Viewer, memberId: string, decision: unknown): Promise<ActionResult> {
  if (decision !== "approved" && decision !== "declined") return fail(400, "Approve or decline.");
  if (!viewer.isAdmin) return fail(403, "Only the five access admins can approve or decline.");
  const w = await world(store);
  if (!isWorld(w)) return w;
  const m = w.members.find((x) => x.id === memberId);
  if (!m) return fail(404, "Not found.");
  if (m.status !== "pending") return fail(409, "Someone already decided this one.");
  if (!canDecide(viewer, m)) return fail(403, "You can't decide a request you're the person or the sponsor of. Another access admin decides it.");
  if (decision === "approved") {
    // Re-check the cap: the pending row already holds its own place.
    const group = w.groups.find((g) => g.id === m.groupId);
    if (group && group.cap !== null && capCheck(group, w.members).used > group.cap) return fail(409, `${group.name} is over its cap.`);
  }
  const res = await store.decide(memberId, decision, viewer);
  if (!res.ok) {
    if (res.code === "conflict") return fail(409, "Someone already decided this one.");
    if (res.code === "denied") return fail(403, "You can't decide this one. Another access admin decides it.");
    return fail(500, res.error);
  }
  const events: AccessEvent[] = [{ type: "decided", memberId, decision }];
  if (decision === "approved") events.push({ type: "face_enrol_needed", memberId });
  return okay(events, memberId);
}

export async function revoke(store: AccessStore, viewer: Viewer, memberId: string, reason: unknown): Promise<ActionResult> {
  if (!viewer.isAdmin) return fail(403, "Only access admins can remove someone.");
  if (!REVOKE_REASONS.includes(reason as RevokeReason)) return fail(400, "Pick a reason.");
  const res = await store.revoke(memberId, reason as RevokeReason, viewer.name);
  if (!res.ok) return res.code === "not_found" ? fail(404, "Not found.") : fail(409, "Already removed.");
  return okay([{ type: "revoked", memberId, reason: reason as RevokeReason }], memberId);
}

// ── Onboarding gates ───────────────────────────────────────

export async function sign(store: AccessStore, viewer: Viewer, memberId: string, body: Record<string, unknown>, ip: string | null): Promise<ActionResult> {
  const w = await world(store);
  if (!isWorld(w)) return w;
  const m = w.members.find((x) => x.id === memberId);
  if (!m) return fail(404, "Not found.");
  if (!m.userId) return fail(409, "Link their Hub account first. Onboarding starts once the row is linked.");
  if (!canSign(viewer, m)) return fail(403, "Only the person themselves (or an access admin, in person) can sign.");
  if (m.signedAt) return fail(409, "Already signed.");
  const signerName = str(body.signer_name, 120);
  const typed = str(body.typed_signature, 120);
  if (!signerName) return fail(400, "Please enter the name.");
  if (!typed) return fail(400, "Type the full name as the signature.");
  if (body.agreed !== true) return fail(400, "Tick the box to agree to the conditions.");
  const res = await store.sign(memberId, { typedSignature: typed, signerName, version: CONDITIONS_VERSION, ip });
  return res.ok ? okay([], memberId) : fail(500, res.error);
}

export async function tickWalkthrough(store: AccessStore, viewer: Viewer, memberId: string): Promise<ActionResult> {
  const w = await world(store);
  if (!isWorld(w)) return w;
  const m = w.members.find((x) => x.id === memberId);
  if (!m) return fail(404, "Not found.");
  if (!m.userId) return fail(409, "Link their Hub account first. Onboarding starts once the row is linked.");
  if (!canTickWalkthrough(viewer, m)) return fail(403, "Only a walkthrough sign-off holder can tick this.");
  if (m.walkthroughAt) return fail(409, "Already ticked off.");
  const res = await store.tickWalkthrough(memberId, viewer);
  return res.ok ? okay([], memberId) : fail(500, res.error);
}

export async function markFace(store: AccessStore, viewer: Viewer, memberId: string): Promise<ActionResult> {
  const w = await world(store);
  if (!isWorld(w)) return w;
  const m = w.members.find((x) => x.id === memberId);
  if (!m) return fail(404, "Not found.");
  if (!m.userId) return fail(409, "Link their Hub account first. Onboarding starts once the row is linked.");
  if (!canMarkFace(viewer, m)) return fail(403, "Only the face enroller (H E) marks this done, never for themselves.");
  if (m.faceEnrolledAt) return fail(409, "Already marked done.");
  const res = await store.markFace(memberId, viewer);
  return res.ok ? okay([], memberId) : fail(500, res.error);
}

// ── Admin settings ─────────────────────────────────────────

export async function setCap(store: AccessStore, viewer: Viewer, groupId: string, cap: unknown): Promise<ActionResult> {
  if (!viewer.isAdmin) return fail(403, "Only access admins can change caps.");
  // null / empty = exempt (no cap).
  const exempt = cap === null || cap === undefined || cap === "";
  const n = exempt ? null : typeof cap === "number" ? cap : Number(cap);
  if (n !== null && (!Number.isInteger(n) || n < 0 || n > 200)) return fail(400, "The cap is a whole number from 0 to 200, or empty for no cap.");
  const w = await world(store);
  if (!isWorld(w)) return w;
  const group = w.groups.find((g) => g.id === groupId);
  if (!group) return fail(404, "Not found.");
  const { used } = capCheck(group, w.members);
  if (n !== null && n < used) {
    return fail(409, `${used} ${used === 1 ? "person holds a place" : "people hold places"} in ${group.name}. Remove someone before setting the cap below ${used}.`);
  }
  const res = await store.setCap(groupId, n);
  if (res.ok) return okay([], groupId);
  if (res.code === "conflict") return fail(409, `More people now hold places in ${group.name}. Check the list, then try again.`);
  return fail(res.code === "not_found" ? 404 : 500, res.error);
}

export async function setSeasonEnd(store: AccessStore, viewer: Viewer, memberId: string, value: unknown): Promise<ActionResult> {
  if (!viewer.isAdmin) return fail(403, "Only access admins can change the end date.");
  const v = value === null || value === "" ? null : isIsoDate(value) ? value : undefined;
  if (v === undefined) return fail(400, "That isn't a valid date.");
  const res = await store.setSeasonEnd(memberId, v);
  return res.ok ? okay([], memberId) : fail(res.code === "not_found" ? 404 : 500, res.error);
}

// ── Alarm (Olarm: live on production, the mock on demo) ────

const LOG_FAILED = " The attempt couldn't be logged either — tell OPS.";

const STATE_WORD: Record<AlarmState, string> = {
  armed: "armed",
  disarmed: "disarmed",
  notready: "not ready (a zone is open)",
  stay: "stay",
  sleep: "sleep",
  partial: "part-armed",
  pending: "counting down",
  alarm: "IN ALARM",
  unknown: "unknown",
};

export type AlarmOpts = {
  /** The areas the Hub may control here (OLARM_AREAS live; the demo areas in the mock). */
  areas?: readonly AreaConfig[];
  /** Wait before reading the state back (tests pass 0). Default: none for the mock, ~4 s live. */
  readbackDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Arm, stay, sleep or disarm one area. Every request:
 *   · is re-checked on the server: on the list, fully onboarded (rules.ts
 *     alarmAllowed AND 486's ops_access_alarm_allowed, i.e. gates_valid; or an
 *     active super admin, whom the same SQL check lets through: migration 515);
 *   · needs confirm: true to disarm;
 *   · takes an Olarm call slot (486: one call per 20 s for everyone, 4
 *     attempts per 2 minutes per person);
 *   · is logged, whatever happens — refusals, rate limits, Olarm errors
 *     and "sent but the alarm shows something else" included. Olarm keeps
 *     no per-user audit, so this log is the only record of who did what.
 * Olarm answering 200 is not trusted: the state is read back afterwards and
 * that is what is logged and shown. olarm is null when the alarm isn't
 * connected on this deployment: then no call is made at all.
 */
export async function alarmAction(
  store: AccessStore,
  viewer: Viewer,
  olarm: OlarmClient | null,
  body: Record<string, unknown>,
  opts: AlarmOpts = {}
): Promise<ActionResult> {
  const areas = opts.areas ?? ALARM_AREAS.map((a) => ({ num: a.num, label: a.label }));
  const known = ALARM_COMMANDS.includes(body.command as AlarmCommand);
  const command: AlarmCommand | "unknown" = known ? (body.command as AlarmCommand) : "unknown";
  const rawArea = Number(body.area);
  const areaOk = areas.some((a) => a.num === rawArea);
  const area = areaOk ? rawArea : 0;
  const mock = olarm?.mock ?? false;
  const log = async (result: AlarmLogEntry["result"], detail: string | null, extra: { status?: number | null; stateAfter?: AlarmState | null } = {}) =>
    (await store.logAlarm({ command, area, result, detail, olarmStatus: extra.status ?? null, stateAfter: extra.stateAfter ?? null, mock }, viewer)).ok;
  const refuse = async (status: number, error: string, detail: string) =>
    fail(status, (await log("refused", detail)) ? error : error + LOG_FAILED);

  // r9 N5: "not connected" first, so a crafted press on an unconfigured Hub says so.
  if (!olarm) return refuse(503, "The alarm isn't connected to the Hub yet. Use the keypad, or call OPS.", "Alarm not connected (Olarm settings missing)");
  if (!known) return refuse(400, "Arm, stay, sleep or disarm.", "Unknown command");
  // r9 N4: an area outside OLARM_AREAS is logged as area 0, never as itself.
  if (!areaOk) return refuse(400, "Unknown area.", "Unknown area");
  const w = await world(store);
  if (!isWorld(w)) return w;

  if (!viewerAlarmAllowed(viewer, w.members) || !(await store.alarmAllowedOnServer())) {
    return refuse(
      403,
      "Your alarm permission isn't on. You need to be on the list with the conditions signed, the walkthrough done and your face enrolled.",
      "Not on the list with all three onboarding steps done"
    );
  }
  const cmd = command as AlarmCommand;
  if (cmd === "disarm" && body.confirm !== true) {
    return refuse(400, "Confirm the disarm first.", "Disarm not confirmed");
  }

  const slot = await store.claimOlarmSlot("action");
  if (!slot.ok) {
    if (slot.reason === "user_limit")
      return refuse(429, "You've used the alarm a few times in a row. Wait two minutes, or use the keypad.", "Rate limited (4 attempts per 2 minutes per person)");
    if (slot.reason === "busy")
      return refuse(429, `The alarm was used a moment ago. Try again in ${slot.retryAfter} seconds.`, `Rate limited (one Olarm call per 20 s; retry in ${slot.retryAfter} s)`);
    return refuse(503, "The Hub couldn't check your alarm permission just now. Nothing was sent. Try again, or use the keypad.", "Olarm slot check failed");
  }

  const sent = await olarm.action(cmd, area);
  if (!sent.ok) {
    const logged = await log("error", olarmFailureDetail(sent), { status: sent.status });
    const tail = logged ? "" : LOG_FAILED;
    if (sent.kind === "auth") return fail(502, "Alarm connection needs attention. Nothing was sent. Use the keypad, and tell OPS." + tail);
    if (sent.kind === "timeout") return fail(504, "The alarm didn't answer in time. It may or may not have changed: check the keypad before trying again." + tail);
    if (sent.kind === "rate_limited") return fail(429, "The alarm service is busy. Try again in a minute, or use the keypad." + tail);
    return fail(502, "The alarm didn't answer. Nothing changed. Try again, or use the keypad." + tail);
  }

  // Don't trust the 200: read the real state back (part of the same slot).
  const delay = opts.readbackDelayMs ?? (olarm.mock ? 0 : OLARM_READBACK_DELAY_MS);
  if (delay > 0) await (opts.sleep ?? defaultSleep)(delay);
  const read = await olarm.readState();
  const now = read.ok ? read.areas.find((a) => a.num === area) ?? null : null;
  if (now) await store.setAreaState(area, now.state, now.label);
  if (!now || !EXPECTED_AFTER[cmd].includes(now.state)) {
    const detail = now
      ? `Olarm took ${OLARM_ACTION[cmd]} but area ${area} then showed "${now.raw}"`
      : `Olarm took ${OLARM_ACTION[cmd]}; the state couldn't be read back (${read.ok ? "area missing" : olarmFailureDetail(read)})`;
    const logged = await log("unconfirmed", detail, { status: sent.status, stateAfter: now?.state ?? null });
    const msg = now
      ? `Sent, but the alarm now shows ${STATE_WORD[now.state]}. Check the keypad${now.state === "notready" ? ": a door or window may be open" : ""}.`
      : "Sent, but the Hub couldn't read the alarm back. Check the keypad.";
    return fail(409, msg + (logged ? "" : LOG_FAILED));
  }
  if (!(await log("ok", null, { status: sent.status, stateAfter: now.state }))) {
    return fail(500, "The alarm did it, but the log didn't save. Tell OPS so it's written down.");
  }
  return okay([]);
}

/**
 * r8/r9: the shared state refresh when the alarm page opens (no polling).
 * Only for people the database says may use the alarm. r9 (Review S2): it
 * uses the READ budget, never the press slot, so "open the page, tap Arm"
 * works at once; and it's skipped while the shared cache is under 20 s old
 * (a press's own read-back refreshes it too). Otherwise the page shows the
 * cached state with its "as of" time. Only OLARM_AREAS areas are cached
 * (N4). A failed read is logged (command "read") so a broken connection
 * shows up.
 */
export async function refreshAlarmState(
  store: AccessStore,
  viewer: Viewer,
  olarm: OlarmClient | null,
  members: World["members"],
  areas: readonly AreaConfig[] = []
): Promise<AlarmHealth | undefined> {
  if (!olarm || olarm.mock) return undefined;
  if (!viewerAlarmAllowed(viewer, members)) return "cached";
  const slot = await store.claimOlarmSlot("read");
  if (!slot.ok) return "cached";
  const read = await olarm.readState();
  if (!read.ok) {
    await store.logAlarm({ command: "read", area: 0, result: "error", detail: olarmFailureDetail(read), olarmStatus: read.status, stateAfter: null, mock: false }, viewer);
    return read.kind === "auth" ? "needs_attention" : "unreachable";
  }
  for (const a of read.areas) if (areas.some((c) => c.num === a.num)) await store.setAreaState(a.num, a.state, a.label);
  return "ok";
}

// ── Link a Hub account ─────────────────────────────────────

/**
 * Admins link an unlinked row to the person's Hub account, by email, before
 * any onboarding step. After the first stamp the link is frozen (486/487).
 */
export async function linkUser(store: AccessStore, viewer: Viewer, memberId: string, email: unknown): Promise<ActionResult> {
  if (!viewer.isAdmin) return fail(403, "Only access admins link Hub accounts.");
  const w = await world(store);
  if (!isWorld(w)) return w;
  const m = w.members.find((x) => x.id === memberId);
  if (!m) return fail(404, "Not found.");
  if (m.userId) return fail(409, "Already linked. The link can't be changed.");
  if (!canLinkUser(viewer, m)) return fail(409, "This row has an onboarding step done, so it can't be linked. Remove it and add the person again.");
  const e = str(email, 200);
  if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return fail(400, "Enter their Hub email.");
  const userId = await store.findUserIdByEmail(e);
  if (!userId) return fail(404, "No Hub account with that email.");
  if (userId === viewer.userId) return fail(403, "You can't link a row to yourself. Another access admin does it.");
  if (userId === m.sponsorId) return fail(403, "The sponsor can't be the person.");
  if (w.members.some((x) => x.id !== m.id && x.userId === userId && x.groupId === m.groupId && ["pending", "approved", "active"].includes(x.status))) {
    return fail(409, "That person is already on the list for this group.");
  }
  const res = await store.linkUser(memberId, userId, viewer);
  if (!res.ok) return res.code === "denied" ? fail(403, "The database refused that link.") : fail(409, "Someone changed this row. Reload and try again.");
  return okay([], memberId);
}

// ── Failed lockups ─────────────────────────────────────────

export async function recordLockup(store: AccessStore, viewer: Viewer, body: Record<string, unknown>): Promise<ActionResult> {
  if (!viewer.isAdmin) return fail(403, "Only access admins record failed lockups.");
  const w = await world(store);
  if (!isWorld(w)) return w;
  if (!isIsoDate(body.occurred_on)) return fail(400, "Add the date.");
  const member = typeof body.member_id === "string" && body.member_id ? w.members.find((m) => m.id === body.member_id) : null;
  if (body.member_id && !member) return fail(400, "That person isn't on the list.");
  const personName = member?.fullName ?? str(body.person_name, 120);
  if (!personName) return fail(400, "Who locked up?");
  const missed = Array.isArray(body.missed) ? body.missed.filter((x): x is string => typeof x === "string" && LOCKUP_CHECKLIST.includes(x)) : [];
  const res = await store.insertLockup({
    occurredOn: body.occurred_on,
    memberId: member?.id ?? null,
    personName,
    note: str(body.note, 1000),
    missed,
    checklistVersion: LOCKUP_CHECKLIST_VERSION,
    recordedByName: viewer.name,
  });
  if (!res.ok) return fail(500, res.error);
  return okay([{ type: "failed_lockup", lockupId: res.id ?? "" }], res.id);
}
