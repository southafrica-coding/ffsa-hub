// Prayer Set Scheduling — availability-form reminders.
//
// Daily cron (/api/cron/prayer-set-form-reminders) and a manager's manual
// "remind now" (POST /api/prayer-sets/rotations/[id]/remind) share this.
//
// Sends NOTHING unless PRAYER_SET_REMINDERS_ENABLED === '1' AND the rotation
// has gate_enabled = true (and is availability_open, inside its form window).
//
// Who: eligible people with a linked Hub account (user_id) who have not
// submitted (no availability row, or submitted_at NULL). How: Resend email
// (sendTransactional: suppression-aware and logged) plus a Slack DM when
// their Hub account is linked to Slack. Stamped into reminder_sent_at[stage]
// only after a success — copied from vehicle-form-reminders: a suppressed
// address with no Slack is stamped too (it will never deliver); any other
// failure is left for the next run. Stages: see lib/prayer-sets/reminders.

import { renderEmailShell, bodyParagraph, emphasis, escapeHtml } from "@/lib/email/shell";
import { sendTransactional } from "@/lib/email/send-transactional";
import { availabilityFormPath } from "@/lib/prayer-sets/constants";
import { dateLabel, sastDate } from "@/lib/prayer-sets/dates";
import { throwIfDbError, type Db } from "@/lib/prayer-sets/errors";
import {
  dueStage,
  manualStageKey,
  remindersEnabled,
  rotationReminderBlock,
  type ReminderRotation,
} from "@/lib/prayer-sets/reminders";
import { dmSlackUser } from "./prayer-sets-notify";

const SITE = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || "https://ffsahub.com";
const CAP = 300;

type Rotation = ReminderRotation & { id: string; name: string; start_date: string; end_date: string };

export type ReminderRunResult = {
  ok: true;
  enabled: boolean;
  rotations: { id: string; name: string; skipped?: string; sent: number; failed: number; no_contact: number }[];
  sent: number;
  failed: number;
};

function firstName(name: string | null | undefined): string {
  const t = (name ?? "").trim();
  return t ? t.split(/\s+/)[0] : "there";
}

export function reminderEmail(args: { name: string; rotation: Rotation; closingToday: boolean; formUrl: string }) {
  const closes = args.rotation.form_closes_at ? dateLabel(sastDate(args.rotation.form_closes_at)) : null;
  const subject = args.closingToday
    ? `Today: your prayer set availability for ${args.rotation.name}`
    : `Reminder: prayer set availability for ${args.rotation.name}`;
  const html = renderEmailShell({
    title: subject,
    preheader: closes ? `The availability form closes ${closes}.` : "Please fill in the availability form.",
    eyebrow: "Prayer Sets",
    heading: args.closingToday ? "The availability form closes today" : "Your availability, please",
    bodyHtml: `
      ${bodyParagraph(`Hi ${escapeHtml(firstName(args.name))}, we're planning the prayer set rotation ${emphasis(escapeHtml(args.rotation.name))} (${escapeHtml(dateLabel(args.rotation.start_date))} to ${escapeHtml(dateLabel(args.rotation.end_date))}) and haven't had your availability yet.`)}
      ${closes ? bodyParagraph(`The form closes ${emphasis(escapeHtml(closes))}. It only takes a couple of minutes.`) : ""}
    `,
    cta: { label: "Fill in the availability form", url: args.formUrl },
    siteUrl: SITE,
  });
  return { subject, html };
}

function slackText(name: string, rotation: Rotation, closingToday: boolean, formUrl: string) {
  return `${closingToday ? ":alarm_clock: Today's the last day" : ":wave: Friendly reminder"}, ${firstName(name)}: please fill in your prayer set availability for *${rotation.name}*. <${formUrl}|Open the availability form>`;
}

async function remindRotation(
  admin: Db,
  rotation: Rotation,
  now: Date,
  mode: "cron" | "manual"
): Promise<{ sent: number; failed: number; no_contact: number }> {
  const out = { sent: 0, failed: 0, no_contact: 0 };
  const { data: people, error } = await admin
    .from("prayer_set_people")
    .select("id, user_id, display_name")
    .eq("eligible", true)
    .not("user_id", "is", null)
    .limit(CAP);
  throwIfDbError(error, "Could not load the eligible list");
  const persons = (people ?? []) as { id: string; user_id: string; display_name: string }[];
  if (!persons.length) return out;

  const { data: rows, error: aErr } = await admin
    .from("prayer_set_availability")
    .select("id, person_id, submitted_at, reminder_sent_at")
    .eq("rotation_id", rotation.id);
  throwIfDbError(aErr, "Could not load availability");
  const byPerson = new Map(
    ((rows ?? []) as { id: string; person_id: string; submitted_at: string | null; reminder_sent_at: Record<string, string> | null }[]).map(
      (r) => [r.person_id, r]
    )
  );

  const pending = persons.filter((p) => !byPerson.get(p.id)?.submitted_at);
  if (!pending.length) return out;
  const { data: users } = await admin
    .from("users")
    .select("id, email, slack_user_id")
    .in("id", pending.map((p) => p.user_id));
  const userById = new Map(((users ?? []) as { id: string; email: string | null; slack_user_id: string | null }[]).map((u) => [u.id, u]));

  const formUrl = `${SITE}${availabilityFormPath(rotation.id)}`;
  const manualKey = manualStageKey(now);

  for (const p of pending) {
    const row = byPerson.get(p.id);
    const sentMap = row?.reminder_sent_at ?? {};
    let stamp: string[];
    let closingToday: boolean;
    if (mode === "manual") {
      if (sentMap[manualKey] !== undefined) continue;
      stamp = [manualKey];
      closingToday = !!rotation.form_closes_at && sastDate(rotation.form_closes_at) === sastDate(now);
    } else {
      const due = dueStage(rotation, sentMap, now);
      if (!due) continue;
      stamp = due.stamp;
      closingToday = due.send === "0";
    }

    const user = userById.get(p.user_id);
    if (!user || (!user.email && !user.slack_user_id)) {
      out.no_contact += 1;
      continue;
    }

    let emailOk = false;
    let emailSuppressed = false;
    if (user.email) {
      try {
        const { subject, html } = reminderEmail({ name: p.display_name, rotation, closingToday, formUrl });
        const res = await sendTransactional({
          to: user.email,
          subject,
          html,
          category: "prayer_set_availability_reminder",
          sourceType: "prayer_set_rotation",
          sourceId: rotation.id,
          reason: "They are on the prayer set eligible list and have not filled in the availability form",
        });
        emailOk = res.ok;
        emailSuppressed = !res.ok && res.suppressed;
      } catch {
        emailOk = false;
      }
    }
    const slackOk = user.slack_user_id
      ? await dmSlackUser(user.slack_user_id, slackText(p.display_name, rotation, closingToday, formUrl))
      : false;

    const success = emailOk || slackOk;
    // A suppressed address with no Slack will never deliver: stamp so we stop.
    const giveUp = !success && emailSuppressed && !user.slack_user_id;
    if (!success && !giveUp) {
      out.failed += 1;
      continue;
    }
    const ts = now.toISOString();
    const next = { ...sentMap, ...Object.fromEntries(stamp.map((k) => [k, ts])) };
    const { error: stampErr } = await admin.from("prayer_set_availability").upsert(
      { rotation_id: rotation.id, person_id: p.id, reminder_sent_at: next },
      { onConflict: "rotation_id,person_id" }
    );
    if (stampErr) console.error("[prayer-sets/reminders] stamp failed", stampErr.message);
    if (success) out.sent += 1;
    else out.failed += 1;
  }
  return out;
}

const ROTATION_COLUMNS =
  "id, name, start_date, end_date, status, gate_enabled, form_opens_at, form_closes_at, reminder_days_before";

/**
 * Run reminders. `rotationId` limits it to one rotation (manual trigger);
 * `mode: 'manual'` sends now (once per person per SAST day) instead of at the
 * reminder_days_before stages. Uses the service-role client.
 */
export async function runPrayerSetReminders(
  admin: Db,
  opts: { now?: Date; rotationId?: string; mode?: "cron" | "manual"; env?: NodeJS.ProcessEnv } = {}
): Promise<ReminderRunResult> {
  const now = opts.now ?? new Date();
  const result: ReminderRunResult = { ok: true, enabled: remindersEnabled(opts.env), rotations: [], sent: 0, failed: 0 };
  if (!result.enabled) return result;

  let q = admin.from("prayer_set_rotations").select(ROTATION_COLUMNS);
  q = opts.rotationId ? q.eq("id", opts.rotationId) : q.eq("status", "availability_open").eq("gate_enabled", true);
  const { data, error } = await q;
  throwIfDbError(error, "Could not load rotations");

  for (const r of (data ?? []) as Rotation[]) {
    const mode = opts.mode ?? "cron";
    const raw = rotationReminderBlock(r, now);
    // A manual "remind now" doesn't need a closing date; the cron does.
    const block = mode === "manual" && raw === "no_close_date" ? null : raw;
    if (block) {
      result.rotations.push({ id: r.id, name: r.name, skipped: block, sent: 0, failed: 0, no_contact: 0 });
      continue;
    }
    const counts = await remindRotation(admin, r, now, mode);
    result.rotations.push({ id: r.id, name: r.name, ...counts });
    result.sent += counts.sent;
    result.failed += counts.failed;
  }
  return result;
}
