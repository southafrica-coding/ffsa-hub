import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { bad, fleetAuth, readJson } from "@/lib/fleet/api";
import { fleetAskDailyTokens, fleetAskEnabled, fleetAskModel } from "@/lib/fleet/ask/enabled";
import { ASK_LIMITS, answerAsk, parseAskMessages, type CreateMessage } from "@/lib/fleet/ask/run";
import { loadFleet } from "@/lib/fleet/load";
import { getRateLimiter, retryAfterSeconds } from "@/lib/rate-limit";
import { logAssistantQuery, sumAssistantTokensSince } from "@/services/ai-assistant";
import { getFleetFixes, getFleetInspections, getFleetOdometerReadings, getFleetVisit } from "@/services/fleet";

// POST /api/vehicles/fleet/ask — Fleet Ask (SPEC 5.11, HUB-PLAN PR 7).
// Body: { messages: [{ role: "user" | "assistant", content: string }] }, the last one the
// new question. Returns { answer, proposals, links }.
//
// Off (404) unless FLEET_ASK_ENABLED=true and ANTHROPIC_API_KEY is set. Runs as the signed-in
// user: Fleet's data is read through their own client (RLS), viewers only get the tools that
// read, and nothing is written here. A change comes back as a proposal, which the page sends
// to Fleet's own route only when the user taps its button.
//
// Cost: a rolling 24 h token budget per person (fails closed if the log can't be read),
// logged to ai_assistant_queries with the Hub assistant (page_path
// "/bookings/vehicles/fleet#ask"), and 30 questions per 10 minutes.

export const maxDuration = 60;

const PAGE = "/bookings/vehicles/fleet#ask";

let anthropic: Anthropic | null = null;
const client = () => (anthropic ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }));

export async function POST(request: Request) {
  if (!fleetAskEnabled()) return bad("Ask isn’t switched on.", 404);
  const auth = await fleetAuth("view");
  if (!auth.ok) return auth.response;
  const { supabase, user, access } = auth;

  const body = await readJson<{ messages?: unknown }>(request);
  const messages = parseAskMessages(body?.messages);
  if (!messages) return bad("Invalid messages");

  const limit = await getRateLimiter().hit(`fleet-ask:${user.id}`, { limit: 30, windowSeconds: 600 });
  if (!limit.allowed)
    return NextResponse.json(
      { error: "That’s a lot of questions at once. Try again in a few minutes." },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds(limit)) } }
    );
  // The daily budget fails closed (Jack's review of #793): if the log can't be read, Ask
  // doesn't run, so a broken log can never mean unmetered use.
  const used = await sumAssistantTokensSince(supabase, user.id, new Date(Date.now() - 24 * 3600e3));
  if (used.error) {
    console.error("[fleet-ask] budget log unreadable");
    return NextResponse.json({ error: "Ask can’t check today’s limit just now. Try again in a few minutes." }, { status: 503 });
  }
  if (used.tokens >= fleetAskDailyTokens())
    return NextResponse.json({ error: "You’ve reached today’s limit for Ask. It frees up over the next 24 hours." }, { status: 429 });

  let fleet;
  try {
    fleet = await loadFleet(supabase);
  } catch (e) {
    console.error("[fleet-ask] load failed:", (e as Error).message);
    return NextResponse.json({ error: "Fleet couldn’t be read. Try again." }, { status: 500 });
  }

  const model = fleetAskModel();
  // Claude Opus 5.5 thinks adaptively on its own; low effort keeps answers quick. If a safety
  // check declines a question, the server-side fallback re-runs it on Anthropic's default
  // fallback model in the same call.
  const create: CreateMessage = ({ system, tools, messages: convo }) =>
    client().beta.messages.create({
      model,
      max_tokens: ASK_LIMITS.maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system,
      tools,
      messages: convo,
    } as Parameters<ReturnType<typeof client>["beta"]["messages"]["create"]>[0]) as ReturnType<CreateMessage>;

  const t0 = Date.now();
  const question = messages[messages.length - 1].content;
  let result: Awaited<ReturnType<typeof answerAsk>> | null = null;
  try {
    result = await answerAsk({
      F: fleet.F,
      canManage: access.canManage,
      coordinator: fleet.coordinator?.name,
      messages,
      create,
      deps: {
        async visitRow(id) {
          const { data } = await getFleetVisit(supabase, id);
          return data ?? null;
        },
        async history(vehicleId) {
          const [ins, odo, fixes] = await Promise.all([
            getFleetInspections(supabase, { vehicleId, limit: 15 }),
            getFleetOdometerReadings(supabase, vehicleId),
            getFleetFixes(supabase, vehicleId),
          ]);
          return { inspections: ins.data ?? [], odometer: (odo.data ?? []).slice(0, 15), fixes: (fixes.data ?? []).slice(0, 15) };
        },
      },
    });
  } catch (e) {
    console.error("[fleet-ask] run failed:", (e as Error).message);
  }

  await logAssistantQuery(supabase, {
    user_id: user.id,
    page_path: PAGE,
    question,
    tool_calls: result?.toolCalls ?? [],
    answer: result?.answer ?? null,
    model_used: result?.model || model,
    input_tokens: result?.inputTokens ?? 0,
    output_tokens: result?.outputTokens ?? 0,
    latency_ms: Date.now() - t0,
  }).then(
    ({ error }: { error: { message: string } | null }) => error && console.error("[fleet-ask] log failed:", error.message),
    (e: unknown) => console.error("[fleet-ask] log failed:", e)
  );

  if (!result) return NextResponse.json({ error: "Ask couldn’t answer just now. Try again." }, { status: 502 });
  return NextResponse.json({ answer: result.answer, proposals: result.proposals, links: result.links });
}
