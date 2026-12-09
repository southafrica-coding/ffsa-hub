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
// the two by user id, then by email for applicants with no account yet.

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

type Person = { enrollment: StageKey | null; application: StageKey | null };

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
  const wanted = new Set(programIds);
  const people = new Map<string, Map<string, Person>>();
  for (const id of programIds) people.set(id, new Map());

  let anonymous = 0;
  const personFor = (programId: string, key: string | null): Person | null => {
    const program = people.get(programId);
    if (!program) return null;
    const id = key ?? `anon:${anonymous++}`;
    let person = program.get(id);
    if (!person) {
      person = { enrollment: null, application: null };
      program.set(id, person);
    }
    return person;
  };

  // An application with no user id is matched to the person's account when
  // another application in the same school carries both their email and id.
  const userByEmail = new Map<string, string>();
  for (const row of applications) {
    const email = normalisedEmail(row.applicant_email);
    if (row.user_id && email) userByEmail.set(`${row.program_id}|${email}`, row.user_id);
  }

  for (const row of applications) {
    if (!wanted.has(row.program_id)) continue;
    const email = normalisedEmail(row.applicant_email);
    const key = row.user_id
      ? `u:${row.user_id}`
      : email
        ? userByEmail.has(`${row.program_id}|${email}`)
          ? `u:${userByEmail.get(`${row.program_id}|${email}`)}`
          : `e:${email}`
        : null;
    const person = personFor(row.program_id, key);
    if (!person) continue;
    const stage = applicationStage(row.status);
    if (person.application === null || APPLICATION_RANK[stage] > APPLICATION_RANK[person.application]) {
      person.application = stage;
    }
  }

  for (const row of enrollments) {
    if (!wanted.has(row.program_id)) continue;
    // An enrolment whose account was deleted has no user to match on; it is
    // still one person on the roster.
    const person = personFor(row.program_id, row.user_id ? `u:${row.user_id}` : null);
    if (!person) continue;
    person.enrollment = enrollmentStage(row.status);
  }

  const out = new Map<string, StageCounts>();
  for (const [programId, program] of people) {
    const counts = emptyStageCounts();
    for (const person of program.values()) {
      const stage = person.enrollment ?? person.application;
      if (!stage) continue;
      counts[stage]++;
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
