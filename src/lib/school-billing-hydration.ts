import "server-only";

import { getFinanceHubAccess } from "@/lib/finance-access";

// Student identity for school-fee pages.
//
// public.users RLS only lets admins and the user themself read a users row, so
// the `users!enrollments_user_id_fkey(...)` embed comes back null for a
// non-admin finance viewer (finance_admin, finance.view). Pages and routes keep
// reading enrollments with the viewer's session client, then — only once the
// viewer is confirmed to have full finance access — fill in the few identity
// columns they need with the service-role client, the same way
// hydrateUserIdentities does on the schools program page.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type StudentIdentity = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  nationality: string | null;
  email?: string | null;
};

type EnrollmentLike = {
  user_id?: string | null;
  // Pages type the embed loosely (some omit id); only its presence matters here.
  users?: unknown;
};

const one = (u: unknown): unknown => (Array.isArray(u) ? u[0] ?? null : u ?? null);

/** True when the signed-in viewer has full finance access. */
export async function viewerHasFullFinance(supabase: Client): Promise<boolean> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  return (await getFinanceHubAccess(supabase, user.id)).fullFinance;
}

/**
 * Fill `users` on enrolment rows whose embed came back null.
 * Call ONLY after the viewer has been authorised for finance; `admin` is the
 * service-role client. Rows whose embed is already present are left alone, and
 * a user that no longer exists stays null (callers show "Unknown").
 */
export async function hydrateStudentIdentities<T extends EnrollmentLike>(
  admin: Client,
  rows: T[],
  opts: { includeEmail?: boolean } = {}
): Promise<T[]> {
  const missing = rows.filter((r) => !one(r.users) && typeof r.user_id === "string" && r.user_id);
  if (missing.length === 0) return rows;
  const ids = Array.from(new Set(missing.map((r) => r.user_id as string)));
  const columns = "id, first_name, last_name, preferred_name, nationality" + (opts.includeEmail ? ", email" : "");
  const { data } = await admin.from("users").select(columns).in("id", ids);
  const byId = new Map<string, StudentIdentity>(((data ?? []) as StudentIdentity[]).map((u) => [u.id, u]));
  return rows.map((r) => {
    if (one(r.users) || typeof r.user_id !== "string") return r;
    return { ...r, users: byId.get(r.user_id) ?? null };
  });
}

/**
 * Nationality for one enrolment, for tier / Xero region decisions. Uses the
 * embed when the session client could read it; otherwise, for an authorised
 * finance caller, looks the student up with the service-role client.
 */
export async function nationalityForEnrollment(
  admin: () => Client,
  enrollment: EnrollmentLike
): Promise<string | null> {
  const embedded = one(enrollment.users);
  if (embedded) return (embedded as { nationality?: string | null }).nationality ?? null;
  if (typeof enrollment.user_id !== "string" || !enrollment.user_id) return null;
  const { data } = await admin().from("users").select("id, nationality").eq("id", enrollment.user_id).maybeSingle();
  return (data as { nationality?: string | null } | null)?.nationality ?? null;
}

/** Display name that never throws on a missing / deleted user. */
export function studentDisplayName(
  u: { first_name?: string | null; last_name?: string | null } | null | undefined
): string {
  if (!u) return "Unknown";
  return `${u.first_name || ""} ${u.last_name || ""}`.trim() || "Unknown";
}
