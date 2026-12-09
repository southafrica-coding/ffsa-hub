// Legal helper background tasks (migration 450). Server-only: the runner
// and the spending-guard read. The pure state rules the screens use are in
// task-state.ts (re-exported here).
//
// A task runs in its OWN request (POST /api/legal/helper/tasks or
// .../tasks/[id] {action: "run"}), after the reply, via next/server
// after(), AS THE PERSON WHO STARTED IT. So it gets a full time budget,
// RLS applies to every step, and closing the page doesn't stop it.

import { progressFor, runLegalHelper } from "./run";
import type { TaskRow } from "./task-state";
export * from "./task-state";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

/** Time a run may use inside one 300 s request, leaving room to save. */
export const TASK_BUDGET_MS = 270_000;

/** This person's tasks from the last 24 hours, for the spending guard. Read as the user. */
export async function recentTasksOf(supabase: Client, userId: string) {
  const { data } = await supabase
    .from("legal_helper_tasks")
    .select("id, status, heartbeat_at, created_at, queued_at")
    .eq("created_by", userId)
    .gte("created_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString());
  return (data ?? []) as Array<Pick<TaskRow, "id" | "status" | "heartbeat_at" | "created_at" | "queued_at">>;
}

/**
 * Claims a queued task and works on it. Safe to call twice: only one call
 * wins the claim (status queued → running in one conditional update).
 *
 * The database owns the clock (migration 450): it stamps started_at,
 * finished_at and every heartbeat with now(), counts the attempt, refuses a
 * claim when two tasks are already working, and only lets the person who
 * started the task change it. The runner writes status, progress, result,
 * draft_ids, error and heartbeat_at only.
 */
export async function runTask(args: {
  supabase: Client;
  userId: string;
  userName: string | null;
  isOwner: boolean;
  taskId: string;
}): Promise<void> {
  const { supabase, taskId } = args;
  const now = () => new Date().toISOString();

  const { data: claimed } = await supabase
    .from("legal_helper_tasks")
    .update({ status: "running", progress: "Starting", error: null })
    .eq("id", taskId)
    .eq("status", "queued")
    .eq("created_by", args.userId)
    .select("id, request")
    .maybeSingle();
  // Someone else has it, it isn't queued, it isn't ours, or two are
  // already working (the database refused the claim).
  if (!claimed) return;

  try {
    const run = await runLegalHelper({
      supabase,
      userId: args.userId,
      userName: args.userName,
      isOwner: args.isOwner,
      messages: [{ role: "user", content: claimed.request }],
      mode: "task",
      budgetMs: TASK_BUDGET_MS,
      onTurn: async (names) => {
        const { data, error } = await supabase
          .from("legal_helper_tasks")
          .update({ heartbeat_at: now(), progress: progressFor(names) })
          .eq("id", taskId)
          .select("status")
          .maybeSingle();
        // Stop if it was stopped, removed, or can't be written any more:
        // never keep spending on a task nobody can see.
        return Boolean(error) || !data || data.status !== "running";
      },
    });
    console.info(`[legal-helper] task=${taskId} in=${run.inputTokens} out=${run.outputTokens} stopped=${run.stopped ?? "-"}`);
    if (run.stopped === "cancelled") return; // the row already says cancelled
    await supabase
      .from("legal_helper_tasks")
      .update({
        status: run.stopped === "refusal" ? "failed" : "done",
        result: run.answer.slice(0, 20000),
        draft_ids: run.drafts.map((d) => d.id).slice(0, 50),
        error: run.stopped === "refusal" ? "The helper declined this task." : null,
        progress: null,
        heartbeat_at: now(),
      })
      .eq("id", taskId)
      .eq("status", "running");
  } catch (e) {
    console.error("[legal-helper] task failed", taskId, e);
    await supabase
      .from("legal_helper_tasks")
      .update({ status: "failed", error: "The task stopped with an error. Run it again.", progress: null })
      .eq("id", taskId)
      .eq("status", "running");
  }
}
