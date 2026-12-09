import { NextResponse } from "next/server";
import { serveAvailabilityLimit } from "@/lib/missio/availability/limit";
import { messageForCode } from "@/lib/missio/sunday-feedback/copy";
import { missioSundayFeedbackEnabled } from "@/lib/missio/sunday-feedback/flags";
import { hashSundayFeedbackToken, tokenLooksValid } from "@/lib/missio/sunday-feedback/hash";
import { readBodyWithLimit } from "@/lib/missio/sunday-feedback/server/body";
import { submitSundayFeedback } from "@/lib/missio/sunday-feedback/submit";
import { SUBMIT_BODY_MAX_BYTES, emptyDraft, type SundayFeedbackDraft } from "@/lib/missio/sunday-feedback/validate";

// POST /api/missio/sunday-feedback/:token  { rating, wentWell, improve, issues?, personName?, personNote?, teamAnswers? }
//
// Public (middleware allow-list): the Sunday team-lead feedback link. No
// login; the token is the only key and is never logged. Responses:
//   200 { ok: true }
//   400 { error, code: "invalid_input", fieldErrors }
//   403 { error, code: "preview_writes_disabled" }
//   404 { error, code: "flag_off" | "invalid_token" }   (invalid_token for unknown, used, expired or cancelled links)
//   413 { error, code: "payload_too_large" }            (body over SUBMIT_BODY_MAX_BYTES, refused before parsing)
//   429 { error, code: "rate_limited" }                 (per token hash, then per IP; Retry-After set)
//   503 { error, code: "unavailable" }

export const dynamic = "force-dynamic";

function reply(body: Record<string, unknown>, status: number, headers?: HeadersInit) {
  const res = NextResponse.json(body, { status, headers });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

function fail(code: string, status: number) {
  return reply({ error: messageForCode(code), code }, status);
}

function asDraft(body: unknown): SundayFeedbackDraft {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const teamAnswers =
    raw.teamAnswers && typeof raw.teamAnswers === "object" && !Array.isArray(raw.teamAnswers)
      ? Object.fromEntries(Object.entries(raw.teamAnswers as Record<string, unknown>).map(([key, value]) => [key, value == null ? "" : String(value)]))
      : {};
  return {
    ...emptyDraft(),
    rating: typeof raw.rating === "number" ? raw.rating : typeof raw.rating === "string" && raw.rating.trim() ? Number(raw.rating) : null,
    wentWell: typeof raw.wentWell === "string" ? raw.wentWell : "",
    improve: typeof raw.improve === "string" ? raw.improve : "",
    issues: typeof raw.issues === "string" ? raw.issues : "",
    personName: typeof raw.personName === "string" ? raw.personName : "",
    personNote: typeof raw.personNote === "string" ? raw.personNote : "",
    teamAnswers,
  };
}

export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  if (!missioSundayFeedbackEnabled()) return fail("flag_off", 404);

  const { token } = await context.params;
  const raw = token?.trim() ?? "";
  // Per token hash (never the raw token), then per IP.
  const limited = await serveAvailabilityLimit(request, "write", tokenLooksValid(raw) ? hashSundayFeedbackToken(raw) : undefined);
  if (limited) {
    return reply({ error: messageForCode("rate_limited"), code: "rate_limited" }, 429, {
      "Retry-After": limited.headers.get("Retry-After") ?? "60",
    });
  }

  const text = await readBodyWithLimit(request, SUBMIT_BODY_MAX_BYTES);
  if (text === null) return fail("payload_too_large", 413);
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = {};
  }

  const result = await submitSundayFeedback(raw, asDraft(body));
  if (result.ok) return reply({ ok: true }, 200);
  return reply(
    {
      error: messageForCode(result.code),
      code: result.code,
      ...(result.fieldErrors ? { fieldErrors: result.fieldErrors } : {}),
    },
    result.status,
  );
}
