import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { getAccessibleSchoolsProgramIds } from "@/lib/auth/schools-program-access";
import type { GraderScope, LmsGraderAccess } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type LmsSupabaseClient = Awaited<ReturnType<typeof createClient>>;

export const TRAINING_DEPARTMENT_SLUG = "training";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * Checks whether the user is an active member of the Training department
 * (staff_ministries.slug = 'training' in staff_ministry_members).
 */
export async function isActiveTrainingDepartmentMember(
  supabase: Client,
  userId: string
): Promise<boolean> {
  const { data: ministry, error: minErr } = await supabase
    .from("staff_ministries")
    .select("id")
    .eq("slug", TRAINING_DEPARTMENT_SLUG)
    .maybeSingle();
  if (minErr || !ministry?.id) return false;

  const { data: membership, error: memErr } = await supabase
    .from("staff_ministry_members")
    .select("staff_ministry_id, status")
    .eq("user_id", userId)
    .eq("staff_ministry_id", ministry.id)
    .eq("status", "active")
    .maybeSingle();
  if (memErr || !membership) return false;
  return true;
}

/**
 * 540's lms_training_can_view(): active Training department member OR a
 * cross-department lms.view / lms.manage grant. 540 checks scope itself:
 * unscoped grants, or staff_ministry-scoped grants whose scope_id is the
 * Training ministry. It never relies on has_permission(), which ignores
 * scope_type on prod (539 caveat). Returns false when 540 is not applied
 * or the call fails, so access falls back to the direct membership check.
 */
export async function trainingViewFromRpc(supabase: Client): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("lms_training_can_view");
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

/**
 * Resolves which schools/programs an active user is authorized to grade in LMS.
 *
 * - "all": unscoped admin/super_admin, unscoped schools.* permission (excluding
 *   schools.assignable_as_contact), active member of the Training department,
 *   OR 540 Training view access (cross-department lms.view / lms.manage).
 * - string[]: union of program_leaders, program_staff, and program-scoped
 *   schools.* / program_leader grants.
 * - []: unauthorized (students, inactive accounts, unrelated staff).
 */
export async function resolveLmsGraderAccess(
  supabase: Client,
  userId: string
): Promise<LmsGraderAccess> {
  const active = await accountIsActive(supabase, userId);
  if (!active) {
    return { authorized: false, scope: [], reasons: [] };
  }

  const [schoolsAccess, trainingMember, trainingViewRpc, leaderRes, staffRes] = await Promise.all([
    getAccessibleSchoolsProgramIds(supabase, userId),
    isActiveTrainingDepartmentMember(supabase, userId),
    trainingViewFromRpc(supabase),
    supabase.from("program_leaders").select("program_id").eq("user_id", userId),
    supabase.from("program_staff").select("program_id").eq("user_id", userId),
  ]);

  const reasons: string[] = [];
  if (schoolsAccess === "all") reasons.push("unscoped_schools_or_admin");
  if (trainingMember) reasons.push("training_department_member");
  if (trainingViewRpc) reasons.push("lms_training_can_view");

  if (schoolsAccess === "all" || trainingMember || trainingViewRpc) {
    return { authorized: true, scope: "all", reasons };
  }

  const programIds = new Set<string>();
  for (const id of schoolsAccess) {
    if (typeof id === "string" && id.length > 0) {
      programIds.add(id);
    }
  }
  if (schoolsAccess.length > 0) reasons.push("program_scoped_schools_grant");

  const leaderIds = Array.isArray(leaderRes?.data)
    ? (leaderRes.data as Array<{ program_id?: string }>)
        .map((r) => r.program_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
  for (const id of leaderIds) programIds.add(id);
  if (leaderIds.length > 0) reasons.push("program_leader");

  const staffIds = Array.isArray(staffRes?.data)
    ? (staffRes.data as Array<{ program_id?: string }>)
        .map((r) => r.program_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
  for (const id of staffIds) programIds.add(id);
  if (staffIds.length > 0) reasons.push("program_staff");

  const scoped = [...programIds].sort();
  return {
    authorized: scoped.length > 0,
    scope: scoped,
    reasons,
  };
}

export function canGradeProgram(scope: GraderScope, programId: string): boolean {
  if (scope === "all") return true;
  return scope.includes(programId);
}

export type LmsGraderAuthOk = {
  supabase: LmsSupabaseClient;
  userId: string;
  access: LmsGraderAccess;
};

export async function authorizeLmsGrader(): Promise<
  LmsGraderAuthOk | { response: NextResponse }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  }

  const access = await resolveLmsGraderAccess(supabase, user.id);
  if (!access.authorized) {
    return { response: NextResponse.json({ error: "Not authorized" }, { status: 403 }) };
  }

  return { supabase, userId: user.id, access };
}

export type LmsStudentAuthOk = {
  supabase: LmsSupabaseClient;
  userId: string;
};

export async function authorizeLmsStudent(): Promise<
  LmsStudentAuthOk | { response: NextResponse }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  }

  const active = await accountIsActive(supabase, user.id);
  if (!active) {
    return { response: NextResponse.json({ error: "Account is not active" }, { status: 403 }) };
  }

  return { supabase, userId: user.id };
}
