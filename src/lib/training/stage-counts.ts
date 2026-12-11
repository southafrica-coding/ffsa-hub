// One definition of the training numbers.
//
// Every place that shows "how many people are applied / accepted / enrolled"
// goes through this file, so the numbers on the school cards, the dashboard
// and the school pages can never disagree.
//
// The stages are a person's CURRENT status in one school, and they are
// mutually exclusive: each person counts in exactly one bucket, so the buckets
// always add up to the total.
//
//   applied    submitted, nobody has decided yet (references, interview,
//              changes requested and resubmitted all still count as applied)
//   waitlisted decided: waitlisted
//   accepted   accepted, and not enrolled yet
//   enrolled   arrived (this includes people who then graduated or finished
//              without graduating; they enrolled and were here)
//   declined   application rejected
//   withdrawn  application cancelled
//   left       was enrolled and then was dismissed or decided to leave
//   other      a status this file does not know yet, so nobody drops out of
//              the total silently
//
// Two tables hold the facts: application_responses (the application) and
// enrollments (the roster). An enrolment is further along than its
// application, so when a person has a live enrolment the enrolment decides
// the bucket. Without one, the application does. A person is matched across
// the two by user id, then by email. An application with no user id (a public
// applicant) is matched by email to the account behind an enrolment
// (enrollments.user_id -> users.email, or enrollments.person_email once the
// account is deleted, migration 207). Emails are compared trimmed and
// lower-cased.

export const STAGE_KEYS = [
  "applied",
  "waitlisted",
  "accepted",
  "enrolled",
  "declined",
  "withdrawn",
  "left",
  "other",
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

export type StageCounts = Record<StageKey, number> & { total: number };

/** Words the UI uses for each bucket. */
export const STAGE_LABELS: Record<StageKey, string> = {
  applied: "Applied",
  waitlisted: "Waitlisted",
  accepted: "Accepted",
  enrolled: "Enrolled",
  declined: "Declined",
  withdrawn: "Withdrawn",
  left: "Left",
  other: "Other",
};

/** Application statuses that mean "no decision yet". */
export const APPLIED_APPLICATION_STATUSES = [
  "submitted",
  "waiting_for_references",
  "references_received",
  "interview_scheduled",
  "changes_requested",
  "resubmitted",
] as const;

/** Enrolment statuses that mean the person arrived (enrolled), including after the school ended. */
export const ENROLLED_ENROLLMENT_STATUSES = ["arrived", "graduated", "did_not_graduate"] as const;

/** Enrolment statuses for someone who was enrolled and is no longer here. */
export const LEFT_ENROLLMENT_STATUSES = ["dismissed", "decided_to_leave"] as const;

const APPLIED = new Set<string>(APPLIED_APPLICATION_STATUSES);
const ENROLLED = new Set<string>(ENROLLED_ENROLLMENT_STATUSES);
const LEFT = new Set<string>(LEFT_ENROLLMENT_STATUSES);

export type StageApplicationRow = {
  program_id: string;
  status: string;
  user_id?: string | null;
  applicant_email?: string | null;
};

export type StageEnrollmentRow = {
  program_id: string;
  status: string;
  user_id?: string | null;
  /** Kept on the enrolment when the account is deleted (migration 207). */
  person_email?: string | null;
  /** The enrolled user's account email, so a public application with no user id can be matched to them. */
  user_email?: string | null;
};

export function emptyStageCounts(): StageCounts {
  return {
    applied: 0,
    waitlisted: 0,
    accepted: 0,
    enrolled: 0,
    declined: 0,
    withdrawn: 0,
    left: 0,
    other: 0,
    total: 0,
  };
}

/** The bucket for an application that has no enrolment. */
export function applicationStage(status: string): StageKey {
  if (APPLIED.has(status)) return "applied";
  if (status === "accepted") return "accepted";
  if (status === "waitlisted") return "waitlisted";
  if (status === "rejected") return "declined";
  if (status === "cancelled") return "withdrawn";
  return "other";
}

/** The bucket for a live enrolment. Waiting for arrival is accepted, not yet enrolled. */
export function enrollmentStage(status: string): StageKey {
  if (status === "waiting_for_arrival") return "accepted";
  if (ENROLLED.has(status)) return "enrolled";
  if (LEFT.has(status)) return "left";
  return "other";
}

// When one person has several application rows, the furthest-along one wins.
const APPLICATION_RANK: Record<StageKey, number> = {
  accepted: 6,
  applied: 5,
  waitlisted: 4,
  declined: 3,
  withdrawn: 2,
  other: 1,
  enrolled: 0,
  left: 0,
};

function normalisedEmail(email: string | null | undefined): string | null {
  const trimmed = email?.trim().toLowerCase();
  return trimmed ? trimmed : null;
}

/** One person in one school, with the rows that make them up. */
export type StagePerson<
  A extends StageApplicationRow = StageApplicationRow,
  E extends StageEnrollmentRow = StageEnrollmentRow,
> = {
  /** Stable within one program: `u:<user id>`, `e:<email>` or `anon:<n>`. */
  key: string;
  stage: StageKey;
  userId: string | null;
  /** Every live application row for this person (any status), in input order. */
  applications: A[];
  /** The live enrolment row, if any. */
  enrollment: E | null;
};

/**
 * The people in each program, each in exactly one stage. Rows for programs not
 * in `programIds` are ignored, and every listed program gets an entry (empty if
 * nobody). Pass only live rows: soft-removed applications and enrolments are
 * not people on the school.
 */
export function resolveStagePeople<
  A extends StageApplicationRow,
  E extends StageEnrollmentRow,
>(
  applications: readonly A[],
  enrollments: readonly E[],
  programIds: readonly string[]
): Map<string, StagePerson<A, E>[]> {
  const wanted = new Set(programIds);
  type Draft = {
    key: string;
    userId: string | null;
    applications: A[];
    enrollment: E | null;
    applicationStage: StageKey | null;
    enrollmentStage: StageKey | null;
  };
  const people = new Map<string, Map<string, Draft>>();
  for (const id of programIds) people.set(id, new Map());

  let anonymous = 0;
  const draftFor = (programId: string, key: string | null, userId: string | null): Draft | null => {
    const program = people.get(programId);
    if (!program) return null;
    const id = key ?? `anon:${anonymous++}`;
    let draft = program.get(id);
    if (!draft) {
      draft = { key: id, userId, applications: [], enrollment: null, applicationStage: null, enrollmentStage: null };
      program.set(id, draft);
    }
    return draft;
  };

  // Which account an email belongs to, per school. Learnt from an application
  // that carries both its email and user id, and from the enrolled user's own
  // account email or the email kept on the enrolment. First one wins.
  const userByEmail = new Map<string, string>();
  const learn = (programId: string, email: string | null | undefined, userId: string | null | undefined) => {
    const e = normalisedEmail(email);
    if (!userId || !e) return;
    const k = `${programId}|${e}`;
    if (!userByEmail.has(k)) userByEmail.set(k, userId);
  };
  for (const row of applications) learn(row.program_id, row.applicant_email, row.user_id);
  for (const row of enrollments) {
    learn(row.program_id, row.user_email, row.user_id);
    learn(row.program_id, row.person_email, row.user_id);
  }
  const keyFor = (programId: string, userId: string | null | undefined, emails: Array<string | null | undefined>) => {
    if (userId) return { key: `u:${userId}`, userId };
    for (const raw of emails) {
      const email = normalisedEmail(raw);
      if (!email) continue;
      const linked = userByEmail.get(`${programId}|${email}`);
      return linked ? { key: `u:${linked}`, userId: linked } : { key: `e:${email}`, userId: null };
    }
    return { key: null, userId: null };
  };

  for (const row of applications) {
    if (!wanted.has(row.program_id)) continue;
    const { key, userId } = keyFor(row.program_id, row.user_id, [row.applicant_email]);
    const person = draftFor(row.program_id, key, userId);
    if (!person) continue;
    person.applications.push(row);
    const stage = applicationStage(row.status);
    if (person.applicationStage === null || APPLICATION_RANK[stage] > APPLICATION_RANK[person.applicationStage]) {
      person.applicationStage = stage;
    }
  }

  for (const row of enrollments) {
    if (!wanted.has(row.program_id)) continue;
    // An enrolment whose account was deleted has no user id; its own email
    // (person_email) still ties it to the person's application. With neither
    // it is still one person on the roster.
    const { key, userId } = keyFor(row.program_id, row.user_id, [row.user_email, row.person_email]);
    const person = draftFor(row.program_id, key, userId);
    if (!person) continue;
    person.enrollment = row;
    person.enrollmentStage = enrollmentStage(row.status);
  }

  const out = new Map<string, StagePerson<A, E>[]>();
  for (const [programId, program] of people) {
    const list: StagePerson<A, E>[] = [];
    for (const d of program.values()) {
      const stage = d.enrollmentStage ?? d.applicationStage;
      if (!stage) continue;
      list.push({ key: d.key, stage, userId: d.userId, applications: d.applications, enrollment: d.enrollment });
    }
    out.set(programId, list);
  }
  return out;
}

/**
 * Count people per program. Rows for programs not in `programIds` are
 * ignored, and every listed program gets an entry (all zeros if empty).
 * Pass only live rows: soft-removed applications and enrolments are not people
 * on the school.
 */
export function countStagesByProgram(
  applications: readonly StageApplicationRow[],
  enrollments: readonly StageEnrollmentRow[],
  programIds: readonly string[]
): Map<string, StageCounts> {
  const out = new Map<string, StageCounts>();
  for (const [programId, list] of resolveStagePeople(applications, enrollments, programIds)) {
    const counts = emptyStageCounts();
    for (const person of list) {
      counts[person.stage]++;
      counts.total++;
    }
    out.set(programId, counts);
  }
  return out;
}

/** Same counting for one program (or one set of rows treated as one school). */
export function countStages(
  applications: readonly StageApplicationRow[],
  enrollments: readonly StageEnrollmentRow[]
): StageCounts {
  const programId = "all";
  const result = countStagesByProgram(
    applications.map((row) => ({ ...row, program_id: programId })),
    enrollments.map((row) => ({ ...row, program_id: programId })),
    [programId]
  );
  return result.get(programId) ?? emptyStageCounts();
}

/** Sum several programs. The total stays the sum of the buckets. */
export function addStageCounts(counts: Iterable<StageCounts>): StageCounts {
  const sum = emptyStageCounts();
  for (const c of counts) {
    for (const key of STAGE_KEYS) sum[key] += c[key];
    sum.total += c.total;
  }
  return sum;
}

/** People who were accepted at some point: accepted now, enrolled, or enrolled and since left. */
export function everAccepted(c: StageCounts): number {
  return c.accepted + c.enrolled + c.left;
}

/** Accepted / (accepted + declined), decided applications only. Null with no decisions. */
export function acceptanceRate(c: StageCounts): number | null {
  const accepted = everAccepted(c);
  const decided = accepted + c.declined;
  return decided > 0 ? Math.round((accepted / decided) * 100) : null;
}

/** Enrolled / everyone who was accepted. Null when nobody was accepted. */
export function enrollmentRate(c: StageCounts): number | null {
  const accepted = everAccepted(c);
  return accepted > 0 ? Math.round((c.enrolled / accepted) * 100) : null;
}
