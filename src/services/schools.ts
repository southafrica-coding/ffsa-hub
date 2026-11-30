import { applicantEmailIlikePattern } from "@/lib/applications/applicant-identity";
import {
  REFERENCE_REQUEST_COLUMN_LIST,
  REFERENCE_REQUEST_WITH_SLOT,
} from "@/lib/references/reference-request-columns";
import {
  isSelfReferee,
  loadApplicantEmails,
  SELF_REFEREE_MESSAGE,
} from "@/lib/references/self-referee";
import { redactInterviewNotesForViewer } from "@/lib/schools/interview-review-form";
import {
  copyApplicationAssigneeToEnrollment,
  type StaffAssignment,
} from "@/lib/schools/staff-assignment-sync";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

// ────────────────────────────────────────────────────────────
// PROGRAMS
// ────────────────────────────────────────────────────────────

export async function getPrograms(
  supabase: Client,
  options?: { status?: string; search?: string }
) {
  let query = supabase
    .from("programs")
    // Count courses from billing_courses — the table the UI actually manages
    // as "courses" (the academic `courses` table is effectively unused).
    .select("*, billing_courses(id)", { count: "exact" })
    .order("created_at", { ascending: false });

  if (options?.status) {
    query = query.eq("status", options.status);
  }

  if (options?.search) {
    const term = `%${options.search}%`;
    query = query.or(`name.ilike.${term},code.ilike.${term}`);
  }

  return query;
}

export async function getProgramById(supabase: Client, id: string) {
  return supabase
    .from("programs")
    // `courses` aliases billing_courses: Training owns course structure and
    // that is the table its Courses tab writes through (migration 179).
    .select("*, courses:billing_courses(*)")
    .eq("id", id)
    .order("sequence", { referencedTable: "courses", ascending: true })
    .single();
}

export async function createProgram(supabase: Client, data: {
  name: string;
  code: string;
  description?: string | null;
  credit_hours?: number;
  created_by: string;
}) {
  return supabase.from("programs").insert(data).select().single();
}

export async function updateProgram(
  supabase: Client,
  id: string,
  data: {
    name?: string;
    code?: string;
    description?: string | null;
    credit_hours?: number;
    status?: string;
    application_open?: boolean;
    application_deadline?: string | null;
    acceptance_email_subject?: string | null;
    acceptance_email_body?: string | null;
    setup_invite_date?: string | null;
  }
) {
  return supabase.from("programs").update(data).eq("id", id).select().single();
}

export async function archiveProgram(supabase: Client, id: string) {
  return supabase
    .from("programs")
    .update({ status: "archived" })
    .eq("id", id)
    .select()
    .single();
}

export async function restoreProgram(supabase: Client, id: string) {
  return supabase
    .from("programs")
    .update({ status: "active" })
    .eq("id", id)
    .select()
    .single();
}

export async function deleteProgram(supabase: Client, id: string) {
  return supabase.from("programs").delete().eq("id", id);
}

// ────────────────────────────────────────────────────────────
// COURSES
// ────────────────────────────────────────────────────────────

export async function getCoursesByProgram(supabase: Client, programId: string) {
  return supabase
    .from("courses")
    .select("*")
    .eq("program_id", programId)
    .order("sort_order", { ascending: true });
}

export async function createCourse(supabase: Client, data: {
  program_id: string;
  name: string;
  code: string;
  description?: string | null;
  credit_hours?: number;
  sort_order?: number;
}) {
  return supabase.from("courses").insert(data).select().single();
}

export async function updateCourse(
  supabase: Client,
  id: string,
  data: { name?: string; code?: string; description?: string | null; credit_hours?: number; sort_order?: number }
) {
  return supabase.from("courses").update(data).eq("id", id).select().single();
}

export async function deleteCourse(supabase: Client, id: string) {
  return supabase.from("courses").delete().eq("id", id);
}

// ────────────────────────────────────────────────────────────
// ENROLLMENTS
// ────────────────────────────────────────────────────────────

export async function getEnrollmentsByProgram(supabase: Client, programId: string) {
  return supabase
    .from("enrollments")
    .select(
      // `nationality` feeds the roster’s FROM column (frame 14a). It is the
      // country-name dropdown value, not an adjective — see migration 115.
      // `enrollment_segments` is the track-of-record (migration 221):
      // empty for every ordinary program, one-or-more rows for a school
      // split into segments (FFX) — a null billing_course_id means
      // whole-program.
      "*, users!enrollments_user_id_fkey(id, first_name, last_name, preferred_name, email, nationality), assigned_staff:users!enrollments_assigned_staff_id_fkey(id, first_name, last_name, preferred_name, email), enrollment_segments(billing_course_id, billing_courses(code, name))"
    )
    .eq("program_id", programId)
    .order("enrolled_at", { ascending: false });
}

// Full-PII roster for a program, used by the CSV export. Selects the extra
// student columns (phone, DOB, emergency contact, …) that getEnrollmentsByProgram
// deliberately omits. Call this with the service-role admin client — under RLS
// the embedded users join returns null for anyone but an admin (the same
// limitation hydrateUserIdentities works around on the roster page).
export async function getEnrollmentsWithPiiByProgram(
  supabase: Client,
  programId: string
) {
  return supabase
    .from("enrollments")
    .select(
      "id, user_id, status, enrolled_at, removed_at, notes, assigned_staff_id, " +
        "users!enrollments_user_id_fkey(id, first_name, last_name, preferred_name, email, phone, date_of_birth, gender, nationality, emergency_contact_name, emergency_contact_phone, emergency_contact_relationship), " +
        "assigned_staff:users!enrollments_assigned_staff_id_fkey(id, first_name, last_name, preferred_name)"
    )
    .eq("program_id", programId)
    .order("enrolled_at", { ascending: false });
}

export async function getEnrollmentsByUser(supabase: Client, userId: string) {
  return supabase
    .from("enrollments")
    .select(
      "*, programs(*), assigned_staff:users!enrollments_assigned_staff_id_fkey(id, first_name, last_name, preferred_name, email)"
    )
    .eq("user_id", userId)
    .is("removed_at", null)
    .order("enrolled_at", { ascending: false });
}

/**
 * Every current (non-removed) enrollment across all students, joined to its
 * program name. Used to derive each student's school-scoped job title on the
 * Users list. Returned most-recent-first so callers keep the first row per
 * user as their current school.
 */
export async function listActiveEnrollmentSchools(supabase: Client) {
  return supabase
    .from("enrollments")
    .select("user_id, programs(name), enrolled_at")
    .is("removed_at", null)
    .order("enrolled_at", { ascending: false });
}

/** Roster enrolments that are either waiting to arrive or arrived — the
 *  Users page derives "Not arrived yet" from these. */
export async function listArrivalEnrollments(supabase: Client) {
  return supabase
    .from("enrollments")
    .select("user_id, status, program_id, programs(name)")
    .is("removed_at", null)
    .in("status", ["waiting_for_arrival", "arrived"]);
}

/** Every dated course run, for working out when each program starts. */
export async function listCourseStartDates(supabase: Client) {
  return supabase
    .from("billing_courses")
    .select("program_id, start_date")
    .not("start_date", "is", null);
}

export async function getEnrollmentById(supabase: Client, id: string) {
  return supabase
    .from("enrollments")
    .select("*, programs(*, courses:billing_courses(*)), users!enrollments_user_id_fkey(id, first_name, last_name, preferred_name, email, date_of_birth, nationality)")
    .eq("id", id)
    .single();
}

export async function createEnrollment(supabase: Client, data: {
  user_id: string;
  program_id: string;
  enrolled_by?: string;
  notes?: string | null;
}) {
  const result = await supabase.from("enrollments").insert(data).select().single();
  // If the student was previously deactivated (e.g. returned after a break),
  // restore their access now that they have an active enrolment.
  if (!result.error && data.user_id) {
    const { createAdminClient } = await import("@/lib/supabase/admin");
    await createAdminClient()
      .from("users")
      .update({ is_active: true })
      .eq("id", data.user_id)
      .eq("is_active", false);
  }
  return result;
}

export async function updateEnrollmentStatus(
  supabase: Client,
  id: string,
  status: string,
  completedAt?: string | null
) {
  const data: Record<string, unknown> = { status };
  if (
    status === "graduated" ||
    status === "completed" ||
    status === "decided_to_leave" ||
    status === "did_not_graduate"
  ) {
    data.completed_at = completedAt ?? new Date().toISOString();
  }
  return supabase.from("enrollments").update(data).eq("id", id).select().single();
}

export type WrapUpSchoolResult =
  | { ok: true; updated: number; completedAt: string }
  | { ok: false; status: 400 | 409 | 500; error: string };

/**
 * Record outcomes for every student who arrived, and stamp the school as
 * wrapped up, in one transaction (migration 430 wrap_up_school RPC).
 * Call with the service-role client after the manage-program gate has passed.
 */
export async function wrapUpSchool(
  supabase: Client,
  input: {
    programId: string;
    outcomes: Array<{ id: string; status: string }>;
    completedAt: string;
    wrappedUpBy: string;
  }
): Promise<WrapUpSchoolResult> {
  const { data, error } = await supabase.rpc("wrap_up_school", {
    p_program_id: input.programId,
    p_outcomes: input.outcomes,
    p_completed_at: input.completedAt,
    p_wrapped_up_by: input.wrappedUpBy,
  });
  if (error) {
    const msg = String(error.message ?? "");
    if (msg.includes("already_wrapped_up")) {
      return { ok: false, status: 409, error: "This school has already been wrapped up." };
    }
    if (msg.includes("school_has_not_ended")) {
      return { ok: false, status: 400, error: "This school has not ended yet." };
    }
    if (
      msg.includes("invalid_outcomes") ||
      msg.includes("invalid_status") ||
      msg.includes("outcomes_must_cover_arrived") ||
      msg.includes("invalid_enrollment") ||
      msg.includes("program_not_found")
    ) {
      return {
        ok: false,
        status: 400,
        error: "Outcomes must include every student who arrived, and only those students.",
      };
    }
    return { ok: false, status: 500, error: msg || "Failed to wrap up this school." };
  }
  const updated = typeof data?.updated === "number" ? data.updated : input.outcomes.length;
  return { ok: true, updated, completedAt: input.completedAt };
}

/**
 * Record (or clear) the arrival-day health-insurance check on an enrollment.
 * `verified: true` stamps who/when; `verified: false` clears both columns.
 * This is the physical on-arrival check — distinct from the auto-computed
 * validity of the policy the student entered on their profile.
 */
export async function setEnrollmentInsuranceVerified(
  supabase: Client,
  id: string,
  verifiedBy: string | null
) {
  const data = verifiedBy
    ? { insurance_verified_at: new Date().toISOString(), insurance_verified_by: verifiedBy }
    : { insurance_verified_at: null, insurance_verified_by: null };
  return supabase.from("enrollments").update(data).eq("id", id).select().single();
}

/**
 * Reversibly remove (or restore) an enrollment. A removed enrollment keeps
 * its status/grades/fees and simply drops off the active roster — pass
 * `removedBy: null` to restore it.
 */
export async function setEnrollmentRemoved(
  supabase: Client,
  id: string,
  removedBy: string | null
) {
  const data = removedBy
    ? { removed_at: new Date().toISOString(), removed_by: removedBy }
    : { removed_at: null, removed_by: null };
  return supabase.from("enrollments").update(data).eq("id", id).select().single();
}

/**
 * Permanently delete an enrollment. Grades, student_fees and
 * student_billing_plans cascade (see their ON DELETE CASCADE FKs); the
 * student's user account is untouched.
 */
export async function deleteEnrollment(supabase: Client, id: string) {
  return supabase.from("enrollments").delete().eq("id", id);
}

/**
 * Soft-remove the enrollment a person holds on one program, if they have a
 * live one. Used when their application is cancelled/rejected: the enrollment
 * was created at accept-time and would otherwise linger on the roster and in
 * every headcount (see the PUT handler in api/schools/applications/responses).
 *
 * Returns the enrollment id that was removed, or null if there was nothing
 * live to remove. Call with the service-role client — the caller is updating
 * an application, not necessarily holding enrollment-write RLS.
 */
export async function removeEnrollmentForApplicant(
  supabase: Client,
  userId: string,
  programId: string,
  removedBy: string
): Promise<string | null> {
  const { data: existing } = await supabase
    .from("enrollments")
    .select("id, removed_at, status")
    .eq("user_id", userId)
    .eq("program_id", programId)
    .maybeSingle();

  if (!existing || existing.removed_at) return null;
  // Pre-arrival only. Someone who actually turned up has a real history on the
  // roster — if they leave, that is `decided_to_leave` / `dismissed`, not a
  // removal — so a late status change on their application never erases them.
  if (existing.status !== "waiting_for_arrival") return null;

  const { error } = await setEnrollmentRemoved(supabase, existing.id, removedBy);
  if (error) {
    console.error(
      "[schools] failed to remove enrollment for cancelled applicant:",
      error.message
    );
    return null;
  }
  return existing.id as string;
}

/**
 * The mirror image of removeEnrollmentForApplicant: make sure an accepted
 * applicant actually holds a live enrollment on the program.
 *
 * Accepting from the Applicants list only ever set the application status, so
 * a student accepted that way never got an enrollment row — and the Arrival
 * tab, the roster and every headcount are built from enrollments, not from
 * applications. They were accepted and invisible. (The dedicated Accept route
 * has always created the row; only this path was missing it.)
 *
 * A public application carries no user_id, so we resolve the account by email
 * first — case-insensitively, because a self-registered address rarely matches
 * the typed one exactly — and link the application to it. If there is still no
 * account we stop and write nothing: creating one means invites and acceptance
 * emails, which is the Accept route's job. Callers must not persist
 * status = accepted when the outcome is no_account.
 *
 * Returns { enrollmentId, outcome } so the caller can tell the difference
 * between "already fine", "created", "restored", "no account to enrol" and
 * "the enrolment write failed". A database error is enroll_failed, never
 * no_account. Call with the service-role client.
 *
 * When this call creates or restores the enrolment and the application has
 * an Assigned staff member, it is copied onto Walking with
 * (copyApplicationAssigneeToEnrollment). Callers have checked
 * userCanManageProgram on this program, the enrolment assign route's
 * permission. An enrolment that was already live keeps its Walking with:
 * the assign routes keep the two in step, and re-saving "accepted" must not
 * undo a later change.
 */
export async function ensureEnrollmentForApplicant(
  supabase: Client,
  response: {
    id: string;
    user_id: string | null;
    program_id: string;
    applicant_email: string | null;
  } & Partial<StaffAssignment>,
  actorId: string
): Promise<{
  enrollmentId: string | null;
  outcome: "existing" | "created" | "restored" | "no_account" | "enroll_failed";
}> {
  const result = await findOrCreateEnrollmentForApplicant(supabase, response, actorId);
  if (
    result.enrollmentId &&
    (result.outcome === "created" || result.outcome === "restored") &&
    response.assigned_staff_id
  ) {
    // Best effort: a failed copy is logged and never undoes the acceptance.
    await copyApplicationAssigneeToEnrollment(supabase, {
      enrollmentId: result.enrollmentId,
      programId: response.program_id,
      application: {
        assigned_staff_id: response.assigned_staff_id,
        staff_assigned_at: response.staff_assigned_at ?? null,
        staff_assigned_by: response.staff_assigned_by ?? null,
      },
      actorId,
    });
  }
  return result;
}

async function findOrCreateEnrollmentForApplicant(
  supabase: Client,
  response: { id: string; user_id: string | null; program_id: string; applicant_email: string | null },
  actorId: string
): Promise<{
  enrollmentId: string | null;
  outcome: "existing" | "created" | "restored" | "no_account" | "enroll_failed";
}> {
  let userId = response.user_id;

  if (!userId) {
    const email = response.applicant_email?.trim();
    if (!email) return { enrollmentId: null, outcome: "no_account" };

    let pattern: string;
    try {
      pattern = applicantEmailIlikePattern(email);
    } catch {
      // `*` cannot be escaped in a PostgREST filter (a backslash does not
      // stop it acting as a wildcard). Refuse the lookup rather than risk
      // linking the wrong account. Callers treat this like no account.
      return { enrollmentId: null, outcome: "no_account" };
    }

    const { data: account, error: accountError } = await supabase
      .from("users")
      .select("id")
      .ilike("email", pattern)
      .maybeSingle();

    if (accountError) {
      console.error(
        "[schools] failed to look up an account for an accepted applicant:",
        accountError.message
      );
      return { enrollmentId: null, outcome: "enroll_failed" };
    }
    if (!account) return { enrollmentId: null, outcome: "no_account" };
    userId = account.id as string;

    await supabase
      .from("application_responses")
      .update({ user_id: userId })
      .eq("id", response.id);
  }

  const { data: existing, error: existingError } = await supabase
    .from("enrollments")
    .select("id, removed_at")
    .eq("user_id", userId)
    .eq("program_id", response.program_id)
    .maybeSingle();

  if (existingError) {
    console.error(
      "[schools] failed to read enrollment for accepted applicant:",
      existingError.message
    );
    return { enrollmentId: null, outcome: "enroll_failed" };
  }

  if (existing) {
    // (user_id, program_id) is unique, so a re-accepted applicant reuses the
    // enrollment they already had — restoring it if a previous
    // cancellation soft-removed it, exactly as the Accept route does.
    if (!existing.removed_at) {
      return { enrollmentId: existing.id as string, outcome: "existing" };
    }
    const { error } = await supabase
      .from("enrollments")
      .update({ removed_at: null, removed_by: null })
      .eq("id", existing.id);
    if (error) {
      console.error(
        "[schools] failed to restore enrollment for accepted applicant:",
        error.message
      );
      return { enrollmentId: null, outcome: "enroll_failed" };
    }
    return { enrollmentId: existing.id as string, outcome: "restored" };
  }

  const { data: created, error } = await supabase
    .from("enrollments")
    .insert({
      user_id: userId,
      program_id: response.program_id,
      status: "waiting_for_arrival",
      enrolled_by: actorId,
    })
    .select("id")
    .single();

  if (error) {
    console.error(
      "[schools] failed to create enrollment for accepted applicant:",
      error.message
    );
    return { enrollmentId: null, outcome: "enroll_failed" };
  }
  return { enrollmentId: created.id as string, outcome: "created" };
}

// ────────────────────────────────────────────────────────────
// GRADES
// ────────────────────────────────────────────────────────────

export async function getGradesByEnrollment(supabase: Client, enrollmentId: string) {
  return supabase
    .from("grades")
    // Aliased so callers keep reading `.courses` — since migration 179 the
    // embedded row is a billing_courses row.
    .select("*, courses:billing_courses(*)")
    .eq("enrollment_id", enrollmentId)
    .order("created_at", { ascending: true });
}

export async function getGradesByProgram(supabase: Client, programId: string) {
  return supabase
    .from("grades")
    // `courses` is an alias onto billing_courses — see migration 179.
    .select("*, courses:billing_courses(*), enrollments!inner(id, user_id, program_id)")
    .eq("enrollments.program_id", programId);
}

export async function upsertGrade(supabase: Client, data: {
  enrollment_id: string;
  course_id: string;
  letter_grade: string | null;
  graded_by?: string;
  graded_at?: string;
}) {
  return supabase
    .from("grades")
    .upsert(
      {
        ...data,
        graded_at: data.graded_at ?? new Date().toISOString(),
      },
      { onConflict: "enrollment_id,course_id" }
    )
    .select()
    .single();
}

export async function bulkUpsertGrades(supabase: Client, grades: Array<{
  enrollment_id: string;
  course_id: string;
  letter_grade: string | null;
  graded_by?: string;
}>) {
  const now = new Date().toISOString();
  const data = grades.map((g) => ({ ...g, graded_at: now }));
  return supabase
    .from("grades")
    .upsert(data, { onConflict: "enrollment_id,course_id" })
    .select();
}

// ────────────────────────────────────────────────────────────
// GPA CALCULATION (client-side helper)
// ────────────────────────────────────────────────────────────

const GRADE_POINTS: Record<string, number> = {
  "A": 4.0, "A-": 3.7,
  "B+": 3.3, "B": 3.0, "B-": 2.7,
  "C+": 2.3, "C": 2.0, "C-": 1.7,
  "D+": 1.3, "D": 1.0, "D-": 0.7,
  "F": 0.0,
};

export function gradeToPoints(grade: string): number | null {
  return GRADE_POINTS[grade] ?? null;
}

export function calculateGPA(
  grades: Array<{ letter_grade: string | null; credit_hours: number }>
): number | null {
  let totalPoints = 0;
  let totalCredits = 0;

  for (const g of grades) {
    if (!g.letter_grade) continue;
    const points = gradeToPoints(g.letter_grade);
    if (points === null) continue; // W, I, P don't affect GPA
    totalPoints += points * g.credit_hours;
    totalCredits += g.credit_hours;
  }

  if (totalCredits === 0) return null;
  return Math.round((totalPoints / totalCredits) * 100) / 100;
}

// ────────────────────────────────────────────────────────────
// TRANSCRIPT DATA ASSEMBLER
// ────────────────────────────────────────────────────────────

export interface TranscriptData {
  student: {
    id: string;
    firstName: string;
    lastName: string;
    dateOfBirth: string | null;
    nationality: string | null;
  };
  program: {
    name: string;
    code: string;
    creditHours: number;
  };
  enrollment: {
    enrolledAt: string;
    completedAt: string | null;
    status: string;
  };
  courses: Array<{
    code: string;
    name: string;
    creditHours: number;
    letterGrade: string | null;
    qualityPoints: number | null;
  }>;
  gpa: number | null;
  totalCreditsAttempted: number;
  totalCreditsEarned: number;
  issueDate: string;
}

export async function getTranscriptData(
  supabase: Client,
  userId: string,
  programId: string
): Promise<TranscriptData | null> {
  // Get enrollment with user and program
  const { data: enrollment } = await supabase
    .from("enrollments")
    .select("*, programs(*), users!enrollments_user_id_fkey(id, first_name, last_name, date_of_birth, nationality)")
    .eq("user_id", userId)
    .eq("program_id", programId)
    .single();

  if (!enrollment) return null;

  // Course list — billing_courses since migration 179 re-pointed grades at it.
  const { data: courses } = await supabase
    .from("billing_courses")
    .select("*")
    .eq("program_id", programId)
    .order("sequence", { ascending: true });

  // Get grades for this enrollment
  const { data: grades } = await supabase
    .from("grades")
    .select("*")
    .eq("enrollment_id", enrollment.id);

  const gradeMap = new Map<string, string>();
  for (const g of grades ?? []) {
    if (g.letter_grade) gradeMap.set(g.course_id, g.letter_grade);
  }

  const courseList = (courses ?? []).map((c: { code: string; name: string; credit_hours: number; id: string }) => {
    const letterGrade = gradeMap.get(c.id) ?? null;
    const points = letterGrade ? gradeToPoints(letterGrade) : null;
    return {
      code: c.code,
      name: c.name,
      creditHours: c.credit_hours,
      letterGrade,
      qualityPoints: points !== null ? Math.round(points * c.credit_hours * 100) / 100 : null,
    };
  });

  const gradedCourses = courseList
    .filter((c: { letterGrade: string | null }) => c.letterGrade !== null)
    .map((c: { letterGrade: string | null; creditHours: number }) => ({ letter_grade: c.letterGrade, credit_hours: c.creditHours }));

  const gpa = calculateGPA(gradedCourses);

  const totalCreditsAttempted = gradedCourses.reduce((sum: number, c: { credit_hours: number }) => sum + c.credit_hours, 0);
  const totalCreditsEarned = courseList
    .filter((c: { letterGrade: string | null }) => c.letterGrade && c.letterGrade !== "F" && c.letterGrade !== "W" && c.letterGrade !== "I")
    .reduce((sum: number, c: { creditHours: number }) => sum + c.creditHours, 0);

  const user = enrollment.users;
  const program = enrollment.programs;

  return {
    student: {
      id: user.id,
      firstName: user.first_name ?? "",
      lastName: user.last_name ?? "",
      dateOfBirth: user.date_of_birth,
      nationality: user.nationality,
    },
    program: {
      name: program.name,
      code: program.code,
      creditHours: program.credit_hours,
    },
    enrollment: {
      enrolledAt: enrollment.enrolled_at,
      completedAt: enrollment.completed_at,
      status: enrollment.status,
    },
    courses: courseList,
    gpa,
    totalCreditsAttempted,
    totalCreditsEarned,
    issueDate: new Date().toISOString().split("T")[0],
  };
}

// ────────────────────────────────────────────────────────────
// APPLICATION QUESTIONS
// ────────────────────────────────────────────────────────────

export async function getQuestionsByProgram(supabase: Client, programId: string) {
  return supabase
    .from("application_questions")
    .select("*")
    .eq("program_id", programId)
    .order("sort_order", { ascending: true });
}

export async function createQuestion(supabase: Client, data: {
  program_id: string;
  label: string;
  description?: string | null;
  type?: string;
  sort_order?: number;
  is_required?: boolean;
  options?: string[];
  parent_question_id?: string | null;
  show_when_answer?: string | null;
}) {
  return supabase.from("application_questions").insert(data).select().single();
}

export async function updateQuestion(
  supabase: Client,
  id: string,
  data: {
    label?: string;
    description?: string | null;
    type?: string;
    sort_order?: number;
    is_required?: boolean;
    options?: string[];
    parent_question_id?: string | null;
    show_when_answer?: string | null;
  }
) {
  return supabase.from("application_questions").update(data).eq("id", id).select().single();
}

export async function deleteQuestion(supabase: Client, id: string) {
  return supabase.from("application_questions").delete().eq("id", id);
}

// ────────────────────────────────────────────────────────────
// APPLICATION RESPONSES
// ────────────────────────────────────────────────────────────

// Active applications for a program (excludes archived/removed rows).
export async function getResponsesByProgram(supabase: Client, programId: string) {
  return supabase
    .from("application_responses")
    .select(
      "*, users!application_responses_user_id_fkey(id, first_name, last_name, preferred_name, email), assigned_staff:users!application_responses_assigned_staff_id_fkey(id, first_name, last_name, preferred_name, email)"
    )
    .eq("program_id", programId)
    .is("removed_at", null)
    .order("submitted_at", { ascending: false });
  // Note: nullable user_id FK join returns null for public applicants — PostgREST handles this automatically
}

// Archived/removed applications for a program (the "Removed" bin).
export async function getRemovedResponsesByProgram(supabase: Client, programId: string) {
  return supabase
    .from("application_responses")
    .select(
      "*, users!application_responses_user_id_fkey(id, first_name, last_name, preferred_name, email), assigned_staff:users!application_responses_assigned_staff_id_fkey(id, first_name, last_name, preferred_name, email)"
    )
    .eq("program_id", programId)
    .not("removed_at", "is", null)
    .order("removed_at", { ascending: false });
}

// Set/clear the archive flag on an application.
export async function setResponseRemoved(
  supabase: Client,
  id: string,
  removed: boolean,
  removedBy: string
) {
  return supabase
    .from("application_responses")
    .update(
      removed
        ? { removed_at: new Date().toISOString(), removed_by: removedBy }
        : { removed_at: null, removed_by: null }
    )
    .eq("id", id)
    .select()
    .single();
}

export async function getResponseByUserAndProgram(
  supabase: Client,
  userId: string,
  programId: string
) {
  return supabase
    .from("application_responses")
    .select("*")
    .eq("user_id", userId)
    .eq("program_id", programId)
    .maybeSingle();
}

export async function getResponsesByUser(supabase: Client, userId: string) {
  return supabase
    .from("application_responses")
    .select(
      "*, programs(id, name, code), assigned_staff:users!application_responses_assigned_staff_id_fkey(id, first_name, last_name, preferred_name, email)"
    )
    .eq("user_id", userId)
    .order("submitted_at", { ascending: false });
}

export async function createResponse(supabase: Client, data: {
  program_id: string;
  user_id: string;
  answers: Array<{ question_id: string; question_label: string; answer: string }>;
  applicant_email?: string | null;
  // System fields (nationality / home country) captured on the authenticated
  // apply flow, mirroring createPublicResponse. Omitted when not collected.
  applicant_info?: Record<string, unknown> | null;
}) {
  return supabase.from("application_responses").insert(data).select().single();
}

export async function createPublicResponse(supabase: Client, data: {
  program_id: string;
  applicant_email: string;
  applicant_info: Record<string, unknown>;
  answers: Array<{ question_id: string; question_label: string; answer: string }>;
}) {
  return supabase
    .from("application_responses")
    .insert({
      program_id: data.program_id,
      user_id: null,
      applicant_email: data.applicant_email,
      applicant_info: data.applicant_info,
      answers: data.answers,
    })
    .select()
    .single();
}

export async function getResponseByEmailAndProgram(
  supabase: Client,
  email: string,
  programId: string
) {
  // ILIKE, not eq: stored applicant emails are mixed-case, and a lowercased
  // new value would miss them. Wildcards in the address are escaped.
  return supabase
    .from("application_responses")
    .select("id, status")
    .ilike("applicant_email", applicantEmailIlikePattern(email))
    .eq("program_id", programId)
    .is("user_id", null)
    .maybeSingle();
}

export async function getProgramPublicInfo(supabase: Client, programId: string) {
  return supabase
    .from("programs")
    .select("id, name, code, description, application_open, application_deadline, status")
    .eq("id", programId)
    .single();
}

export async function updateResponseStatus(
  supabase: Client,
  id: string,
  status: string,
  reviewedBy: string,
  adminNotes?: string | null
) {
  const updateData: Record<string, unknown> = {
    status,
    reviewed_by: reviewedBy,
    reviewed_at: new Date().toISOString(),
  };
  const result = await supabase
    .from("application_responses")
    .update(updateData)
    .eq("id", id)
    .select()
    .single();

  if (result.error || adminNotes === undefined) return result;

  const programId = (result.data as { program_id?: string } | null)?.program_id;
  if (!programId) {
    return {
      data: result.data,
      error: { message: "Could not save the note: the application has no school." },
    };
  }
  const notesWrite = await supabase.from("application_admin_notes").upsert(
    {
      application_response_id: id,
      program_id: programId,
      notes: adminNotes,
      updated_by: reviewedBy,
    },
    { onConflict: "application_response_id" }
  );
  if (notesWrite.error) {
    return { data: result.data, error: notesWrite.error };
  }
  return result;
}

/**
 * Leader scratch note only. Writes application_admin_notes and does not
 * touch application_responses, so status, reviewed_at, and email stay put.
 * program_id is stored for the NOT NULL column; the row trigger overwrites
 * it from the application.
 */
export async function saveApplicationAdminNote(
  supabase: Client,
  input: {
    applicationResponseId: string;
    programId: string;
    notes: string | null;
    updatedBy: string;
  }
) {
  return supabase.from("application_admin_notes").upsert(
    {
      application_response_id: input.applicationResponseId,
      program_id: input.programId,
      notes: input.notes,
      updated_by: input.updatedBy,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "application_response_id" }
  );
}

// ────────────────────────────────────────────────────────────
// REFERENCE SLOTS
// ────────────────────────────────────────────────────────────

export async function getReferenceSlotsByProgram(supabase: Client, programId: string) {
  return supabase
    .from("reference_slots")
    .select("*")
    .eq("program_id", programId)
    .order("sort_order", { ascending: true });
}

export async function getReferenceSlotById(supabase: Client, id: string) {
  return supabase
    .from("reference_slots")
    .select("id, program_id, label, is_required")
    .eq("id", id)
    .maybeSingle();
}

/** How many REQUIRED reference slots a program has. */
export async function countRequiredReferenceSlots(
  supabase: Client,
  programId: string
) {
  return supabase
    .from("reference_slots")
    .select("id", { count: "exact", head: true })
    .eq("program_id", programId)
    .eq("is_required", true);
}

export async function createReferenceSlot(supabase: Client, data: {
  program_id: string;
  label: string;
  description?: string | null;
  sort_order?: number;
  is_required?: boolean;
}) {
  return supabase.from("reference_slots").insert(data).select().single();
}

export async function updateReferenceSlot(
  supabase: Client,
  id: string,
  data: {
    label?: string;
    description?: string | null;
    sort_order?: number;
    is_required?: boolean;
  }
) {
  return supabase.from("reference_slots").update(data).eq("id", id).select().single();
}

export async function deleteReferenceSlot(supabase: Client, id: string) {
  return supabase.from("reference_slots").delete().eq("id", id);
}

// ────────────────────────────────────────────────────────────
// REFERENCE REQUESTS
// ────────────────────────────────────────────────────────────

function referenceWriteRefusal(message: string) {
  return {
    data: null,
    error: { message, details: "", hint: "", code: "self_referee" },
  };
}

export async function createReferenceRequest(supabase: Client, data: {
  application_id: string;
  slot_id: string;
  referee_name: string;
  referee_email: string;
}) {
  const loaded = await loadApplicantEmails(supabase, data.application_id);
  if (loaded.error) return referenceWriteRefusal(loaded.error);
  if (isSelfReferee(data.referee_email, loaded.emails)) {
    return referenceWriteRefusal(SELF_REFEREE_MESSAGE);
  }
  // The column default generates token. RETURNING it requires SELECT on token,
  // which only service_role still has. A user client fails closed here.
  // Callers are the admin invite paths and they email this token.
  return supabase
    .from("reference_requests")
    .insert(data)
    .select("id, application_id, slot_id, referee_name, referee_email, status, token")
    .single();
}

// Update a reference request's contact details (and, when the email is being
// corrected, its token / send timestamps). Used by the admin review panel and
// the applicant status page to swap out a wrong referee email or name while the
// reference is still pending. The status guard makes the pending-only rule
// hold at the data layer, not just in the UI. See
// lib/references/edit-reference-contact.ts.
export async function updateReferenceRequest(
  supabase: Client,
  id: string,
  data: {
    referee_name?: string;
    referee_email?: string;
    token?: string;
    email_sent_at?: string | null;
    reminder_sent_at?: string | null;
  }
) {
  if (typeof data.referee_email === "string") {
    const { data: row, error: rowError } = await supabase
      .from("reference_requests")
      .select("application_id")
      .eq("id", id)
      .maybeSingle();
    if (rowError) return { data: null, error: rowError };
    if (!row?.application_id) return referenceWriteRefusal("Application not found.");
    const loaded = await loadApplicantEmails(supabase, row.application_id);
    if (loaded.error) return referenceWriteRefusal(loaded.error);
    if (isSelfReferee(data.referee_email, loaded.emails)) {
      return referenceWriteRefusal(SELF_REFEREE_MESSAGE);
    }
  }
  return supabase
    .from("reference_requests")
    .update(data)
    .eq("id", id)
    .eq("status", "pending")
    .select(REFERENCE_REQUEST_COLUMN_LIST)
    .single();
}

export async function getReferenceRequestSummaries(supabase: Client, applicationIds: string[]) {
  if (applicationIds.length === 0) return { data: [], error: null };
  return supabase
    .from("reference_requests")
    .select("id, application_id, slot_id, status, submitted_at, reminder_sent_at")
    .in("application_id", applicationIds);
}

/**
 * Interview rows for the applicants tab. Every reviewer's outcome is included
 * for the pipeline badge. Notes are limited to `viewerId`; other authors'
 * notes are nulled before the rows leave this function.
 */
export async function getInterviewReviewSummaries(
  supabase: Client,
  applicationIds: string[],
  viewerId?: string | null
) {
  if (applicationIds.length === 0) return { data: [], error: null };
  const rows: Array<{
    application_response_id: string;
    author_id: string | null;
    notes: string | null;
    interview_outcome: string | null;
    updated_at: string | null;
  }> = [];
  for (let i = 0; i < applicationIds.length; i += 150) {
    const { data, error } = await supabase
      .from("application_staff_reviews")
      .select("application_response_id, author_id, notes, interview_outcome, updated_at")
      .in("application_response_id", applicationIds.slice(i, i + 150));
    if (error) return { data: redactInterviewNotesForViewer(rows, viewerId), error };
    rows.push(...(data ?? []));
  }
  return { data: redactInterviewNotesForViewer(rows, viewerId), error: null };
}

export async function getReferenceRequestsByApplication(supabase: Client, applicationId: string) {
  return supabase
    .from("reference_requests")
    .select(REFERENCE_REQUEST_WITH_SLOT)
    .eq("application_id", applicationId)
    .order("created_at", { ascending: true });
}

export async function getReferenceRequestByToken(supabase: Client, token: string) {
  // Filter is the invite secret. Authenticated cannot use that column;
  // callers pass the service-role client.
  return supabase
    .from("reference_requests")
    .select(
      `${REFERENCE_REQUEST_COLUMN_LIST}, reference_slots(label, description), application_responses(id, program_id, user_id, applicant_email, applicant_info, programs(name, code))`
    )
    .eq("token", token)
    .single();
}

export async function submitReference(
  supabase: Client,
  token: string,
  data: { relationship: string; known_duration: string; reference_text: string; form_data?: Record<string, any> }
) {
  return supabase
    .from("reference_requests")
    .update({
      ...data,
      status: "submitted",
      submitted_at: new Date().toISOString(),
    })
    .eq("token", token)
    .eq("status", "pending")
    .select(REFERENCE_REQUEST_COLUMN_LIST)
    .single();
}

// ────────────────────────────────────────────────────────────
// APPLICATION TEMPLATES
// ────────────────────────────────────────────────────────────

export async function getApplicationTemplates(supabase: Client) {
  return supabase
    .from("application_templates")
    .select("*, application_template_questions(count)")
    .order("created_at", { ascending: false });
}

export async function getApplicationTemplate(supabase: Client, id: string) {
  return supabase
    .from("application_templates")
    .select("*, application_template_questions(*)")
    .eq("id", id)
    .order("sort_order", { referencedTable: "application_template_questions", ascending: true })
    .single();
}

export async function createApplicationTemplate(
  supabase: Client,
  data: { name: string; description?: string; created_by?: string }
) {
  return supabase
    .from("application_templates")
    .insert(data)
    .select()
    .single();
}

export async function deleteApplicationTemplate(supabase: Client, id: string) {
  // select so a filtered (zero-row) delete is visible to the route. Without
  // it PostgREST returns no error and the caller cannot tell nothing changed.
  return supabase.from("application_templates").delete().eq("id", id).select("id");
}

export async function createTemplateQuestions(
  supabase: Client,
  questions: Array<{
    template_id: string;
    label: string;
    description?: string | null;
    type: string;
    sort_order: number;
    is_required: boolean;
    options?: unknown;
    parent_question_id?: string | null;
    show_when_answer?: string | null;
  }>
) {
  return supabase.from("application_template_questions").insert(questions);
}

export async function createTemplateQuestion(
  supabase: Client,
  question: {
    template_id: string;
    label: string;
    description?: string | null;
    type: string;
    sort_order: number;
    is_required: boolean;
    options?: unknown;
    parent_question_id?: string | null;
    show_when_answer?: string | null;
  }
) {
  return supabase
    .from("application_template_questions")
    .insert(question)
    .select("id")
    .single();
}

// ────────────────────────────────────────────────────────────
// REFERENCE QUESTIONS
// ────────────────────────────────────────────────────────────

export async function getReferenceQuestionsByProgram(
  supabase: Client,
  programId: string
) {
  return supabase
    .from("reference_questions")
    .select("*")
    .eq("program_id", programId)
    .order("sort_order", { ascending: true });
}

export async function createReferenceQuestion(
  supabase: Client,
  data: {
    program_id: string;
    label: string;
    description?: string | null;
    type?: string;
    sort_order?: number;
    is_required?: boolean;
    options?: string[];
    parent_question_id?: string | null;
    show_when_answer?: string | null;
  }
) {
  return supabase.from("reference_questions").insert(data).select().single();
}

export async function updateReferenceQuestion(
  supabase: Client,
  id: string,
  data: {
    label?: string;
    description?: string | null;
    type?: string;
    sort_order?: number;
    is_required?: boolean;
    options?: string[];
    parent_question_id?: string | null;
    show_when_answer?: string | null;
  }
) {
  return supabase
    .from("reference_questions")
    .update(data)
    .eq("id", id)
    .select()
    .single();
}

export async function deleteReferenceQuestion(supabase: Client, id: string) {
  return supabase.from("reference_questions").delete().eq("id", id);
}

export async function seedDefaultReferenceQuestions(
  supabase: Client,
  programId: string
) {
  return supabase.rpc("seed_default_reference_questions", {
    p_program_id: programId,
  });
}

