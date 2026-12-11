// Prayer Set Scheduling — Slack DMs (sub requests to Jaden; form reminders).
//
// Who hears about sub requests: subNotifyUserIds() — Jaden Scholtz's Hub
// account by default (the user id migration 516 grants prayer_set.schedule
// to), overridable with PRAYER_SET_SUB_NOTIFY_USER_IDS. Their Slack id comes
// from users.slack_user_id, falling back to a Slack lookup by their Hub email.
// Worship leaders are NOT notified automatically.
//
// Everything here is best-effort: no Slack token → skipped; any Slack error
// is caught and reported, never thrown, so a Slack outage can't fail the
// request that triggered it.

import { subNotifyUserIds } from "@/lib/prayer-sets/constants";
import type { Db } from "@/lib/prayer-sets/errors";
import { botToken } from "@/lib/slack/bots";
import * as slack from "@/lib/slack/client";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://ffsahub.com";

export type DmResult = { sent: number; skipped: number; errors: string[]; reason?: string };

export function slackConfigured(): boolean {
  return !!botToken("hub");
}

/** Hub user id → Slack member id (users.slack_user_id, else lookup by email). */
export async function slackIdsForUsers(admin: Db, userIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const { data } = await admin.from("users").select("id, email, slack_user_id").in("id", ids);
  for (const u of (data ?? []) as { id: string; email: string | null; slack_user_id: string | null }[]) {
    if (u.slack_user_id) {
      out.set(u.id, u.slack_user_id);
      continue;
    }
    if (!u.email) continue;
    try {
      const res = await slack.lookupUserByEmail(u.email);
      if (res.ok && res.user?.id) out.set(u.id, res.user.id);
    } catch {
      // No Slack match — skip this person.
    }
  }
  return out;
}

/** DM one Slack member. Never throws. */
export async function dmSlackUser(slackUserId: string, text: string, blocks?: unknown[]): Promise<boolean> {
  if (!slackConfigured()) return false;
  try {
    const open = await slack.openConversation(slackUserId);
    const channel = open.ok ? open.channel?.id : undefined;
    if (!channel) return false;
    const posted = await slack.postMessage({ channel, text, blocks });
    return !!posted.ok;
  } catch (e) {
    console.error("[prayer-sets/notify] Slack DM failed", e);
    return false;
  }
}

export async function dmHubUsers(admin: Db, userIds: string[], text: string, blocks?: unknown[]): Promise<DmResult> {
  const result: DmResult = { sent: 0, skipped: 0, errors: [] };
  if (!slackConfigured()) return { ...result, skipped: userIds.length, reason: "slack_not_configured" };
  let slackIds: Map<string, string>;
  try {
    slackIds = await slackIdsForUsers(admin, userIds);
  } catch (e) {
    return { ...result, skipped: userIds.length, errors: [e instanceof Error ? e.message : "lookup failed"] };
  }
  for (const uid of userIds) {
    const sid = slackIds.get(uid);
    if (!sid) {
      result.skipped += 1;
      continue;
    }
    if (await dmSlackUser(sid, text, blocks)) result.sent += 1;
    else {
      result.skipped += 1;
      result.errors.push(`dm_failed:${uid}`);
    }
  }
  return result;
}

export type SubRequestNotice = {
  kind: "posted" | "claimed";
  rotationName: string;
  dateLabel: string;
  colour: string;
  positionLabel: string;
  requesterName: string | null;
  claimantName?: string | null;
  reason?: string | null;
};

export function subRequestMessage(n: SubRequestNotice): string {
  const when = `${n.positionLabel} on ${n.dateLabel} (${n.colour.charAt(0).toUpperCase()}${n.colour.slice(1)}) — ${n.rotationName}`;
  const who = n.requesterName ?? "Someone";
  const lines =
    n.kind === "posted"
      ? [`:raising_hand: *Sub request:* ${who} needs a sub for ${when}.`, n.reason ? `> ${n.reason.replace(/\n/g, "\n> ")}` : null]
      : [`:white_check_mark: *Sub claimed:* ${n.claimantName ?? "Someone"} will cover ${who}'s ${when}. Mark it filled in the Hub to update the grid.`];
  lines.push(`<${APP_URL}/prayer-room/scheduling|Open prayer set scheduling>`);
  return lines.filter(Boolean).join("\n");
}

/** Tell Jaden (only) that a sub request was posted or claimed. Never throws. */
export async function notifySubRequest(admin: Db, n: SubRequestNotice, env: NodeJS.ProcessEnv = process.env): Promise<DmResult> {
  try {
    return await dmHubUsers(admin, subNotifyUserIds(env), subRequestMessage(n));
  } catch (e) {
    return { sent: 0, skipped: 0, errors: [e instanceof Error ? e.message : "notify failed"] };
  }
}
