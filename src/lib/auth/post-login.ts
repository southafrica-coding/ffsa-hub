import { loginReturnPath } from "@/lib/login-destination";
import { safeRedirect } from "@/lib/safe-redirect";
import { HULC_FOLLOW_UP_HREF } from "@/lib/hulc/contract";

// Where a person lands after signing in. Pure (its imports are pure too), so the
// login page (client) and middleware (edge) can share it.
//
//   FFSA staff (FFSA_LANDING_ROLES)            -> /dashboard
//   otherwise, a live HULC role (flag on)      -> /departments/hulk/follow-up
//   otherwise, a role that opens Missio        -> /missio
//   otherwise                                  -> /profile
//
// FFSA staff who also hold Missio roles keep /dashboard; the org switcher
// takes them across. If the Missio read failed (missioRoles null), the
// answer is what it was before Missio existed: /dashboard or /profile.

/**
 * user_roles names that land on /dashboard. The same nine names the login
 * page has always used. Note `team_leader` here is the FFSA role, not the
 * Missio org role of the same name.
 */
export const FFSA_LANDING_ROLES = [
  "super_admin",
  "admin",
  "events_admin",
  "program_leader",
  "team_leader",
  "staff",
  "finance_admin",
  "comms_admin",
  "mission_leader",
] as const;

/**
 * Missio org roles (org_staff_roles.role) that can open a Missio page.
 * Matches MISSIO_SUNDAYS_ACCESS_ROLES in src/components/missio/access.ts
 * (a test keeps the two equal). Missio `admin` and `finance` open nothing on
 * their own, so they don't send anyone to /missio.
 */
export const MISSIO_OPENER_ROLES = ["pastor", "coach", "house_church_leader", "team_leader"] as const;

/**
 * Where to go after signing in: the page the middleware sent them from
 * (/login?redirect=/x?tab=y) when it is a same-origin relative path, else the
 * default from resolvePostLoginPath (the Missio-first rule). Never follows a
 * //host, /\\host, scheme: or hidden-//-after-decoding value, and never loops back
 * to /login or /auth/*.
 */
const MAX_PATH_DECODE_ITERATIONS = 5;

/**
 * Fully decode a path (bounded) and case-fold it so prefix checks see
 * /%61pi, /api%2Fevents, /API and /_Next the same as /api and /_next.
 * Null when a decode fails or the value is still changing after the bound.
 */
function decodedPathForPrefixCheck(path: string): string | null {
  let v = path;
  for (let i = 0; i < MAX_PATH_DECODE_ITERATIONS; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(v);
    } catch {
      return null;
    }
    if (decoded === v) return decoded.toLowerCase();
    v = decoded;
  }
  return null;
}

function underPrefix(decoded: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => decoded === prefix || decoded.startsWith(`${prefix}/`));
}

function isApiOrNextPath(path: string): boolean {
  const decoded = decodedPathForPrefixCheck(path);
  if (decoded == null) return true;
  return underPrefix(decoded, ["/api", "/_next"]);
}

/** /login and /auth/* loop-back check on the decoded, case-folded path (/%6Cogin, /LOGIN, /Auth/callback). */
function isLoginOrAuthPath(path: string): boolean {
  const decoded = decodedPathForPrefixCheck(path);
  if (decoded == null) return true;
  return underPrefix(decoded, ["/login", "/auth"]);
}

/**
 * A same-site post-login path from ?redirect=, or null when it is missing,
 * unsafe, over the length cap, would loop back to /login or /auth/*,
 * or would land on /api/* or /_next/* (including encoded and mixed-case forms).
 */
export function safePostLoginRedirect(redirectParam: unknown): string | null {
  const safe = safeRedirect(redirectParam);
  // `/` and /login are not places to return to (Departments shell: `/` is not a page).
  if (!safe || loginReturnPath(safe) === null) return null;
  const path = safe.split(/[?#]/, 1)[0] ?? "";
  if (isLoginOrAuthPath(path)) return null;
  if (isApiOrNextPath(path)) return null;
  return safe;
}

export function resolvePostLoginTarget(redirectParam: unknown, fallback: string): string {
  return safePostLoginRedirect(redirectParam) ?? fallback;
}

/**
 * The Departments shell has one front door, /home, for staff and portal
 * people alike (the old /dashboard and /profile landings are not used).
 * Someone whose only way in is Missio keeps /missio.
 */
export function shellLandingPath(path: PostLoginPath): "/missio" | "/home" | typeof HULC_FOLLOW_UP_HREF {
  if (path === "/missio" || path === HULC_FOLLOW_UP_HREF) return path;
  return "/home";
}

export type PostLoginPath = "/dashboard" | "/missio" | "/profile" | typeof HULC_FOLLOW_UP_HREF;

export function hasFfsaLandingRole(ffsaRoleNames: readonly unknown[] | null | undefined): boolean {
  return (ffsaRoleNames ?? []).some(
    (name) => typeof name === "string" && (FFSA_LANDING_ROLES as readonly string[]).includes(name.trim())
  );
}

export function holdsMissioOpenerRole(missioRoles: readonly unknown[] | null | undefined): boolean {
  return (missioRoles ?? []).some(
    (role) => typeof role === "string" && (MISSIO_OPENER_ROLES as readonly string[]).includes(role.trim())
  );
}

export function resolvePostLoginPath(input: {
  /** user_roles names (FFSA platform roles) for the signed-in user. Non-strings are ignored. */
  roleNames: readonly unknown[] | null | undefined;
  /** org_staff_roles.role values in the Missio org. Null when that read failed. Non-strings are ignored. */
  missioRoles: readonly unknown[] | null | undefined;
  /**
   * A live HULC role (hulc_caller_has_role, and HULC_FOLLOW_UP_ENABLED on).
   * Leave out, or pass null/false, when unknown: the answer is then what it was before HULC.
   */
  hulcRole?: boolean | null;
}): PostLoginPath {
  if (hasFfsaLandingRole(input.roleNames)) return "/dashboard";
  // HULC-role-only (core team, host, helper): straight to Follow-up, never /dashboard or /home.
  // Before Missio for someone with both: confirmed by Lead, 2 Dec (as built).
  if (input.hulcRole === true) return HULC_FOLLOW_UP_HREF;
  if (holdsMissioOpenerRole(input.missioRoles)) return "/missio";
  return "/profile";
}

// Minimal shape of a supabase-js client for the one read below, so this file
// imports nothing.
type RoleReadClient = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
};

/**
 * The signed-in user's Missio org roles, through their own client (RLS lets
 * anyone read their own org_staff_roles rows). Null when the read fails, so
 * callers fall back rather than guess.
 */
export async function readMissioRoleNames(client: RoleReadClient, userId: string): Promise<string[] | null> {
  if (!userId) return [];
  try {
    const { data, error } = await client
      .from("org_staff_roles")
      .select("role, organisations!inner(slug)")
      .eq("user_id", userId)
      .eq("organisations.slug", "missio");
    if (error) return null;
    const roles = ((data ?? []) as Array<{ role?: unknown }>)
      .map((row) => row.role)
      .filter((role): role is string => typeof role === "string" && role.length > 0);
    return [...new Set(roles)];
  } catch {
    return null;
  }
}
