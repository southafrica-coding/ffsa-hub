import { NextResponse } from "next/server";
import { connectClientIp, padToFloor, readCappedBody, readHulcConnectCard, submitHulcConnect } from "@/lib/hulc/connect";
import { hulcConnectCardOpen } from "@/lib/hulc/flags";
import { hulcErrorBody } from "@/lib/hulc/http";
import { createAdminClient } from "@/lib/supabase/admin";

// GET /api/hulc/connect?token=   the card header: { campusName, nightName, nightDate } only.
// POST /api/hulc/connect
//
// Public. No session. 404 card_closed while HULC_CONNECT_CARD_LIVE is not
// "true", or HULC_TURNSTILE_SECRET_KEY or HULC_TURNSTILE_HOSTNAMES is missing (checked first,
// before the body is read). Success is exactly 201 { ok: true }. Every answer after that
// check is held to the response floor (a code constant, 1000 ms; timing, S2), including a
// thrown exception. See src/lib/hulc/connect.ts.

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  if (!hulcConnectCardOpen()) return NextResponse.json(hulcErrorBody("card_closed"), { status: 404, headers: NO_STORE });
  // S2: every answer (success, refusal, honeypot) takes at least the floor, so
  // the response time can't tell a new number from a known one.
  const startedAt = Date.now();
  try {
    const read = await readCappedBody(request);
    if (!("value" in read)) {
      const failed = read as Extract<typeof read, { ok: false }>;
      return NextResponse.json(failed.body, { status: failed.status, headers: NO_STORE });
    }
    const result = await submitHulcConnect({
      body: read.value,
      ip: connectClientIp(request),
      adminClient: createAdminClient,
    });
    if (!result.ok) return NextResponse.json(result.body, { status: result.status, headers: { ...NO_STORE, ...result.headers } });
    return NextResponse.json({ ok: true }, { status: 201, headers: NO_STORE });
  } finally {
    // S2: also on an uncaught exception, so a throw can't be told apart by speed.
    await padToFloor(startedAt);
  }
}

export async function GET(request: Request) {
  if (!hulcConnectCardOpen()) return NextResponse.json(hulcErrorBody("card_closed"), { status: 404, headers: NO_STORE });
  const token = new URL(request.url).searchParams.get("token");
  const result = await readHulcConnectCard({ token, ip: connectClientIp(request), adminClient: createAdminClient });
  if (!result.ok) return NextResponse.json(result.body, { status: result.status, headers: { ...NO_STORE, ...result.headers } });
  return NextResponse.json(result.card, { status: 200, headers: NO_STORE });
}
