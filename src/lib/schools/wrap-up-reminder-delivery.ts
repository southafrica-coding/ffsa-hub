import { findDueSchools, noticeKind, reminderHtml, reminderSlackBlocks, reminderSubject, reminderText, wrapUpUrl, type DueSchool, type ReminderKind } from "@/lib/schools/wrap-up-reminder";

export type LeaderRecipient = {
  id: string;
  email: string | null;
  slack_user_id: string | null;
};

export type NoticeRecord = {
  program_id: string;
  recipient_id: string;
  kind: ReminderKind;
  sent_at: string;
};

export type NoticeStore = {
  noticesFor: (programId: string) => Promise<NoticeRecord[]>;
  claim: (programId: string, recipientId: string, kind: ReminderKind, sentAt: string) => Promise<boolean>;
  unclaim: (programId: string, recipientId: string, kind: ReminderKind) => Promise<void>;
  stamp: (
    programId: string,
    recipientId: string,
    kind: ReminderKind,
    slackTs: string | null
  ) => Promise<void>;
};

export type ReminderSender = {
  email?: (
    to: string,
    subject: string,
    html: string,
    text: string
  ) => Promise<{ error?: unknown } | void>;
  slack: (
    slackUserId: string,
    text: string,
    blocks: unknown[]
  ) => Promise<{ ok: boolean; ts?: string; error?: string }>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export async function collectDueWrapUps(admin: Admin, today: string): Promise<DueSchool[]> {
  const db = admin as Admin;
  const { data: programs, error } = await db
    .from("programs")
    .select("id, name, wrapped_up_at")
    .eq("status", "active");
  if (error) throw new Error(error.message);
  const list = (programs ?? []) as Array<{ id: string; name: string; wrapped_up_at: string | null }>;
  if (list.length === 0) return [];
  const ids = list.map((p) => p.id);

  const { data: courses } = await db
    .from("billing_courses")
    .select("program_id, end_date, status")
    .in("program_id", ids);

  const { data: enrols } = await db
    .from("enrollments")
    .select("program_id, status, removed_at")
    .in("program_id", ids)
    .eq("status", "arrived")
    .is("removed_at", null);

  const courseByProgram = new Map<string, Array<{ end_date: string | null; status?: string | null }>>();
  for (const c of (courses ?? []) as Array<{ program_id: string; end_date: string | null; status: string }>) {
    const arr = courseByProgram.get(c.program_id) ?? [];
    arr.push(c);
    courseByProgram.set(c.program_id, arr);
  }
  const arrived = new Map<string, number>();
  for (const e of (enrols ?? []) as Array<{ program_id: string }>) {
    arrived.set(e.program_id, (arrived.get(e.program_id) ?? 0) + 1);
  }

  return findDueSchools({
    today,
    programs: list.map((p) => ({
      id: p.id,
      name: p.name,
      wrapped_up_at: p.wrapped_up_at,
      courses: courseByProgram.get(p.id) ?? [],
      arrivedCount: arrived.get(p.id) ?? 0,
    })),
  });
}

/**
 * Recipients are this program's leaders (program_leaders). The school_leader
 * role is granted alongside those rows and is not itself a recipient list —
 * it must not DM leaders of other schools.
 */
export async function leaderRecipients(admin: Admin, programId: string): Promise<LeaderRecipient[]> {
  const db = admin as Admin;
  const { data: leaders } = await db
    .from("program_leaders")
    .select("user_id")
    .eq("program_id", programId);
  const ids = [
    ...new Set(
      ((leaders ?? []) as Array<{ user_id: string | null }>)
        .map((r) => r.user_id)
        .filter((id): id is string => !!id)
    ),
  ];
  if (ids.length === 0) return [];
  const { data: users } = await db
    .from("users")
    .select("id, email, slack_user_id")
    .in("id", ids);
  return (users ?? []) as LeaderRecipient[];
}

export function supabaseNoticeStore(admin: Admin): NoticeStore {
  const db = admin as Admin;
  return {
    async noticesFor(programId) {
      const { data, error } = await db
        .from("school_wrap_up_notices")
        .select("program_id, recipient_id, kind, sent_at")
        .eq("program_id", programId);
      if (error) throw new Error(error.message);
      return (data ?? []) as NoticeRecord[];
    },
    async claim(programId, recipientId, kind, sentAt) {
      const { error } = await db.from("school_wrap_up_notices").insert({
        program_id: programId,
        recipient_id: recipientId,
        kind,
        sent_at: sentAt,
      });
      if (!error) return true;
      if (error.code === "23505") return false;
      throw new Error(error.message);
    },
    async unclaim(programId, recipientId, kind) {
      const { error } = await db
        .from("school_wrap_up_notices")
        .delete()
        .eq("program_id", programId)
        .eq("recipient_id", recipientId)
        .eq("kind", kind);
      if (error) throw new Error(error.message);
    },
    async stamp(programId, recipientId, kind, slackTs) {
      const { error } = await db
        .from("school_wrap_up_notices")
        .update({ slack_message_ts: slackTs })
        .eq("program_id", programId)
        .eq("recipient_id", recipientId)
        .eq("kind", kind);
      if (error) throw new Error(error.message);
    },
  };
}

export function memoryNoticeStore(initial: NoticeRecord[] = []): NoticeStore {
  const rows = [...initial];
  return {
    async noticesFor(programId) {
      return rows.filter((r) => r.program_id === programId);
    },
    async claim(programId, recipientId, kind, sentAt) {
      if (rows.some((r) => r.program_id === programId && r.recipient_id === recipientId && r.kind === kind)) {
        return false;
      }
      rows.push({
        program_id: programId,
        recipient_id: recipientId,
        kind,
        sent_at: sentAt,
      });
      return true;
    },
    async unclaim(programId, recipientId, kind) {
      const i = rows.findIndex(
        (r) => r.program_id === programId && r.recipient_id === recipientId && r.kind === kind
      );
      if (i >= 0) rows.splice(i, 1);
    },
    async stamp() {
      // sent_at is recorded at claim time in the in-memory store
    },
  };
}

export async function deliverNotices(input: {
  schools: DueSchool[];
  today: string;
  recipientsFor: (programId: string) => Promise<LeaderRecipient[]>;
  store: NoticeStore;
  sender: ReminderSender;
  sendEmail?: boolean;
}): Promise<{ schools: number; slacks: number; emails: number; skipped: number; failed: number }> {
  let slacks = 0;
  let emails = 0;
  let skipped = 0;
  let failed = 0;
  const seenSlack = new Set<string>();

  for (const school of input.schools) {
    const url = wrapUpUrl(school.programId);
    const people = await input.recipientsFor(school.programId);
    const notices = await input.store.noticesFor(school.programId);

    for (const person of people) {
      const slackId = person.slack_user_id?.trim() || null;
      if (!slackId) {
        skipped += 1;
        continue;
      }
      const dueSentAt =
        notices.find((n) => n.recipient_id === person.id && n.kind === "due")?.sent_at ?? null;
      const followUpSentAt =
        notices.find((n) => n.recipient_id === person.id && n.kind === "follow_up")?.sent_at ?? null;
      const kind = noticeKind({
        today: input.today,
        endDate: school.endDate,
        wrappedUpAt: null,
        arrivedCount: school.arrivedCount,
        dueSentAt,
        followUpSentAt,
      });
      if (!kind) {
        skipped += 1;
        continue;
      }

      const dedupeKey = `${slackId}:${school.programId}:${kind}`;
      if (seenSlack.has(dedupeKey)) {
        skipped += 1;
        continue;
      }

      const claimed = await input.store.claim(school.programId, person.id, kind, `${input.today}T12:00:00.000+02:00`);
      if (!claimed) {
        skipped += 1;
        continue;
      }
      seenSlack.add(dedupeKey);

      const payload = { ...school, wrapUpUrl: url, kind };
      const text = reminderText(payload);
      const blocks = reminderSlackBlocks(payload);

      let result: { ok: boolean; ts?: string; error?: string };
      try {
        result = await input.sender.slack(slackId, text, blocks);
      } catch (err) {
        result = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      if (!result.ok) {
        await input.store.unclaim(school.programId, person.id, kind);
        seenSlack.delete(dedupeKey);
        failed += 1;
        continue;
      }
      await input.store.stamp(school.programId, person.id, kind, result.ts ?? null);
      slacks += 1;

      // Email is optional and off on the live cron (Slack-only). If a
      // caller turns it on, a thrown error or a Resend {error} must not
      // abort later leaders — the Slack DM has already been claimed.
      if (input.sendEmail && input.sender.email) {
        const address = person.email?.trim().toLowerCase();
        if (address) {
          try {
            const sent = await input.sender.email(
              address,
              reminderSubject(school.programName, kind),
              reminderHtml(payload),
              text
            );
            if (sent && typeof sent === "object" && sent.error) {
              /* leave emails uncounted; continue the run */
            } else {
              emails += 1;
            }
          } catch {
            /* same: do not fail the rest of the run */
          }
        }
      }
    }
  }

  return { schools: input.schools.length, slacks, emails, skipped, failed };
}

