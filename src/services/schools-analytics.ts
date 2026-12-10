// ────────────────────────────────────────────────────────────
// Schools analytics — data access
// ────────────────────────────────────────────────────────────
// Narrow, scoped reads backing the dashboard's schools widgets. Aggregation
// lives in the route handler; this file only fetches.
//
// These select a few narrow columns and page to completion on purpose. PostgREST caps
// a response at ~1000 rows by default, and a silent cap here would read as a
// real number on a dashboard — a wrong headcount is worse than a slow one.
// ────────────────────────────────────────────────────────────

type Client = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const PAGE_SIZE = 1000;

async function fetchAllPages<T>(
  build: (from: number, to: number) => any // eslint-disable-line @typescript-eslint/no-explicit-any
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = [];
  for (let page = 0; ; page++) {
    const from = page * PAGE_SIZE;
    const { data, error } = await build(from, from + PAGE_SIZE - 1);
    if (error) return { data: rows, error };
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return { data: rows, error: null };
  }
}

// user_id and applicant_email are what let the training counts recognise one
// person across their application and their enrolment (lib/training/stage-counts).
// submitted_at lets a caller narrow people to "applied in this period".
export type ApplicationRow = {
  program_id: string;
  status: string;
  user_id: string | null;
  applicant_email: string | null;
  submitted_at?: string | null;
};
// person_email is kept on the enrolment when the account is deleted
// (migration 207); user_email is added by withEnrollmentUserEmails.
export type EnrollmentRow = {
  program_id: string;
  status: string;
  user_id: string | null;
  person_email?: string | null;
  user_email?: string | null;
};

// Live applications for the given programs (null = every program). Soft-removed
// applications (migration 116) are excluded — they were withdrawn from the
// pipeline and counting them would inflate every denominator.
export async function getApplicationStatusRows(
  supabase: Client,
  programIds: string[] | null
) {
  if (programIds && programIds.length === 0) return { data: [] as ApplicationRow[], error: null };
  return fetchAllPages<ApplicationRow>((from, to) => {
    let q = supabase
      .from("application_responses")
      .select("program_id, status, user_id, applicant_email, submitted_at")
      .is("removed_at", null);
    if (programIds) q = q.in("program_id", programIds);
    return q.order("id", { ascending: true }).range(from, to);
  });
}

// Live enrolments for the given programs (null = every program). Soft-removed
// enrolments (migration 121) are excluded for the same reason.
export async function getEnrollmentStatusRows(
  supabase: Client,
  programIds: string[] | null
) {
  if (programIds && programIds.length === 0) return { data: [] as EnrollmentRow[], error: null };
  return fetchAllPages<EnrollmentRow>((from, to) => {
    let q = supabase
      .from("enrollments")
      .select("program_id, status, user_id, person_email")
      .is("removed_at", null);
    if (programIds) q = q.in("program_id", programIds);
    return q.order("id", { ascending: true }).range(from, to);
  });
}

// An enrolment carries a user id, not an email, while a public application
// carries an email and often no user id. To tell they are the same person the
// counts need the enrolled user's account email.
//
// `public.users` is readable only by its owner and admins (002_rls_policies),
// so an embedded `users(email)` would come back empty for a program leader and
// their numbers would differ from an admin's. So this one lookup goes through
// the service-role client. The caller must already have authorised the rows it
// passes (they were read as the viewer); only emails of those rows' users are
// read, they are used to match people, and nothing but counts leaves the server.
//
// Skipped when no application needs matching by email, and then the service
// client is never built: `getAdmin` is only called when the lookup is needed, so
// a missing service key cannot break a page whose counts do not need it. When it
// IS needed and the client cannot be built or the lookup fails, `error` is set
// and `data` is the rows untouched. Callers must then treat their counts as
// unavailable, not count anyway: without the emails an application and its
// enrolment look like two people (the double count this lookup exists to prevent).
export async function withEnrollmentUserEmails<E extends { user_id: string | null }>(
  getAdmin: () => Client,
  enrollments: E[],
  applications: Array<{ user_id: string | null; applicant_email: string | null }>
): Promise<{ data: Array<E & { user_email?: string | null }>; error: { message: string } | null }> {
  const needsMatching = applications.some((a) => !a.user_id && a.applicant_email?.trim());
  if (!needsMatching) return { data: enrollments, error: null };
  let admin: Client;
  try {
    admin = getAdmin();
  } catch (e) {
    return { data: enrollments, error: { message: e instanceof Error ? e.message : "Could not open the email lookup" } };
  }
  const ids = Array.from(
    new Set(enrollments.map((e) => e.user_id).filter((id): id is string => !!id))
  );
  const emailById = new Map<string, string>();
  for (let i = 0; i < ids.length; i += PAGE_SIZE) {
    const { data, error } = await admin
      .from("users")
      .select("id, email")
      .in("id", ids.slice(i, i + PAGE_SIZE));
    if (error) return { data: enrollments, error };
    for (const u of (data ?? []) as Array<{ id: string; email: string | null }>) {
      if (u.email) emailById.set(u.id, u.email);
    }
  }
  return {
    data: enrollments.map((e) => ({
      ...e,
      user_email: e.user_id ? (emailById.get(e.user_id) ?? null) : null,
    })),
    error: null,
  };
}

// Active programs the caller is scoped to. Pass null for programIds to mean
// "every active program" (global-level viewers).
export async function getScopedPrograms(
  supabase: Client,
  programIds: string[] | null
) {
  let query = supabase
    .from("programs")
    .select("id, name, code")
    .eq("status", "active")
    .order("name");
  if (programIds !== null) query = query.in("id", programIds);
  return query;
}
