import "server-only";

// OPS Building Access: one place that picks LIVE or DEMO for a request.
//
//   production            → live, always. Tables missing → "not set up yet".
//   Vercel preview        → demo, with no read of the 486 tables at all.
//   anywhere else (local) → live if the tables exist, demo if they don't.

import { demoModeActive, demoSeed, demoWithoutDbRead } from "./demo";
import { LiveStore } from "./live-store";
import { alarmControlFor } from "./olarm";
import { canOpenAccess, isMissingRelation, loadViewer } from "./access";
import type { Snapshot, Viewer } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type AccessMode =
  | { mode: "demo"; seed: Snapshot }
  | { mode: "live"; snapshot: Snapshot }
  | { mode: "not_set_up" }
  | { mode: "no_access" };

/** Is 486 there? One head read; any missing-relation error means no. */
export async function accessTablesMissing(client: Client): Promise<boolean> {
  const { error } = await client.from("ops_access_groups").select("id", { head: true, count: "exact" });
  return isMissingRelation(error);
}

/**
 * `entry`: the school-leader request page. Any signed-in, active person may
 * open it (they are not on the list yet); everything else still needs
 * canOpenAccess.
 */
export async function resolveAccessMode(
  client: Client,
  userId: string,
  env: NodeJS.ProcessEnv = process.env,
  opts: { entry?: boolean } = {}
): Promise<AccessMode> {
  if (demoWithoutDbRead(env)) return { mode: "demo", seed: demoSeed("admin") };
  const missing = await accessTablesMissing(client);
  if (demoModeActive(env, { tablesMissing: missing })) return { mode: "demo", seed: demoSeed("admin") };
  if (missing) return { mode: "not_set_up" };
  const viewer = await loadViewer(client, userId);
  if (!viewer || !(opts.entry || (await canOpenAccess(client, viewer)))) return { mode: "no_access" };
  const world = await new LiveStore(client).load();
  if (!world) return { mode: "not_set_up" };
  return { mode: "live", snapshot: { viewer, ...world, alarmControl: alarmControlFor(env) } };
}

/** For the API: demo on, or the live viewer. */
export async function resolveApiMode(
  client: Client,
  userId: string,
  env: NodeJS.ProcessEnv = process.env,
  opts: { entry?: boolean } = {}
): Promise<{ mode: "demo" } | { mode: "live"; viewer: Viewer; store: LiveStore } | { mode: "not_set_up" } | { mode: "no_access" }> {
  if (demoWithoutDbRead(env)) return { mode: "demo" };
  const missing = await accessTablesMissing(client);
  if (demoModeActive(env, { tablesMissing: missing })) return { mode: "demo" };
  if (missing) return { mode: "not_set_up" };
  const viewer = await loadViewer(client, userId);
  if (!viewer || !(opts.entry || (await canOpenAccess(client, viewer)))) return { mode: "no_access" };
  return { mode: "live", viewer, store: new LiveStore(client) };
}

/**
 * Failed lockups for the OPS dashboard. Demo seed on a preview (no DB read),
 * live rows otherwise; null hides the card (486 missing, or no access).
 */
export async function dashboardLockups(
  client: Client,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ mode: "demo" | "live"; lockups: Snapshot["lockups"] } | null> {
  if (demoWithoutDbRead(env)) return { mode: "demo", lockups: demoSeed("admin").lockups };
  const since = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  const { data, error } = await client
    .from("ops_access_failed_lockups")
    .select("id, occurred_on, member_id, person_name, note, missed, checklist_version, recorded_by_name, recorded_at")
    .gte("occurred_on", since)
    .order("occurred_on", { ascending: false })
    .limit(10);
  if (error) {
    if (isMissingRelation(error) && demoModeActive(env, { tablesMissing: true })) return { mode: "demo", lockups: demoSeed("admin").lockups };
    return null;
  }
  return {
    mode: "live",
    lockups: ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      occurredOn: String(r.occurred_on),
      memberId: (r.member_id as string | null) ?? null,
      personName: String(r.person_name),
      note: (r.note as string | null) ?? null,
      missed: (r.missed as string[] | null) ?? [],
      checklistVersion: String(r.checklist_version),
      recordedByName: String(r.recorded_by_name),
      recordedAt: String(r.recorded_at),
    })),
  };
}
