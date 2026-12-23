import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { authorizeLmsGrader } from "@/lib/lms/auth";
import { runDueDateReminders } from "@/lib/lms/notifications";

function hasValidCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (header.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}

export async function POST(request: NextRequest) {
  const isCron = hasValidCronSecret(request);
  if (!isCron) {
    const auth = await authorizeLmsGrader();
    if ("response" in auth) return auth.response;
    if (auth.access.scope !== "all") {
      return NextResponse.json(
        { error: "Only unscoped Training staff or cron may trigger due-date reminders" },
        { status: 403 }
      );
    }
  }

  const body = (await request.json().catch(() => ({}))) as {
    windowHours?: unknown;
    dryRun?: unknown;
  };

  let windowHours = 24;
  if (body.windowHours !== undefined) {
    const parsed = Number(body.windowHours);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 168) {
      return NextResponse.json(
        { error: "windowHours must be between 1 and 168" },
        { status: 400 }
      );
    }
    windowHours = parsed;
  }

  // Safe default: dryRun = true for manual calls unless explicitly set false
  const dryRun = typeof body.dryRun === "boolean" ? body.dryRun : !isCron;

  const summary = await runDueDateReminders(
    { windowHours },
    { dryRun }
  );

  return NextResponse.json(summary);
}
