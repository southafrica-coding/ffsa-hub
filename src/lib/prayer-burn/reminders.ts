// 1-hour-before Slack reminders for Prayer Burn watch slots.
//
// The cron wiring (vercel.json) is deliberately NOT part of this change; a
// scheduled route can call sendBurnSlotReminders() later. Safe when Slack is
// not configured, and claims each (slot, recipient) in prayer_burn_reminders
// before sending so repeated runs never double-DM. If that ledger table is
// missing, nothing is sent (fail closed).

import * as slack from "@/lib/slack/client";
import type { PrayerBurnRow, PrayerBurnSlotRow } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminClient = any;

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://www.ffsahub.com";
const SAST_TZ = "Africa/Johannesburg";
export const REMINDER_LEDGER_TABLE = "prayer_burn_reminders";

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
    .gte("starts_at", fromIso)
    .lte("starts_at", toIso)
    .in("prayer_burns.status", ["open", "active"])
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

/** Claims a reminder in the ledger. "claimed" = send; "duplicate" = already sent; "unavailable" = ledger error. */
export async function claimReminder(
  admin: AdminClient,
  key: { slot_id: string; recipient_key: string; slot_starts_at: string }
): Promise<"claimed" | "duplicate" | "unavailable"> {
  const { error } = await admin.from(REMINDER_LEDGER_TABLE).insert(key);
  if (!error) return "claimed";
  if ((error as { code?: string }).code === "23505") return "duplicate";
  console.error("[prayer-burn/reminders] ledger claim failed", error);
  return "unavailable";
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
  let ledgerDown = false;

  const claim = async (slotId: string, recipientKey: string, startsAt: string, target: string) => {
    const c = await claimReminder(admin, { slot_id: slotId, recipient_key: recipientKey, slot_starts_at: startsAt });
    if (c === "claimed") return true;
    if (c === "unavailable") ledgerDown = true;
    results.push({ slotId, target, ok: c === "duplicate", skipped: c === "duplicate" ? "already_sent" : "ledger_unavailable" });
    return false;
  };

  for (const item of upcoming) {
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
      if (!(await claim(item.slot.id, `dm:${t.userId}`, item.slot.starts_at, t.userId))) continue;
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
      if (!(await claim(item.slot.id, `ch:${channelId}`, item.slot.starts_at, channelId))) continue;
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

  return { ok: !ledgerDown, ...(ledgerDown ? { skipped: "ledger_unavailable" } : {}), attempted: results.length, sent, results };
}
