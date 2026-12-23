// Training Department LMS Wave A — authorized roster + student names (541).
//
// Why: `enrollments` RLS lets only schools managers and the student read an
// enrolment (not program staff, program leaders or Training staff), and
// `users` RLS lets only the user themself and admins read a user row. Reading
// either table with a grader's session client silently returns nothing for
// most graders (PR #899 review M1/M2).
//
// Migration 541 adds SECURITY DEFINER RPCs that authorize explicitly
// (lms_can_grade(program) OR lms_training_can_view()) and return the roster of
// every active enrolment (removed_at IS NULL, status not dismissed /
// decided_to_leave) of each PUBLISHED course, with first/last/preferred name:
//   lms_gradebook_rows(p_program_id uuid, p_course_id uuid)
// They are called with the caller's own session client, so auth.uid() is the
// caller and the RPC's authorization applies. Rows come back with
// viewer_role 'staff' for graders and 'student' for a student's own row; only
// 'staff' rows are used here.
//
// Emails are not returned by 541. They are filled in afterwards, only for the
// student ids the RPC already authorized, through an injected service-role
// lookup supplied by the API route (src/lib/lms/** may not import the admin
// client). Without it, studentEmail stays null.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const LMS_PAGE_SIZE = 1000;
const IN_CHUNK = 150;

export type LmsLoadError = { message: string; code?: string };

export type RpcGradebookRow = {
  program_id: string;
  program_name: string | null;
  course_id: string;
  course_title: string | null;
  enrollment_id: string;
  student_user_id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  enrollment_status: string;
  viewer_role: "staff" | "student" | string;
};

export type RosterEnrollment = {
  id: string;
  program_id: string;
  user_id: string;
  status: string;
  removed_at: null;
  course_id: string;
};

export type RosterUser = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  email: string | null;
};

export type CourseRoster = {
  enrollments: RosterEnrollment[];
  users: RosterUser[];
  programNames: Map<string, string>;
};

/** 541 active-enrolment rule: removed_at IS NULL and status not dismissed / decided_to_leave. */
export const LMS_541_EXCLUDED_STATUSES = ["dismissed", "decided_to_leave"] as const;

export function isLms541ActiveEnrollment(e: { status: string; removed_at: string | null }): boolean {
  return !e.removed_at && !(LMS_541_EXCLUDED_STATUSES as readonly string[]).includes(e.status);
}

/** True when the DB says a relation/function is missing (e.g. 541 not applied yet). */
export function isMissingRpc(error: LmsLoadError | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "42883" ||
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("could not find the function") ||
    msg.includes("does not exist")
  );
}

/**
 * Reads every page of a PostgREST query (default cap is 1,000 rows).
 * `makeQuery` must return a fresh, ordered query each call.
 */
export async function fetchAllPages<T>(
  makeQuery: () => { range: (from: number, to: number) => PromiseLike<{ data: unknown; error: LmsLoadError | null }> },
  pageSize = LMS_PAGE_SIZE
): Promise<{ data: T[]; error: LmsLoadError | null }> {
  const out: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) return { data: out, error };
    const rows = Array.isArray(data) ? (data as T[]) : [];
    out.push(...rows);
    if (rows.length < pageSize) break;
    if (from > 500_000) break; // safety valve
  }
  return { data: out, error: null };
}

/** Splits ids for `.in(...)` filters so URLs stay short. */
export function chunk<T>(ids: readonly T[], size = IN_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/** Runs a paged `.in()` query over chunked ids and concatenates the results. */
export async function fetchByIds<T>(
  ids: readonly string[],
  makeQuery: (part: string[]) => { range: (from: number, to: number) => PromiseLike<{ data: unknown; error: LmsLoadError | null }> }
): Promise<{ data: T[]; error: LmsLoadError | null }> {
  const out: T[] = [];
  for (const part of chunk([...new Set(ids)])) {
    if (part.length === 0) continue;
    const res = await fetchAllPages<T>(() => makeQuery(part));
    if (res.error) return { data: out, error: res.error };
    out.push(...res.data);
  }
  return { data: out, error: null };
}

async function callGradebookRows(
  supabase: Client,
  programId: string | null,
  courseId: string | null
): Promise<{ data: RpcGradebookRow[]; error: LmsLoadError | null }> {
  return fetchAllPages<RpcGradebookRow>(() =>
    supabase
      .rpc("lms_gradebook_rows", { p_program_id: programId, p_course_id: courseId })
      .order("enrollment_id", { ascending: true })
      .order("course_id", { ascending: true })
  );
}

export type EmailLookup = (userIds: string[]) => Promise<Map<string, string | null>>;

/**
 * Loads the authorized roster for one course (or one program, or everything
 * the caller may grade) through 541's lms_gradebook_rows.
 */
export async function loadAuthorizedRoster(
  supabase: Client,
  filter: { programId?: string | null; courseId?: string | null },
  emails?: EmailLookup
): Promise<{ data: CourseRoster | null; error: LmsLoadError | null }> {
  const res = await callGradebookRows(supabase, filter.programId ?? null, filter.courseId ?? null);
  if (res.error) return { data: null, error: res.error };

  const staffRows = res.data.filter((r) => r.viewer_role === "staff");
  const seen = new Set<string>();
  const enrollments: RosterEnrollment[] = [];
  const usersById = new Map<string, RosterUser>();
  const programNames = new Map<string, string>();

  for (const r of staffRows) {
    if (r.program_name && !programNames.has(r.program_id)) programNames.set(r.program_id, r.program_name);
    const key = `${r.course_id}::${r.enrollment_id}`;
    if (!seen.has(key)) {
      seen.add(key);
      enrollments.push({
        id: r.enrollment_id,
        program_id: r.program_id,
        user_id: r.student_user_id,
        status: r.enrollment_status,
        removed_at: null,
        course_id: r.course_id,
      });
    }
    if (!usersById.has(r.student_user_id)) {
      usersById.set(r.student_user_id, {
        id: r.student_user_id,
        first_name: r.first_name,
        last_name: r.last_name,
        preferred_name: r.preferred_name,
        email: null,
      });
    }
  }

  if (emails && usersById.size > 0) {
    try {
      const found = await emails([...usersById.keys()]);
      for (const [id, email] of found) {
        const u = usersById.get(id);
        if (u) u.email = email ?? null;
      }
    } catch {
      // Emails are optional metadata; names still come from the RPC.
    }
  }

  return { data: { enrollments, users: [...usersById.values()], programNames }, error: null };
}
