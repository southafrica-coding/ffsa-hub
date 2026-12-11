// Route plumbing shared by every /api/prayer-sets route: who is calling, are
// they a prayer-set manager, and the JSON error shape ({ error }).
//
// Managers are decided by the database: public.can_manage_prayer_sets()
// (516) = signed in AND (prayer_set.schedule OR is_prayer_room_staff()). The
// manager routes use the caller's own client, so RLS backs this check up;
// the admin client is used only for things RLS hides from everyone (users'
// names / emails / Slack ids) or for the cron.

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

import { ServiceError, type Db } from "./errors";

export { ServiceError, type Db };

export function jsonError(status: number, error: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...(extra ?? {}) }, { status });
}

export type Caller = { supabase: Db; userId: string };

export async function getCaller(): Promise<Caller | NextResponse> {
  const supabase = (await createClient()) as Db;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return jsonError(401, "Not authenticated");
  return { supabase, userId: user.id as string };
}

/** can_manage_prayer_sets() for the caller. Any error (not migrated, …) = not a manager. */
export async function isPrayerSetManager(supabase: Db): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("can_manage_prayer_sets");
    return !error && data === true;
  } catch {
    return false;
  }
}

export async function requireManager(): Promise<Caller | NextResponse> {
  const caller = await getCaller();
  if (caller instanceof NextResponse) return caller;
  if (!(await isPrayerSetManager(caller.supabase))) return jsonError(403, "Not authorized");
  return caller;
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/** Run a service call and turn a ServiceError into its JSON response. */
export async function handle<T>(fn: () => Promise<T>): Promise<T | NextResponse> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ServiceError) return jsonError(e.status, e.message);
    console.error("[prayer-sets] unexpected error", e);
    return jsonError(500, "Something went wrong");
  }
}
