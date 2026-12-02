import "server-only";
import { NextResponse } from "next/server";
import { sundayFeedbackActive, sundayFeedbackSummaryActive } from "../flags";
import { liveRunDeps, liveSummaryDeps } from "./live";
import { runSundayFeedbackRemind, runSundayFeedbackSend, runSundayFeedbackSummary } from "./run";
import type { SundayFeedbackStep } from "./schedule";

/**
 * Shared handler for the three cron routes. Same auth as the other crons:
 * `Authorization: Bearer ${CRON_SECRET}`, and every call is refused when
 * CRON_SECRET isn't set. The routes are scheduled in vercel.json (Mon 08:00,
 * Mon 18:00 and Tue 08:00 SAST). With the flags off it answers
 * { status: "off" } before building any client, so the schedule does nothing
 * until the env flags are the exact string "true" (send/remind: both WhatsApp and PCO
 * flags; the read-only summary step: those OR the open-link flag). Responses carry counts only.
 */
export async function handleSundayFeedbackCron(request: Request, step: SundayFeedbackStep): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // The summary step is read-only (counts, no sends), so it also runs when only
  // the open link is on. Send and remind still need both WhatsApp and PCO flags.
  if (step === "summary") {
    if (!sundayFeedbackSummaryActive()) return NextResponse.json({ status: "off" });
    const summary = await runSundayFeedbackSummary(liveSummaryDeps());
    return NextResponse.json(summary, { status: summary.status === "error" ? 500 : 200 });
  }
  if (!sundayFeedbackActive()) return NextResponse.json({ status: "off" });
  const deps = liveRunDeps();
  const result = step === "send" ? await runSundayFeedbackSend(deps) : await runSundayFeedbackRemind(deps);
  return NextResponse.json(result, { status: result.status === "error" ? 500 : 200 });
}
