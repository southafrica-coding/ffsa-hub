// POST /api/departments/operations/access — every Building Access action.
//
// Body: { action, ...fields } (see lib/operations/building-access/handlers).
// LIVE: the signed-in user's RLS client, the rules in service.ts, then
// Slack (production only, see slack.ts).
// DEMO (preview, or 486 missing off production): the body carries
// demoState; the same rules run on it in memory and the new state comes
// back. No database read or write, no Slack. Never on production.

import { after, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthedUser } from "@/lib/api-auth";
import { previewWriteRefusal } from "@/lib/preview-writes";
import { OPERATIONS_DEPARTMENT_SLUG } from "@/lib/operations/access";
import { resolveApiMode } from "@/lib/operations/building-access/context";
import { demoModeAllowed, parseDemoState } from "@/lib/operations/building-access/demo";
import { DemoStore } from "@/lib/operations/building-access/demo-store";
import { isAccessAction, runAccessAction } from "@/lib/operations/building-access/handlers";
import { notifyAccessEvents } from "@/lib/operations/building-access/slack";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (slug !== OPERATIONS_DEPARTMENT_SLUG) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    const raw = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("bad");
    body = raw as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!isAccessAction(body.action)) return NextResponse.json({ error: "Unknown action" }, { status: 400 });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? request.headers.get("x-real-ip") ?? null;
  // school_request is the one action open to any signed-in person (a school leader not on the list yet).
  const mode = await resolveApiMode(supabase, user.id, process.env, { entry: body.action === "school_request" });

  if (mode.mode === "demo") {
    // Belt and braces: resolveApiMode never says demo on production.
    if (!demoModeAllowed()) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const state = parseDemoState(body.demoState);
    if (!state) return NextResponse.json({ error: "Demo state missing. Reload the page." }, { status: 400 });
    const store = new DemoStore(state);
    const result = await runAccessAction(store, state.viewer, body.action, body, { ip: null, areas: state.areas });
    if (!result.ok) return NextResponse.json({ error: result.error, demoState: store.state }, { status: result.status });
    return NextResponse.json({ ok: true, id: result.id, demo: true, demoState: store.state });
  }

  if (mode.mode === "not_set_up") return NextResponse.json({ error: "Building access isn't set up yet." }, { status: 503 });
  if (mode.mode === "no_access") return NextResponse.json({ error: "Not found" }, { status: 404 });

  const refusal = previewWriteRefusal();
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });

  const world = body.action === "alarm" ? await mode.store.load() : null;
  const result = await runAccessAction(mode.store, mode.viewer, body.action, body, { ip, areas: world?.areas });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  if (result.events.length) after(() => notifyAccessEvents(supabase, result.events));
  return NextResponse.json({ ok: true, id: result.id });
}
