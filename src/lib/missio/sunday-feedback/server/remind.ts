import "server-only";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { isMissioSundayFeedbackEnabled } from "../flags";
import { isOpenLinkEnabled } from "../open-link/flags";
import { checkOpenSunday } from "../open-link/window";
import { isFeedbackTeamKey } from "../team-key";
import { teamCopy, type SundayFeedbackTeamKind } from "../teams";
import { REMIND_COOLDOWN_MS, buildFeedbackEntries } from "./entries";
import { serviceDateLabel } from "./schedule";
import type { ReminderRow, SundayFeedbackStore } from "./store";
import { sundayFeedbackSite } from "./token";
import type { SundayFeedbackSender } from "./whatsapp";

/**
 * POST /api/missio/sunday-feedback/remind: nudge one team's lead to fill in
 * the open-link note for a Sunday. Everything the route needs lives here with
 * its effects injected (remind-live.ts supplies the real ones), so tests run
 * on mocks only: no email, no notification, no WhatsApp, no database.
 */

export type RemindChannel = "email" | "notification" | "whatsapp";
export type SkipReason =
  | "no_email"
  | "email_failed"
  | "no_hub_account"
  | "notification_failed"
  | "not_enabled"
  | "not_configured"
  | "template_unavailable"
  | "no_phone"
  | "opted_out"
  | "opt_out_unknown"
  | "send_failed";

export type RemindLead = {
  firstName: string | null;
  email: string | null;
  e164: string | null;
  /** The active Hub account matching the lead's email, if any. */
  hubUserId: string | null;
};

export type FindLeadsResult = { status: "ok"; leads: RemindLead[] } | { status: "no_plan" } | { status: "unavailable" };

export type ReminderMessage = { subject: string; text: string; html: string; title: string; link: string };

export type RemindDeps = {
  store: SundayFeedbackStore;
  /** The team's confirmed lead(s) for that Sunday, with live contacts (never stored). */
  findLeads(serviceDate: string, team: SundayFeedbackTeamKind): Promise<FindLeadsResult>;
  sendEmail(to: string, message: ReminderMessage): Promise<boolean>;
  notify(userId: string, message: ReminderMessage): Promise<boolean>;
  /** Null when WhatsApp isn't set up at all. */
  sender: SundayFeedbackSender | null;
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => Date;
};

export type RemindInput = { serviceDate: unknown; team: unknown; actorId: string | null };

export type RemindError =
  | "invalid_request"
  | "not_enabled"
  | "no_lead"
  | "already_submitted"
  | "cooldown"
  | "channel_unavailable"
  | "server_error";

export type RemindResult =
  | {
      status: 200;
      body: {
        team: SundayFeedbackTeamKind;
        remindedAt: string;
        nextAllowedAt: string;
        channels: RemindChannel[];
        skipped: { channel: RemindChannel; reason: SkipReason }[];
      };
    }
  | { status: 400 | 404 | 409 | 503 | 500; error: RemindError }
  | { status: 429; error: "cooldown"; nextAllowedAt: string };

const STATUS: Record<Exclude<RemindError, "cooldown">, 400 | 404 | 409 | 503 | 500> = {
  invalid_request: 400,
  not_enabled: 404,
  no_lead: 404,
  already_submitted: 409,
  channel_unavailable: 503,
  server_error: 500,
};

const fail = (error: Exclude<RemindError, "cooldown">): RemindResult => ({ status: STATUS[error], error });

export function openLinkUrl(serviceDate: string, env?: Readonly<Record<string, string | undefined>>): string {
  return `${sundayFeedbackSite(env)}/missio/sunday-feedback/open?sunday=${encodeURIComponent(serviceDate)}`;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function reminderMessage(input: {
  firstName: string | null;
  teamName: string;
  serviceDate: string;
  link: string;
}): ReminderMessage {
  const name = input.firstName?.trim() || "there";
  const when = serviceDateLabel(input.serviceDate);
  const title = `How did ${when} go for ${input.teamName}?`;
  const text = `Hi ${name},\n\nThe pastors would love to hear how ${when} went for ${input.teamName}. It takes about two minutes:\n${input.link}\n\nThank you for leading.`;
  const html = `<p>Hi ${escapeHtml(name)},</p><p>The pastors would love to hear how ${escapeHtml(when)} went for ${escapeHtml(input.teamName)}. It takes about two minutes.</p><p><a href="${escapeHtml(input.link)}">Share how it went</a></p><p>Thank you for leading.</p>`;
  return { subject: title, text, html, title, link: input.link };
}

export async function remindTeam(deps: RemindDeps, input: RemindInput): Promise<RemindResult> {
  const env = deps.env ?? process.env;
  // Flag first: off does nothing, reads nothing.
  if (!isOpenLinkEnabled(env)) return fail("not_enabled");
  const now = deps.now?.() ?? new Date();
  const day = checkOpenSunday(input.serviceDate, now);
  if (!day.ok || !isFeedbackTeamKey(input.team)) return fail("invalid_request");
  const serviceDate = day.sunday;
  const team = input.team;
  // Preview deployments share the production database and must never send.
  if (previewWritesDisabled(env as NodeJS.ProcessEnv)) return fail("channel_unavailable");

  try {
    const orgId = await deps.store.missioOrgId();
    if (!orgId) return fail("server_error");

    // Already answered: same rule as the read path (an invite note or an open-link note).
    const [invites, feedback, openLink, reminders] = await Promise.all([
      deps.store.listInvitesRange(orgId, serviceDate, serviceDate),
      deps.store.listFeedbackRange(orgId, serviceDate, serviceDate),
      deps.store.listOpenLinkFeedback(orgId, serviceDate, serviceDate),
      deps.store.listReminders(orgId, serviceDate, serviceDate),
    ]);
    const entries = buildFeedbackEntries({
      from: serviceDate,
      to: serviceDate,
      invites,
      feedback,
      openLink,
      personNames: new Map(),
      namesPartial: false,
    });
    const group = entries.sundays[0]?.teams.find((g) => g.teamKey === team);
    if (group?.answered) return fail("already_submitted");

    // Cooldown: any reminder row (finished or still in flight) inside the window.
    const windowStart = now.getTime() - REMIND_COOLDOWN_MS;
    const recent = (rows: readonly ReminderRow[]) =>
      rows.filter((r) => r.team_kind === team && Date.parse(r.reminded_at) > windowStart);
    const blocking = recent(reminders).sort((a, b) => b.reminded_at.localeCompare(a.reminded_at))[0];
    if (blocking) {
      return { status: 429, error: "cooldown", nextAllowedAt: new Date(Date.parse(blocking.reminded_at) + REMIND_COOLDOWN_MS).toISOString() };
    }

    const found = await deps.findLeads(serviceDate, team);
    if (found.status === "unavailable") return fail("channel_unavailable");
    if (found.status === "no_plan" || found.leads.length === 0) return fail("no_lead");
    const reachable = found.leads.filter((l) => l.email || l.hubUserId || l.e164);
    if (reachable.length === 0) return fail("no_lead");

    // Claim the slot, then check nobody else claimed it first. The loser undoes its claim.
    const remindedAt = now.toISOString();
    const claim = await deps.store.insertReminder({ orgId, serviceDate, teamKind: team, at: remindedAt, actorId: input.actorId });
    const rivals = recent(await deps.store.listReminders(orgId, serviceDate, serviceDate)).filter((r) => r.id !== claim.id);
    const earlier = rivals.filter((r) => r.reminded_at < claim.reminded_at || (r.reminded_at === claim.reminded_at && r.id < claim.id));
    if (earlier.length > 0) {
      await deps.store.deleteReminder(claim.id);
      const first = earlier.sort((a, b) => a.reminded_at.localeCompare(b.reminded_at))[0]!;
      return { status: 429, error: "cooldown", nextAllowedAt: new Date(Date.parse(first.reminded_at) + REMIND_COOLDOWN_MS).toISOString() };
    }

    const used = new Set<RemindChannel>();
    const skipped = new Map<string, { channel: RemindChannel; reason: SkipReason }>();
    const skip = (channel: RemindChannel, reason: SkipReason) => skipped.set(`${channel}:${reason}`, { channel, reason });
    const link = openLinkUrl(serviceDate, env);
    const teamName = teamCopy(team).displayName;

    // WhatsApp only when MISSIO_SUNDAY_FEEDBACK_ENABLED is "true" AND the reminder template is approved.
    let whatsapp: Awaited<ReturnType<SundayFeedbackSender["prepare"]>> | null = null;
    if (!isMissioSundayFeedbackEnabled(env)) skip("whatsapp", "not_enabled");
    else if (!deps.sender) skip("whatsapp", "not_configured");
    else {
      whatsapp = await deps.sender.prepare("remind");
      if (!whatsapp.ok) {
        skip("whatsapp", whatsapp.reason);
        whatsapp = null;
      }
    }

    for (const lead of reachable) {
      const message = reminderMessage({ firstName: lead.firstName, teamName, serviceDate, link });
      if (lead.email) {
        if (await deps.sendEmail(lead.email, message).catch(() => false)) used.add("email");
        else skip("email", "email_failed");
      } else skip("email", "no_email");
      if (lead.hubUserId) {
        if (await deps.notify(lead.hubUserId, message).catch(() => false)) used.add("notification");
        else skip("notification", "notification_failed");
      } else skip("notification", "no_hub_account");
      if (whatsapp?.ok) {
        if (!lead.e164) skip("whatsapp", "no_phone");
        else {
          const opt = await deps.sender!.optOutState(orgId, lead.e164);
          if (opt === "out") skip("whatsapp", "opted_out");
          else if (opt === "unknown") skip("whatsapp", "opt_out_unknown");
          else {
            const outcome = await whatsapp.sender
              .send(lead.e164, { firstName: lead.firstName ?? "there", teamName, dateLabel: serviceDateLabel(serviceDate), link })
              .catch(() => ({ ok: false as const }));
            if (outcome.ok) used.add("whatsapp");
            else skip("whatsapp", "send_failed");
          }
        }
      }
    }

    if (used.size === 0) {
      // Nothing reached anyone: drop the claim so a retry isn't locked out for 6 hours.
      await deps.store.deleteReminder(claim.id);
      return fail("channel_unavailable");
    }
    const channels = (["email", "notification", "whatsapp"] as const).filter((c) => used.has(c));
    await deps.store.setReminderChannels(claim.id, channels);
    return {
      status: 200,
      body: {
        team,
        remindedAt,
        nextAllowedAt: new Date(now.getTime() + REMIND_COOLDOWN_MS).toISOString(),
        channels,
        // Channels that did send are not "skipped" just because a second lead lacked a contact.
        skipped: [...skipped.values()].filter((s) => !used.has(s.channel)),
      },
    };
  } catch (error) {
    console.error("[missio-sunday-feedback] remind failed", error instanceof Error ? error.name : "unknown");
    return fail("server_error");
  }
}
