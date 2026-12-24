import { NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/api-auth";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { createClient } from "@/lib/supabase/server";
import { isMissingSchemaError, NOT_SET_UP, type Db } from "@/lib/departments/receipts-545";

export interface FinanceContext {
  supabase: Db;
  userId: string;
  isFinanceStaff: boolean;
  isFinanceReader: boolean;
}

/**
 * Finance access for the Finance Control Center routes.
 *
 * Mirrors migration 545 exactly by calling its SECURITY DEFINER helpers with
 * the caller's own session (so auth.uid() is the caller):
 *   dept_is_finance_staff()  — admin, finance_admin, unscoped finance.edit / finance.approve
 *   dept_is_finance_reader() — finance staff, unscoped finance.view, Finances & Legal members
 * No unscoped has_permission() is used here (mig 539 caveat).
 *
 * "staff": any active signed-in user (545 lets active staff read the Xero caches,
 * rules, settings and active base cards).
 */
export async function openFinance(
  need: "staff" | "read" | "write"
): Promise<{ response: NextResponse } | FinanceContext> {
  const supabase = (await createClient()) as Db;
  const user = await getAuthedUser(supabase);
  if (!user) return { response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  if (!(await accountIsActive(supabase, user.id))) return { response: NextResponse.json({ error: "Not authorized" }, { status: 403 }) };

  const [staff, reader] = await Promise.all([supabase.rpc("dept_is_finance_staff"), supabase.rpc("dept_is_finance_reader")]);
  if (staff.error || reader.error) {
    const err = staff.error ?? reader.error;
    if (isMissingSchemaError(err)) return { response: NextResponse.json({ error: NOT_SET_UP }, { status: 503 }) };
    console.error("[finance] access check failed", err);
    return { response: NextResponse.json({ error: "Something went wrong" }, { status: 500 }) };
  }
  const ctx: FinanceContext = {
    supabase,
    userId: user.id,
    isFinanceStaff: staff.data === true,
    isFinanceReader: reader.data === true || staff.data === true,
  };
  if (need === "write" && !ctx.isFinanceStaff) return { response: NextResponse.json({ error: "Only finance staff can do this" }, { status: 403 }) };
  if (need === "read" && !ctx.isFinanceReader) return { response: NextResponse.json({ error: "Only finance can see this" }, { status: 403 }) };
  return ctx;
}

export function isFinanceOpen(r: { response: NextResponse } | FinanceContext): r is FinanceContext {
  return !("response" in r);
}

/** Finance-staff check for a Hub user id resolved server-side (Slack callbacks), via service role reads. */
export async function hubUserIsFinanceStaff(admin: Db, userId: string): Promise<boolean> {
  const { data: u } = await admin.from("users").select("is_active").eq("id", userId).maybeSingle();
  if (!u || u.is_active === false) return false;
  const { data: roles } = await admin
    .from("user_roles")
    .select("role:roles(name), scope_type")
    .eq("user_id", userId);
  const names = ((roles ?? []) as Array<{ role?: { name?: string } | Array<{ name?: string }> | null; scope_type?: string | null }>)
    .filter((r) => !r.scope_type || r.scope_type === "global")
    .map((r) => (Array.isArray(r.role) ? r.role[0]?.name : r.role?.name));
  return names.some((n) => n === "admin" || n === "super_admin" || n === "finance_admin");
}
