// Training Department LMS Wave A — Notification hooks.
//
// Matches existing Hub notification patterns (care-notify.ts, remind-live.ts,
// send-transactional.ts):
//   - In-app notifications table rows (slack_channel: "none")
//   - Optional Slack DM (gated on SLACK_BOT_TOKEN & enableSlack, escaping & < >)
//   - Optional Email via sendTransactional (gated on isEmailConfigured & enableEmail)
//   - Respects notification_preferences.muted_modules ("training")
//   - Fail-safe: never throws so a notification error never breaks an LMS write
//   - Zero live sends when dryRun is true or env tokens are absent.

import * as slack from "@/lib/slack/client";
import { isEmailConfigured } from "@/lib/email/resend";
import { sendTransactional } from "@/lib/email/send-transactional";
import { isLms541ActiveEnrollment } from "./roster";
import type {
  DueSoonCandidate,
  DueSoonReminder,
  LmsNotificationChannelSummary,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type LmsNotificationDeps = {
  /**
   * Service-role client, created by the API route AFTER it authorized the
   * caller (or cron). Required: notifications has no INSERT policy and its
   * SELECT, plus notification_preferences SELECT, are own-row only, so a
   * session client cannot write, dedupe, or read students' mute settings.
   * src/lib/lms/** may not import the admin client (eslint allowlist).
   */
  admin?: Client;
  slackClient?: typeof slack;
  sendEmail?: typeof sendTransactional;
  isEmailReady?: () => boolean;
  slackToken?: string | undefined;
  appUrl?: string;
  enableSlack?: boolean;
  enableEmail?: boolean;
  dryRun?: boolean;
};

const DEFAULT_APP_URL = "https://ffsa-hub.vercel.app";

/** Escapes &, <, > for Slack mrkdwn payloads. */
export function escapeSlackMrkdwn(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Escapes HTML special characters for transactional emails. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function appBaseUrl(deps: LmsNotificationDeps): string {
  const raw = deps.appUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? DEFAULT_APP_URL;
  return raw.replace(/\/+$/, "");
}

function canSendSlack(deps: LmsNotificationDeps): boolean {
  if (deps.dryRun || deps.enableSlack === false) return false;
  const token = "slackToken" in deps ? deps.slackToken : process.env.SLACK_BOT_TOKEN;
  return typeof token === "string" && token.trim().length > 0;
}

function canSendEmail(deps: LmsNotificationDeps): boolean {
  if (deps.dryRun || deps.enableEmail === false) return false;
  const ready = deps.isEmailReady ?? isEmailConfigured;
  return ready();
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

// ── 1. New Assignment Published ──────────────────────────────

export type AssignmentPublishedInput = {
  assignmentId: string;
  assignmentTitle: string;
  courseId: string;
  courseTitle: string;
  programId: string;
  dueAt: string | null;
};

export function buildAssignmentPublishedMessage(
  input: AssignmentPublishedInput,
  appUrl: string
): { title: string; body: string; url: string; slackText: string; subject: string; html: string; text: string } {
  const url = `/my-schools?course=${encodeURIComponent(input.courseId)}&assignment=${encodeURIComponent(input.assignmentId)}`;
  const fullUrl = `${appUrl}${url}`;
  const dueText = input.dueAt ? ` Due: ${input.dueAt}.` : "";

  const title = `New assignment: ${input.assignmentTitle}`;
  const body = `${input.courseTitle} — a new assignment has been published.${dueText}`;

  const slackText = [
    `*New LMS Assignment:* ${escapeSlackMrkdwn(input.assignmentTitle)}`,
    `Course: ${escapeSlackMrkdwn(input.courseTitle)}${input.dueAt ? ` • Due: ${escapeSlackMrkdwn(input.dueAt)}` : ""}`,
    `<${fullUrl}|Open in FFSA Hub>`,
  ].join("\n");

  const subject = `New assignment in ${input.courseTitle}: ${input.assignmentTitle}`;
  const html = [
    `<p>A new assignment has been published in <strong>${escapeHtml(input.courseTitle)}</strong>:</p>`,
    `<p><strong>${escapeHtml(input.assignmentTitle)}</strong>${input.dueAt ? `<br/>Due: ${escapeHtml(input.dueAt)}` : ""}</p>`,
    `<p><a href="${escapeHtml(fullUrl)}">Open in FFSA Hub</a></p>`,
  ].join("");
  const text = `${body}\nOpen in FFSA Hub: ${fullUrl}`;

  return { title, body, url, slackText, subject, html, text };
}

export async function notifyAssignmentPublished(
  input: AssignmentPublishedInput,
  deps: LmsNotificationDeps = {}
): Promise<LmsNotificationChannelSummary> {
  const summary: LmsNotificationChannelSummary = {
    recipients: 0,
    skippedMuted: 0,
    skippedDuplicate: 0,
    inApp: 0,
    slack: 0,
    email: 0,
    dryRun: Boolean(deps.dryRun),
  };

  try {
    const admin = deps.admin;
    if (!admin) return summary;
    const { data: enrollments } = await admin
      .from("enrollments")
      .select("id, user_id, status, removed_at")
      .eq("program_id", input.programId)
      .is("removed_at", null);

    const recipientIds = [
      ...new Set(
        ((enrollments ?? []) as Array<{ user_id: string; status: string; removed_at: string | null }>)
          .filter((e) => isLms541ActiveEnrollment(e))
          .map((e) => e.user_id)
          .filter(Boolean)
      ),
    ];

    summary.recipients = recipientIds.length;
    if (recipientIds.length === 0) return summary;

    const [usersRes, prefsRes] = await Promise.all([
      admin
        .from("users")
        .select("id, email, slack_user_id, is_active")
        .in("id", recipientIds),
      admin
        .from("notification_preferences")
        .select("user_id, muted_modules")
        .in("user_id", recipientIds),
    ]);

    const muted = new Set(
      ((prefsRes.data ?? []) as Array<{ user_id: string; muted_modules?: string[] | null }>)
        .filter((p) => (p.muted_modules ?? []).includes("training"))
        .map((p) => p.user_id)
    );

    const activeUsers = (
      (usersRes.data ?? []) as Array<{
        id: string;
        email?: string | null;
        slack_user_id?: string | null;
        is_active?: boolean | null;
      }>
    ).filter((u) => u.is_active !== false);

    const msg = buildAssignmentPublishedMessage(input, appBaseUrl(deps));
    const sl = deps.slackClient ?? slack;
    const mail = deps.sendEmail ?? sendTransactional;
    const doSlack = canSendSlack(deps);
    const doEmail = canSendEmail(deps);

    for (const user of activeUsers) {
      if (muted.has(user.id)) {
        summary.skippedMuted += 1;
        continue;
      }

      if (deps.dryRun) {
        summary.inApp += 1;
        continue;
      }

      try {
        const { error } = await admin.from("notifications").insert({
          recipient_id: user.id,
          tier: "tier2",
          event_type: "lms_assignment_published",
          title: msg.title,
          body: msg.body,
          url: msg.url,
          slack_channel: "none",
        });
        if (!error) summary.inApp += 1;
      } catch {
        // fail-safe
      }

      if (doSlack && user.slack_user_id) {
        try {
          const open = await sl.openConversation(user.slack_user_id);
          if (open.ok && open.channel?.id) {
            const posted = await sl.postMessage({ channel: open.channel.id, text: msg.slackText });
            if (posted.ok) summary.slack += 1;
          }
        } catch {
          // fail-safe
        }
      }

      if (doEmail && user.email) {
        try {
          const res = await mail({
            to: user.email,
            subject: msg.subject,
            html: msg.html,
            text: msg.text,
            category: "lms_assignment_published",
            fromName: "FFSA Training",
            sourceType: "lms_assignment",
            sourceId: input.assignmentId,
            reason: `New assignment published in ${input.courseTitle}.`,
          });
          if (res.ok) summary.email += 1;
        } catch {
          // fail-safe
        }
      }
    }
  } catch {
    // Never throw
  }

  return summary;
}

// ── 2. Upcoming Due-Date Reminders (Pure + Idempotent Runner) ─

/** Dedupe event type stored on the in-app notification row. Independent of windowHours. */
export const LMS_DUE_SOON_EVENT = "lms_due_soon";

export function dueSoonDedupeKey(assignmentId: string, enrollmentId: string): string {
  return `lms_due_soon:${assignmentId}:${enrollmentId}`;
}

/**
 * Pure selector for students with unsubmitted assignments due within `windowHours`.
 * Dedupe key is stable per (assignment, enrollment, due-window bucket) so repeated
 * cron runs are idempotent.
 */
export function findDueSoonReminders(
  candidates: DueSoonCandidate[],
  options: {
    now?: Date;
    windowHours?: number;
    alreadySentKeys?: ReadonlySet<string>;
  } = {}
): { reminders: DueSoonReminder[]; skippedDuplicate: number } {
  const nowMs = (options.now ?? new Date()).getTime();
  const windowHours = options.windowHours ?? 24;
  const windowMs = windowHours * 3_600_000;
  const sent = options.alreadySentKeys ?? new Set<string>();

  const reminders: DueSoonReminder[] = [];
  let skippedDuplicate = 0;

  for (const c of candidates) {
    if (c.hasSubmitted) continue;
    const dueMs = Date.parse(c.dueAt);
    if (!Number.isFinite(dueMs)) continue;
    const diffMs = dueMs - nowMs;
    if (diffMs <= 0 || diffMs > windowMs) continue;

    const dedupeKey = dueSoonDedupeKey(c.assignmentId, c.enrollmentId);
    if (sent.has(dedupeKey)) {
      skippedDuplicate += 1;
      continue;
    }

    reminders.push({
      ...c,
      hoursUntilDue: round1(diffMs / 3_600_000),
      dedupeKey,
    });
  }

  reminders.sort(
    (a, b) =>
      a.dueAt.localeCompare(b.dueAt) ||
      a.assignmentId.localeCompare(b.assignmentId) ||
      a.enrollmentId.localeCompare(b.enrollmentId)
  );

  return { reminders, skippedDuplicate };
}

export function buildDueSoonMessage(
  reminder: DueSoonReminder,
  appUrl: string
): { title: string; body: string; url: string; slackText: string; subject: string; html: string; text: string } {
  const url = `/my-schools/${encodeURIComponent(reminder.enrollmentId)}?assignment=${encodeURIComponent(reminder.assignmentId)}`;
  const fullUrl = `${appUrl}${url}`;

  const title = `Assignment due soon: ${reminder.assignmentTitle}`;
  const body = `${reminder.courseTitle} — due in about ${reminder.hoursUntilDue}h (${reminder.dueAt}).`;

  const slackText = [
    `*Upcoming Assignment Due:* ${escapeSlackMrkdwn(reminder.assignmentTitle)}`,
    `Course: ${escapeSlackMrkdwn(reminder.courseTitle)} • Due in ~${reminder.hoursUntilDue}h (${escapeSlackMrkdwn(reminder.dueAt)})`,
    `<${fullUrl}|Submit in FFSA Hub>`,
  ].join("\n");

  const subject = `Reminder: "${reminder.assignmentTitle}" is due soon`;
  const html = [
    `<p>Reminder for <strong>${escapeHtml(reminder.courseTitle)}</strong>:</p>`,
    `<p><strong>${escapeHtml(reminder.assignmentTitle)}</strong> is due at ${escapeHtml(reminder.dueAt)} (in about ${reminder.hoursUntilDue} hours).</p>`,
    `<p><a href="${escapeHtml(fullUrl)}">Open in FFSA Hub</a></p>`,
  ].join("");
  const text = `${body}\nOpen in FFSA Hub: ${fullUrl}`;

  return { title, body, url, slackText, subject, html, text };
}

export async function runDueDateReminders(
  args: {
    windowHours?: number;
    now?: Date;
    alreadySentKeys?: ReadonlySet<string>;
  } = {},
  deps: LmsNotificationDeps = {}
): Promise<LmsNotificationChannelSummary & { evaluated: number; dueSoon: number }> {
  const summary: LmsNotificationChannelSummary & { evaluated: number; dueSoon: number } = {
    evaluated: 0,
    dueSoon: 0,
    recipients: 0,
    skippedMuted: 0,
    skippedDuplicate: 0,
    inApp: 0,
    slack: 0,
    email: 0,
    dryRun: Boolean(deps.dryRun),
  };

  try {
    const admin = deps.admin;
    if (!admin) return summary;
    const now = args.now ?? new Date();
    const windowHours = args.windowHours ?? 24;
    const windowEnd = new Date(now.getTime() + windowHours * 3_600_000).toISOString();

    const { data: assignmentsData } = await admin
      .from("lms_assignments")
      .select("id, course_id, title, due_at, published")
      .eq("published", true)
      .gt("due_at", now.toISOString())
      .lte("due_at", windowEnd);

    const assignments = (assignmentsData ?? []) as Array<{
      id: string;
      course_id: string;
      title: string;
      due_at: string;
    }>;
    if (assignments.length === 0) return summary;

    const courseIds = [...new Set(assignments.map((a) => a.course_id))];
    const { data: coursesData } = await admin
      .from("lms_courses")
      .select("id, program_id, title, published")
      .in("id", courseIds)
      .eq("published", true);

    const courses = (coursesData ?? []) as Array<{ id: string; program_id: string; title: string }>;
    if (courses.length === 0) return summary;

    const coursesById = new Map(courses.map((c) => [c.id, c]));
    const programIds = [...new Set(courses.map((c) => c.program_id))];
    const assignmentIds = assignments.map((a) => a.id);

    const [programsRes, enrollmentsRes, submissionsRes] = await Promise.all([
      admin.from("programs").select("id, name").in("id", programIds),
      admin
        .from("enrollments")
        .select("id, program_id, user_id, status, removed_at")
        .in("program_id", programIds)
        .is("removed_at", null),
      admin
        .from("lms_submissions")
        .select("assignment_id, enrollment_id, status")
        .in("assignment_id", assignmentIds)
        .eq("status", "submitted"),
    ]);

    const programsById = new Map(
      ((programsRes.data ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p])
    );
    const enrollments = (
      (enrollmentsRes.data ?? []) as Array<{
        id: string;
        program_id: string;
        user_id: string;
        status: string;
        removed_at: string | null;
      }>
    ).filter((e) => isLms541ActiveEnrollment(e));

    const submittedPairs = new Set(
      ((submissionsRes.data ?? []) as Array<{ assignment_id: string; enrollment_id: string }>).map(
        (s) => `${s.assignment_id}::${s.enrollment_id}`
      )
    );

    const candidates: DueSoonCandidate[] = [];
    for (const a of assignments) {
      const course = coursesById.get(a.course_id);
      if (!course) continue;
      const program = programsById.get(course.program_id);
      for (const enr of enrollments) {
        if (enr.program_id !== course.program_id) continue;
        candidates.push({
          assignmentId: a.id,
          assignmentTitle: a.title,
          courseId: course.id,
          courseTitle: course.title,
          programId: course.program_id,
          programName: program?.name ?? "Unknown school",
          enrollmentId: enr.id,
          studentUserId: enr.user_id,
          dueAt: a.due_at,
          hasSubmitted: submittedPairs.has(`${a.id}::${enr.id}`),
        });
      }
    }

    summary.evaluated = candidates.length;

    // Load previously sent due-soon notifications for idempotency unless injected
    let alreadySent = args.alreadySentKeys;
    if (!alreadySent) {
      const candidateUrls = new Set(
        candidates.map(
          (c) =>
            `/my-schools/${encodeURIComponent(c.enrollmentId)}?assignment=${encodeURIComponent(c.assignmentId)}`
        )
      );
      const { data: existingNotifs } = await admin
        .from("notifications")
        .select("recipient_id, url")
        .eq("event_type", LMS_DUE_SOON_EVENT)
        .in("url", [...candidateUrls]);
      const sentSet = new Set<string>();
      for (const row of (existingNotifs ?? []) as Array<{ recipient_id: string; url: string }>) {
        for (const c of candidates) {
          const expectedUrl = `/my-schools/${encodeURIComponent(c.enrollmentId)}?assignment=${encodeURIComponent(c.assignmentId)}`;
          if (row.recipient_id === c.studentUserId && row.url === expectedUrl) {
            sentSet.add(dueSoonDedupeKey(c.assignmentId, c.enrollmentId));
          }
        }
      }
      alreadySent = sentSet;
    }

    const { reminders, skippedDuplicate } = findDueSoonReminders(candidates, {
      now,
      windowHours,
      alreadySentKeys: alreadySent,
    });
    summary.dueSoon = reminders.length;
    summary.skippedDuplicate = skippedDuplicate;
    summary.recipients = reminders.length;
    if (reminders.length === 0) return summary;

    const userIds = [...new Set(reminders.map((r) => r.studentUserId))];
    const [usersRes, prefsRes] = await Promise.all([
      admin.from("users").select("id, email, slack_user_id, is_active").in("id", userIds),
      admin.from("notification_preferences").select("user_id, muted_modules").in("user_id", userIds),
    ]);

    const usersById = new Map(
      (
        (usersRes.data ?? []) as Array<{
          id: string;
          email?: string | null;
          slack_user_id?: string | null;
          is_active?: boolean | null;
        }>
      ).map((u) => [u.id, u])
    );
    const muted = new Set(
      ((prefsRes.data ?? []) as Array<{ user_id: string; muted_modules?: string[] | null }>)
        .filter((p) => (p.muted_modules ?? []).includes("training"))
        .map((p) => p.user_id)
    );

    const baseUrl = appBaseUrl(deps);
    const sl = deps.slackClient ?? slack;
    const mail = deps.sendEmail ?? sendTransactional;
    const doSlack = canSendSlack(deps);
    const doEmail = canSendEmail(deps);

    for (const r of reminders) {
      const user = usersById.get(r.studentUserId);
      if (!user || user.is_active === false) continue;
      if (muted.has(user.id)) {
        summary.skippedMuted += 1;
        continue;
      }

      if (deps.dryRun) {
        summary.inApp += 1;
        continue;
      }

      const msg = buildDueSoonMessage(r, baseUrl);
      try {
        const { error } = await admin.from("notifications").insert({
          recipient_id: user.id,
          tier: "tier2",
          event_type: LMS_DUE_SOON_EVENT,
          title: msg.title,
          body: msg.body,
          url: msg.url,
          slack_channel: "none",
        });
        if (!error) summary.inApp += 1;
      } catch {
        // fail-safe
      }

      if (doSlack && user.slack_user_id) {
        try {
          const open = await sl.openConversation(user.slack_user_id);
          if (open.ok && open.channel?.id) {
            const posted = await sl.postMessage({ channel: open.channel.id, text: msg.slackText });
            if (posted.ok) summary.slack += 1;
          }
        } catch {
          // fail-safe
        }
      }

      if (doEmail && user.email) {
        try {
          const res = await mail({
            to: user.email,
            subject: msg.subject,
            html: msg.html,
            text: msg.text,
            category: "lms_assignment_due_soon",
            fromName: "FFSA Training",
            sourceType: "lms_assignment",
            sourceId: r.assignmentId,
            reason: `Assignment due within ${windowHours} hours.`,
          });
          if (res.ok) summary.email += 1;
        } catch {
          // fail-safe
        }
      }
    }
  } catch {
    // Never throw
  }

  return summary;
}

// ── 3. Grade / Feedback Released ─────────────────────────────

export type GradeReleasedInput = {
  studentUserId: string;
  enrollmentId: string;
  assignmentId: string;
  assignmentTitle: string;
  courseId: string;
  courseTitle: string;
  points: number;
  maxPoints: number;
  feedback?: string | null;
};

export function buildGradeReleasedMessage(
  input: GradeReleasedInput,
  appUrl: string
): { title: string; body: string; url: string; slackText: string; subject: string; html: string; text: string } {
  const url = `/my-schools/${encodeURIComponent(input.enrollmentId)}?assignment=${encodeURIComponent(input.assignmentId)}`;
  const fullUrl = `${appUrl}${url}`;
  const score = `${input.points}/${input.maxPoints}`;
  const trimmedFeedback = input.feedback?.trim() || null;
  const feedbackSnippet =
    trimmedFeedback && trimmedFeedback.length > 240
      ? `${trimmedFeedback.slice(0, 237)}...`
      : trimmedFeedback;

  const title = `Grade released: ${input.assignmentTitle}`;
  const body = `${input.courseTitle} — score: ${score}.${feedbackSnippet ? ` Feedback: ${feedbackSnippet}` : ""}`;

  const slackLines = [
    `*Grade Released:* ${escapeSlackMrkdwn(input.assignmentTitle)}`,
    `Course: ${escapeSlackMrkdwn(input.courseTitle)} • Score: *${escapeSlackMrkdwn(score)}*`,
  ];
  if (feedbackSnippet) {
    slackLines.push(`Feedback: ${escapeSlackMrkdwn(feedbackSnippet)}`);
  }
  slackLines.push(`<${fullUrl}|View grade in FFSA Hub>`);
  const slackText = slackLines.join("\n");

  const subject = `Grade released for "${input.assignmentTitle}" (${score})`;
  const htmlParts = [
    `<p>Your grade has been released for <strong>${escapeHtml(input.assignmentTitle)}</strong> in <strong>${escapeHtml(input.courseTitle)}</strong>.</p>`,
    `<p>Score: <strong>${escapeHtml(score)}</strong></p>`,
  ];
  if (feedbackSnippet) {
    htmlParts.push(`<p>Feedback: ${escapeHtml(feedbackSnippet)}</p>`);
  }
  htmlParts.push(`<p><a href="${escapeHtml(fullUrl)}">View grade in FFSA Hub</a></p>`);
  const html = htmlParts.join("");
  const text = `${body}\nView grade in FFSA Hub: ${fullUrl}`;

  return { title, body, url, slackText, subject, html, text };
}

export async function notifyGradeReleased(
  input: GradeReleasedInput,
  deps: LmsNotificationDeps = {}
): Promise<LmsNotificationChannelSummary> {
  const summary: LmsNotificationChannelSummary = {
    recipients: 1,
    skippedMuted: 0,
    skippedDuplicate: 0,
    inApp: 0,
    slack: 0,
    email: 0,
    dryRun: Boolean(deps.dryRun),
  };

  try {
    const admin = deps.admin;
    if (!admin) return summary;
    const [userRes, prefsRes] = await Promise.all([
      admin
        .from("users")
        .select("id, email, slack_user_id, is_active")
        .eq("id", input.studentUserId)
        .maybeSingle(),
      admin
        .from("notification_preferences")
        .select("user_id, muted_modules")
        .eq("user_id", input.studentUserId)
        .maybeSingle(),
    ]);

    const user = userRes.data as
      | { id: string; email?: string | null; slack_user_id?: string | null; is_active?: boolean | null }
      | null;
    if (!user || user.is_active === false) {
      summary.recipients = 0;
      return summary;
    }

    const mutedModules = (prefsRes.data as { muted_modules?: string[] | null } | null)?.muted_modules ?? [];
    if (mutedModules.includes("training")) {
      summary.skippedMuted = 1;
      return summary;
    }

    if (deps.dryRun) {
      summary.inApp = 1;
      return summary;
    }

    const msg = buildGradeReleasedMessage(input, appBaseUrl(deps));

    try {
      const { error } = await admin.from("notifications").insert({
        recipient_id: user.id,
        tier: "tier1",
        event_type: "lms_grade_released",
        title: msg.title,
        body: msg.body,
        url: msg.url,
        slack_channel: "none",
      });
      if (!error) summary.inApp = 1;
    } catch {
      // fail-safe
    }

    if (canSendSlack(deps) && user.slack_user_id) {
      try {
        const sl = deps.slackClient ?? slack;
        const open = await sl.openConversation(user.slack_user_id);
        if (open.ok && open.channel?.id) {
          const posted = await sl.postMessage({ channel: open.channel.id, text: msg.slackText });
          if (posted.ok) summary.slack = 1;
        }
      } catch {
        // fail-safe
      }
    }

    if (canSendEmail(deps) && user.email) {
      try {
        const mail = deps.sendEmail ?? sendTransactional;
        const res = await mail({
          to: user.email,
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          category: "lms_grade_released",
          fromName: "FFSA Training",
          sourceType: "lms_assignment",
          sourceId: input.assignmentId,
          reason: `Grade released for ${input.assignmentTitle}.`,
        });
        if (res.ok) summary.email = 1;
      } catch {
        // fail-safe
      }
    }
  } catch {
    // Never throw
  }

  return summary;
}
