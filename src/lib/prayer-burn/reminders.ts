// 1-hour-before Slack reminders for Prayer Burn watch slots.
//
// The cron wiring (vercel.json) is deliberately NOT part of this change; a
// scheduled route can call sendBurnSlotReminders() later. Safe when Slack is
// not configured. Each slot is claimed atomically through
// prayer_burn_slots.reminder_sent_at (migration 536) before any message for that
// slot is sent, so repeated or concurrent runs never double-send. If the claim
// fails, nothing is sent for that slot (fail closed).

import * as slack from "@/lib/slack/client";
import type { PrayerBurnRow, PrayerBurnSlotRow } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminClient = any;

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://www.ffsahub.com";
const SAST_TZ = "Africa/Johannesburg";

export function escapeSlackMrkdwn(input: string): string {
  return input.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export interface UpcomingBurnReminderSlot {
  slot: PrayerBurnSlotRow;
  burn: Pick<PrayerBurnRow, "id" | "title" | "status">;
}

export interface FormattedBurnReminder { text: string; blocks: unknown[] }

function formatSastTimeRange(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return `${startsAt}–${endsAt}`;
  const dateFmt = new Intl.DateTimeFormat("en-ZA", { timeZone: SAST_TZ, weekday: "short", day: "numeric", month: "short" });
  const timeFmt = new Intl.DateTimeFormat("en-ZA", { timeZone: SAST_TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  return `${dateFmt.format(start)}, ${timeFmt.format(start)}–${timeFmt.format(end)} SAST`;
}

export function formatBurnSlotReminder(args: {
  burnId: string;
  burnTitle: string;
  startsAt: string;
  endsAt: string;
  worshipLeaderName?: string | null;
  intercessorName?: string | null;
  notes?: string | null;
  recipientRole?: "worship_leader" | "intercessor" | "channel";
}): FormattedBurnReminder {
  const safeTitle = escapeSlackMrkdwn(args.burnTitle);
  const when = escapeSlackMrkdwn(formatSastTimeRange(args.startsAt, args.endsAt));
  const roleLabel =
    args.recipientRole === "worship_leader" ? "Worship Leader" : args.recipientRole === "intercessor" ? "Intercessor" : null;
  const heading = roleLabel ? `🔥 Prayer Burn watch starts in ~1 hour (${roleLabel})` : "🔥 Prayer Burn watch starts in ~1 hour";
  const lines = [
    `*${heading}*`,
    `*Burn:* ${safeTitle}`,
    `*Watch:* ${when}`,
    `*Worship Leader:* ${args.worshipLeaderName ? escapeSlackMrkdwn(args.worshipLeaderName) : "_Open seat_"}`,
    `*Intercessor:* ${args.intercessorName ? escapeSlackMrkdwn(args.intercessorName) : "_Open seat_"}`,
  ];
  if (args.notes?.trim()) lines.push(`*Notes:* ${escapeSlackMrkdwn(args.notes.trim())}`);
  return {
    text: `${heading} — ${safeTitle} (${when})`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: lines.join("\n") } },
      { type: "context", elements: [{ type: "mrkdwn", text: `<${APP_URL}/prayer-room/burns/${args.burnId}|Open Prayer Burn schedule>` }] },
    ],
  };
}

export async function findUpcomingBurnSlotsForReminder(
  admin: AdminClient,
  options?: { now?: Date; windowMinutes?: number; toleranceMinutes?: number }
): Promise<UpcomingBurnReminderSlot[]> {
  const now = options?.now ?? new Date();
  const windowMinutes = options?.windowMinutes ?? 60;
  const toleranceMinutes = options?.toleranceMinutes ?? 10;
  const fromIso = new Date(now.getTime() + (windowMinutes - toleranceMinutes) * 60_000).toISOString();
  const toIso = new Date(now.getTime() + (windowMinutes + toleranceMinutes) * 60_000).toISOString();

  const { data, error } = await admin
    .from("prayer_burn_slots")
    .select("id, burn_id, starts_at, ends_at, worship_leader_id, intercessor_id, notes, burn:prayer_burns!inner(id, title, status)")
    .is("reminder_sent_at", null)
    .gte("starts_at", fromIso)
    .lte("starts_at", toIso)
    .in("prayer_burns.status", ["open", "live"])
    .order("starts_at", { ascending: true });
  if (error || !Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>)
    .map((row): UpcomingBurnReminderSlot | null => {
      const burnRaw = Array.isArray(row.burn) ? row.burn[0] : row.burn;
      if (!burnRaw || typeof burnRaw !== "object") return null;
      const b = burnRaw as { id?: string; title?: string; status?: PrayerBurnRow["status"] };
      if (!b.id || !b.title || !b.status) return null;
      return {
        slot: {
          id: String(row.id),
          burn_id: String(row.burn_id),
          starts_at: String(row.starts_at),
          ends_at: String(row.ends_at),
          worship_leader_id: row.worship_leader_id ? String(row.worship_leader_id) : null,
          intercessor_id: row.intercessor_id ? String(row.intercessor_id) : null,
          notes: row.notes ? String(row.notes) : null,
        },
        burn: { id: b.id, title: b.title, status: b.status },
      };
    })
    .filter((x): x is UpcomingBurnReminderSlot => x !== null);
}

export interface BurnReminderDeliveryResult {
  slotId: string;
  target: string;
  ok: boolean;
  skipped?: string;
  error?: string;
}

export interface SendBurnRemindersSummary {
  ok: boolean;
  skipped?: string;
  attempted: number;
  sent: number;
  results: BurnReminderDeliveryResult[];
}

export interface BurnReminderSlackDeps {
  lookupUserByEmail: typeof slack.lookupUserByEmail;
  openConversation: typeof slack.openConversation;
  postMessage: typeof slack.postMessage;
}

/**
 * Atomically claims a slot's reminder: UPDATE prayer_burn_slots SET reminder_sent_at = now
 * WHERE id = slot AND reminder_sent_at IS NULL. "claimed" = this run owns the slot;
 * "duplicate" = another run already claimed it; "unavailable" = the update failed.
 */
export async function claimSlotReminder(
  admin: AdminClient,
  slotId: string,
  now: Date = new Date()
): Promise<"claimed" | "duplicate" | "unavailable"> {
  const { data, error } = await admin
    .from("prayer_burn_slots")
    .update({ reminder_sent_at: now.toISOString() })
    .eq("id", slotId)
    .is("reminder_sent_at", null)
    .select("id");
  if (error) {
    console.error("[prayer-burn/reminders] slot claim failed", error);
    return "unavailable";
  }
  return Array.isArray(data) && data.length > 0 ? "claimed" : "duplicate";
}

function displayName(u: { preferred_name?: string | null; first_name?: string | null; last_name?: string | null }): string | null {
  const full = `${u.preferred_name?.trim() || u.first_name?.trim() || ""} ${u.last_name?.trim() || ""}`.trim();
  return full || null;
}

export async function sendBurnSlotReminders(
  admin: AdminClient,
  options?: {
    now?: Date;
    windowMinutes?: number;
    toleranceMinutes?: number;
    notifyChannel?: boolean;
    channelId?: string;
    slackDeps?: BurnReminderSlackDeps;
    env?: Readonly<Record<string, string | undefined>>;
  }
): Promise<SendBurnRemindersSummary> {
  const env = options?.env ?? process.env;
  if (!env.SLACK_BOT_TOKEN?.trim()) return { ok: false, skipped: "not_configured", attempted: 0, sent: 0, results: [] };

  const slackClient = options?.slackDeps ?? {
    lookupUserByEmail: slack.lookupUserByEmail,
    openConversation: slack.openConversation,
    postMessage: slack.postMessage,
  };
  const upcoming = await findUpcomingBurnSlotsForReminder(admin, options);
  if (upcoming.length === 0) return { ok: true, attempted: 0, sent: 0, results: [] };

  const userIds = Array.from(
    new Set(upcoming.flatMap((u) => [u.slot.worship_leader_id, u.slot.intercessor_id]).filter((x): x is string => Boolean(x)))
  );
  const userMap = new Map<string, { name: string | null; email: string | null; active: boolean }>();
  if (userIds.length > 0) {
    const { data: users } = await admin
      .from("users")
      .select("id, first_name, last_name, preferred_name, email, is_active")
      .in("id", userIds);
    for (const u of (users ?? []) as Array<{
      id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null; email?: string | null; is_active?: boolean | null;
    }>) {
      userMap.set(u.id, { name: displayName(u), email: u.email?.trim() || null, active: u.is_active !== false });
    }
  }

  const results: BurnReminderDeliveryResult[] = [];
  let sent = 0;
  let claimFailed = false;

  for (const item of upcoming) {
    const claim = await claimSlotReminder(admin, item.slot.id, options?.now ?? new Date());
    if (claim !== "claimed") {
      if (claim === "unavailable") claimFailed = true;
      results.push({ slotId: item.slot.id, target: item.slot.id, ok: claim === "duplicate", skipped: claim === "duplicate" ? "already_sent" : "claim_failed" });
      continue;
    }

    const wl = item.slot.worship_leader_id ? userMap.get(item.slot.worship_leader_id) : undefined;
    const ic = item.slot.intercessor_id ? userMap.get(item.slot.intercessor_id) : undefined;
    const targets: Array<{ userId: string; role: "worship_leader" | "intercessor" }> = [];
    if (item.slot.worship_leader_id) targets.push({ userId: item.slot.worship_leader_id, role: "worship_leader" });
    if (item.slot.intercessor_id && item.slot.intercessor_id !== item.slot.worship_leader_id) {
      targets.push({ userId: item.slot.intercessor_id, role: "intercessor" });
    }

    for (const t of targets) {
      const info = userMap.get(t.userId);
      if (!info?.active) { results.push({ slotId: item.slot.id, target: t.userId, ok: false, skipped: "inactive" }); continue; }
      if (!info.email) { results.push({ slotId: item.slot.id, target: t.userId, ok: false, skipped: "no_email" }); continue; }
      try {
        const lookup = await slackClient.lookupUserByEmail(info.email);
        const slackUserId = (lookup as { user?: { id?: string } }).user?.id;
        if (!lookup.ok || !slackUserId) { results.push({ slotId: item.slot.id, target: t.userId, ok: false, error: lookup.error ?? "slack_user_not_found" }); continue; }
        const dm = await slackClient.openConversation(slackUserId);
        const dmChannel = (dm as { channel?: { id?: string } }).channel?.id;
        if (!dm.ok || !dmChannel) { results.push({ slotId: item.slot.id, target: t.userId, ok: false, error: dm.error ?? "dm_open_failed" }); continue; }
        const msg = formatBurnSlotReminder({
          burnId: item.burn.id, burnTitle: item.burn.title, startsAt: item.slot.starts_at, endsAt: item.slot.ends_at,
          worshipLeaderName: wl?.name ?? null, intercessorName: ic?.name ?? null, notes: item.slot.notes, recipientRole: t.role,
        });
        const posted = await slackClient.postMessage({ channel: dmChannel, text: msg.text, blocks: msg.blocks });
        if (!posted.ok) { results.push({ slotId: item.slot.id, target: t.userId, ok: false, error: posted.error ?? "post_failed" }); continue; }
        sent += 1;
        results.push({ slotId: item.slot.id, target: t.userId, ok: true });
      } catch (err) {
        results.push({ slotId: item.slot.id, target: t.userId, ok: false, error: err instanceof Error ? err.message : "slack_error" });
      }
    }

    const channelId = options?.channelId ?? env.SLACK_PRAYER_ROOM_CHANNEL_ID;
    if (options?.notifyChannel && channelId) {
      try {
        const msg = formatBurnSlotReminder({
          burnId: item.burn.id, burnTitle: item.burn.title, startsAt: item.slot.starts_at, endsAt: item.slot.ends_at,
          worshipLeaderName: wl?.name ?? null, intercessorName: ic?.name ?? null, notes: item.slot.notes, recipientRole: "channel",
        });
        const posted = await slackClient.postMessage({ channel: channelId, text: msg.text, blocks: msg.blocks });
        if (posted.ok) { sent += 1; results.push({ slotId: item.slot.id, target: channelId, ok: true }); }
        else results.push({ slotId: item.slot.id, target: channelId, ok: false, error: posted.error ?? "post_failed" });
      } catch (err) {
        results.push({ slotId: item.slot.id, target: channelId, ok: false, error: err instanceof Error ? err.message : "slack_error" });
      }
    }
  }

  return { ok: !claimFailed, ...(claimFailed ? { skipped: "claim_failed" } : {}), attempted: results.length, sent, results };
}
