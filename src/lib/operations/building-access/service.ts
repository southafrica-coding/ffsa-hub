// OPS Building Access: every action, with its permission check. The API
// routes call these for live and demo alike, so demo mode exercises the
// same server-side checks. Slack is not sent from here: each action
// returns the events it caused and the route decides (slack.ts gates it).

import { ALARM_AREAS, CONDITIONS_VERSION, LOCKUP_CHECKLIST, LOCKUP_CHECKLIST_VERSION } from "./config";
import type { OlarmClient } from "./olarm";
import {
  alarmAllowed,
  canMarkFace,
  canSign,
  canSponsorInto,
  canTickWalkthrough,
  capCheck,
  isIsoDate,
  ownMember,
} from "./rules";
import type { AccessStore, World } from "./store";
import { ALARM_COMMANDS, REVOKE_REASONS, type AlarmCommand, type RevokeReason, type Viewer } from "./types";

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
  if (!canSponsorInto(viewer, group)) return fail(403, "Only that group's ministry leader (or an access admin) can ask for this.");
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
    userId: typeof body.user_id === "string" && body.user_id ? body.user_id : null,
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
  if (!res.ok) return res.code === "cap_reached" ? fail(409, `${group.name} is full.`) : fail(500, res.error);
  const id = res.id ?? "";
  return okay(core ? [{ type: "face_enrol_needed", memberId: id }] : [{ type: "request_created", memberId: id }], id);
}

export async function decide(store: AccessStore, viewer: Viewer, memberId: string, decision: unknown): Promise<ActionResult> {
  if (decision !== "approved" && decision !== "declined") return fail(400, "Approve or decline.");
  if (!viewer.isAdmin) return fail(403, "Only the five access admins can approve or decline.");
  const w = await world(store);
  if (!isWorld(w)) return w;
  const m = w.members.find((x) => x.id === memberId);
  if (!m) return fail(404, "Not found.");
  if (m.status !== "pending") return fail(409, "Someone already decided this one.");
  if (decision === "approved") {
    // Re-check the cap: the pending row already holds its own place.
    const group = w.groups.find((g) => g.id === m.groupId);
    if (group && group.cap !== null && capCheck(group, w.members).used > group.cap) return fail(409, `${group.name} is over its cap.`);
  }
  const res = await store.decide(memberId, decision, viewer.name);
  if (!res.ok) return res.code === "conflict" ? fail(409, "Someone already decided this one.") : fail(500, res.error);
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
  if (!canTickWalkthrough(viewer, m, w.members)) return fail(403, "Only a fully onboarded list member (not the person themselves) or an admin can tick this.");
  if (m.walkthroughAt) return fail(409, "Already ticked off.");
  const res = await store.tickWalkthrough(memberId, viewer.name);
  return res.ok ? okay([], memberId) : fail(500, res.error);
}

export async function markFace(store: AccessStore, viewer: Viewer, memberId: string): Promise<ActionResult> {
  const w = await world(store);
  if (!isWorld(w)) return w;
  const m = w.members.find((x) => x.id === memberId);
  if (!m) return fail(404, "Not found.");
  if (!canMarkFace(viewer, m)) return fail(403, "Only the face enroller (H E) marks this done.");
  if (m.faceEnrolledAt) return fail(409, "Already marked done.");
  const res = await store.markFace(memberId, viewer.name);
  return res.ok ? okay([], memberId) : fail(500, res.error);
}

// ── Admin settings ─────────────────────────────────────────

export async function setCap(store: AccessStore, viewer: Viewer, groupId: string, cap: unknown): Promise<ActionResult> {
  if (!viewer.isAdmin) return fail(403, "Only access admins can change caps.");
  const n = typeof cap === "number" ? cap : Number(cap);
  if (!Number.isInteger(n) || n < 0 || n > 200) return fail(400, "The cap is a whole number from 0 to 200.");
  const w = await world(store);
  if (!isWorld(w)) return w;
  const group = w.groups.find((g) => g.id === groupId);
  if (!group) return fail(404, "Not found.");
  if (group.kind === "core") return fail(400, "Core groups have no cap.");
  const res = await store.setCap(groupId, n);
  return res.ok ? okay([], groupId) : fail(500, res.error);
}

export async function setSeasonEnd(store: AccessStore, viewer: Viewer, memberId: string, value: unknown): Promise<ActionResult> {
  if (!viewer.isAdmin) return fail(403, "Only access admins can change the end date.");
  const v = value === null || value === "" ? null : isIsoDate(value) ? value : undefined;
  if (v === undefined) return fail(400, "That isn't a valid date.");
  const res = await store.setSeasonEnd(memberId, v);
  return res.ok ? okay([], memberId) : fail(res.code === "not_found" ? 404 : 500, res.error);
}

// ── Alarm (Olarm, mock until phase 4) ──────────────────────

/**
 * Arm, disarm or stay. The server re-checks "active + onboarded" every
 * time, a disarm needs confirm: true, and every attempt is logged,
 * refused ones included.
 */
export async function alarmAction(
  store: AccessStore,
  viewer: Viewer,
  olarm: OlarmClient,
  body: Record<string, unknown>
): Promise<ActionResult> {
  const command = body.command as AlarmCommand;
  if (!ALARM_COMMANDS.includes(command)) return fail(400, "Arm, disarm or stay.");
  const area = Number(body.area);
  if (!ALARM_AREAS.some((a) => a.num === area)) return fail(400, "Unknown area.");
  const w = await world(store);
  if (!isWorld(w)) return w;
  const log = (result: "ok" | "refused" | "error", detail: string | null) =>
    store.logAlarm({ actorName: viewer.name, command, area, result, detail, mock: olarm.mock });

  if (!alarmAllowed(ownMember(viewer, w.members)) || !(await store.alarmAllowedOnServer())) {
    await log("refused", "Not on the list with all three onboarding steps done");
    return fail(403, "Your alarm permission isn't on. You need to be on the list with the conditions signed, the walkthrough done and your face enrolled.");
  }
  if (command === "disarm" && body.confirm !== true) {
    return fail(400, "Confirm the disarm first.");
  }
  const res = await olarm.action(command, area);
  if (!res.ok) {
    await log("error", res.error);
    return fail(502, "The alarm didn't answer. Nothing changed. Try again or call OPS.");
  }
  await store.setAreaState(area, res.state);
  await log("ok", null);
  return okay([]);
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
