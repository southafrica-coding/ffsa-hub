// OPS Building Access ↔ Slack.
//
// Request cards (Approve / Decline), removals and failed-lockup notices go
// to the channel in OPS_ACCESS_SLACK_CHANNEL (not set yet: until it is,
// nothing posts). Same rule as leave approvals: only the Hub's real
// deployment (VERCEL_ENV=production, preview writes not disabled) may post.
// Previews share the live database and must never message anyone, and
// demo mode never calls this at all.
//
// Approve / Decline: only the access admins, matched by their linked Slack
// id, never on a request they are the person or sponsor of, and only on
// production. The first decision wins (compare-and-set on status) and the
// buttons come off the card.

import { NextResponse, after } from "next/server";
import { previewWritesDisabled } from "@/lib/preview-writes";
import * as slack from "@/lib/slack/client";
import { hasAdminRole, hasUnscopedPermission } from "@/lib/operations/access";
import { ACCESS_ADMIN_KEY, displayName } from "./access";
import { SLACK_CHANNEL_ENV } from "./config";
import { ACCESS_PAGE_BASE } from "./paths";
import { REVOKE_REASON_LABEL } from "./labels";
import type { AccessEvent } from "./service";
import type { AccessGroup, AccessMember, FailedLockup } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;
type Env = NodeJS.ProcessEnv | Record<string, string | undefined>;

export const OPS_ACCESS_APPROVE = "ops_access_approve";
export const OPS_ACCESS_DECLINE = "ops_access_decline";
export const isAccessAction = (actionId: string | undefined) => actionId === OPS_ACCESS_APPROVE || actionId === OPS_ACCESS_DECLINE;

/** Only the real deployment, with a channel configured. */
export function canSendAccessSlack(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production" && !previewWritesDisabled(env as NodeJS.ProcessEnv) && !!(env[SLACK_CHANNEL_ENV] ?? "").trim();
}

export function accessUrl(path: string, env: Env = process.env): string {
  const base = (env.NEXT_PUBLIC_APP_URL || env.NEXT_PUBLIC_SITE_URL || "https://www.ffsahub.com").replace(/\/+$/, "");
  return `${base}${ACCESS_PAGE_BASE}${path}`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function requestCard(m: AccessMember, group: AccessGroup, env: Env = process.env) {
  const text = `Building access request: ${m.fullName} (${group.name})`;
  const lines = [
    `*🔑 Building access request — ${esc(m.fullName)}*`,
    m.requestType === "school_leader_self"
      ? `${esc(group.name)} · asked for themselves (school leader, no sponsor)`
      : `${esc(group.name)} · sponsored by ${esc(m.sponsorName ?? "someone")}`,
    m.reason ? `_${esc(m.reason)}_` : null,
    m.seasonEnd ? `Until ${m.seasonEnd}` : null,
  ].filter(Boolean);
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: lines.join("\n") } },
      {
        type: "actions",
        elements: [
          { type: "button", style: "primary", text: { type: "plain_text", text: "Approve" }, action_id: OPS_ACCESS_APPROVE, value: m.id },
          { type: "button", style: "danger", text: { type: "plain_text", text: "Decline" }, action_id: OPS_ACCESS_DECLINE, value: m.id },
          { type: "button", text: { type: "plain_text", text: "Open in Hub" }, url: accessUrl(`/people/${m.id}`, env), action_id: "ops_access_open" },
        ],
      },
    ],
  };
}

export function decidedCard(m: AccessMember, group: AccessGroup, decision: "approved" | "declined", byName: string) {
  const verb = decision === "approved" ? "✅ Approved" : "❌ Declined";
  const text = `${verb} by ${byName}: ${m.fullName} (${group.name})`;
  return { text, blocks: [{ type: "section", text: { type: "mrkdwn", text: `*${esc(text)}*` } }] };
}

export function revokedNotice(m: AccessMember) {
  const reason = m.revokedReason ? REVOKE_REASON_LABEL[m.revokedReason] : "removed";
  return { text: `Building access removed: ${m.fullName} (${reason}). Alarm permission is off. H E: please remove the face scan.` };
}

export function lockupNotice(f: FailedLockup) {
  return { text: `Failed lockup on ${f.occurredOn}: ${f.personName}. Recorded by ${f.recordedByName}.` };
}

/**
 * Send whatever the action caused. Returns what it did, never throws.
 * The DM to H E (face enrol / removal) is STUBBED: it is folded into the
 * channel post. r10: H E's Slack id is now in config.ts
 * (FACE_ENROLLER_SLACK_IDS) for when the DM is switched on.
 */
export async function notifyAccessEvents(
  admin: Client,
  events: AccessEvent[],
  env: Env = process.env
): Promise<{ sent: number; skipped: string | null }> {
  if (events.length === 0) return { sent: 0, skipped: null };
  if (!canSendAccessSlack(env)) return { sent: 0, skipped: "off" };
  const channel = (env[SLACK_CHANNEL_ENV] ?? "").trim();
  let sent = 0;
  for (const e of events) {
    try {
      if (e.type === "request_created" || e.type === "revoked") {
        const { data: m } = await admin.from("ops_access_members").select("*").eq("id", e.memberId).maybeSingle();
        if (!m) continue;
        const { data: g } = await admin.from("ops_access_groups").select("*").eq("id", m.group_id).maybeSingle();
        const member = { id: m.id, fullName: m.full_name, sponsorName: m.sponsor_name, requestType: m.request_type, reason: m.reason, seasonEnd: m.season_end, revokedReason: m.revoked_reason } as AccessMember;
        const group = { name: g?.name ?? "Group" } as AccessGroup;
        const msg = e.type === "request_created" ? requestCard(member, group, env) : revokedNotice(member);
        const res = await slack.postMessage({ channel, ...msg });
        if (res.ok) sent++;
      } else if (e.type === "failed_lockup") {
        const { data: f } = await admin.from("ops_access_failed_lockups").select("*").eq("id", e.lockupId).maybeSingle();
        if (!f) continue;
        const res = await slack.postMessage({
          channel,
          ...lockupNotice({ occurredOn: f.occurred_on, personName: f.person_name, recordedByName: f.recorded_by_name } as FailedLockup),
        });
        if (res.ok) sent++;
      }
      // decided / face_enrol_needed: the card is rewritten by the
      // interaction handler; the H E DM is stubbed (see above).
    } catch {
      // Slack failures are reported by the count, never thrown.
    }
  }
  return { sent, skipped: null };
}

// ── Interactions (routed by /api/slack/interactions) ───────

export type AccessInteraction = {
  type: string;
  user: { id: string };
  response_url?: string;
  container?: { channel_id?: string; message_ts?: string };
  channel?: { id?: string };
  message?: { ts?: string };
  actions?: { action_id: string; value?: string }[];
};

async function tell(responseUrl: string | undefined, text: string) {
  if (!responseUrl) return;
  await fetch(responseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ response_type: "ephemeral", replace_original: false, text }),
  }).catch(() => {});
}

/** Is this Slack user a linked Hub access admin? */
export async function accessAdminFromSlack(admin: Client, slackUserId: string): Promise<{ id: string; name: string } | null> {
  const { data } = await admin
    .from("users")
    .select("id, first_name, last_name, preferred_name, is_active")
    .eq("slack_user_id", slackUserId)
    .maybeSingle();
  if (!data || data.is_active === false) return null;
  const ok = (await hasAdminRole(admin, data.id)) || (await hasUnscopedPermission(admin, data.id, ACCESS_ADMIN_KEY));
  return ok ? { id: data.id, name: displayName(data) } : null;
}

/**
 * Only the real deployment acts on a button press (same rule as posting,
 * without needing the channel). A preview shares the live database, so it
 * must not write a decision or edit a Slack message.
 */
export function canHandleAccessInteraction(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production" && !previewWritesDisabled(env as NodeJS.ProcessEnv);
}

export type SlackDecision =
  | { ok: true; member: { full_name: string; group_id: string } }
  | { ok: false; message: string };

/**
 * The decision itself. The service role skips RLS, so no-self-decide is
 * checked HERE in app code (486's guard trigger checks it again): the
 * clicker's Hub user is never the person (user_id) or the sponsor. The
 * update is compare-and-set on status, user_id and sponsor_id, so the row
 * can't change between the check and the write.
 */
export async function decideFromSlack(
  admin: Client,
  who: { id: string; name: string },
  memberId: string,
  decision: "approved" | "declined"
): Promise<SlackDecision> {
  if (!memberId) return { ok: false, message: "That card is missing its request." };
  const { data: row, error: readErr } = await admin
    .from("ops_access_members")
    .select("id, user_id, sponsor_id, status, full_name, group_id")
    .eq("id", memberId)
    .maybeSingle();
  if (readErr || !row) return { ok: false, message: "Couldn't find that request. Open it in the Hub." };
  if (row.status !== "pending") return { ok: false, message: "Someone already decided this one." };
  if (row.user_id === who.id || row.sponsor_id === who.id) {
    return { ok: false, message: "You can't decide a request you're the person or the sponsor of. Another access admin decides it." };
  }
  let q = admin
    .from("ops_access_members")
    .update({ status: decision, decided_at: new Date().toISOString(), decided_by_name: who.name, decided_by: who.id })
    .eq("id", memberId)
    .eq("status", "pending");
  q = row.user_id === null ? q.is("user_id", null) : q.eq("user_id", row.user_id);
  q = row.sponsor_id === null ? q.is("sponsor_id", null) : q.eq("sponsor_id", row.sponsor_id);
  const { data: rows, error } = await q.select("full_name, group_id");
  if (error) return { ok: false, message: "Couldn't save that. Try again from the Hub." };
  if (!rows?.length) return { ok: false, message: "Someone already decided this one." };
  return { ok: true, member: rows[0] };
}

export async function handleAccessInteraction(admin: Client, payload: AccessInteraction, env: Env = process.env) {
  // Off production: acknowledge the click and do nothing at all — no DB
  // write, no reply, no message edit.
  if (!canHandleAccessInteraction(env)) return new NextResponse(null, { status: 200 });
  const action = payload.actions?.[0];
  const memberId = action?.value ?? "";
  const decision = action?.action_id === OPS_ACCESS_APPROVE ? "approved" : "declined";
  after(async () => {
    const who = await accessAdminFromSlack(admin, payload.user.id);
    if (!who) return tell(payload.response_url, "Only the five access admins can approve or decline building access.");
    const res = await decideFromSlack(admin, who, memberId, decision);
    if (!res.ok) return tell(payload.response_url, res.message);
    const { data: g } = await admin.from("ops_access_groups").select("name").eq("id", res.member.group_id).maybeSingle();
    const channel = payload.container?.channel_id ?? payload.channel?.id;
    const ts = payload.container?.message_ts ?? payload.message?.ts;
    // Same gate for editing the card.
    if (channel && ts && canHandleAccessInteraction(env)) {
      const card = decidedCard({ fullName: res.member.full_name } as AccessMember, { name: g?.name ?? "Group" } as AccessGroup, decision, who.name);
      await slack.updateMessage({ channel, ts, ...card }).catch(() => {});
    }
  });
  return new NextResponse(null, { status: 200 });
}
