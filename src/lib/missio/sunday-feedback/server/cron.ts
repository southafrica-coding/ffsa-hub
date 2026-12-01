import "server-only";
import { NextResponse } from "next/server";
import { sundayFeedbackActive } from "../flags";
import { liveRunDeps } from "./live";
import { runSundayFeedbackRemind, runSundayFeedbackSend, runSundayFeedbackSummary } from "./run";
import type { SundayFeedbackStep } from "./schedule";

/**
 * Shared handler for the three cron routes. Same auth as the other crons:
 * `Authorization: Bearer ${CRON_SECRET}`, and every call is refused when
 * CRON_SECRET isn't set. The routes are NOT in vercel.json (go-live is Jack's
 * call). With the flags off it answers { status: "off" } before building any
 * client. Responses carry counts only.
 */
export async function handleSundayFeedbackCron(request: Request, step: SundayFeedbackStep): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!sundayFeedbackActive()) return NextResponse.json({ status: "off" });
  const deps = liveRunDeps();
  const result =
    step === "send"
      ? await runSundayFeedbackSend(deps)
      : step === "remind"
        ? await runSundayFeedbackRemind(deps)
        : await runSundayFeedbackSummary(deps);
  return NextResponse.json(result, { status: result.status === "error" ? 500 : 200 });
}
