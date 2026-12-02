import { NextResponse } from "next/server";
import { openMessageForCode } from "@/lib/missio/sunday-feedback/open-link/copy";
import { isOpenLinkEnabled } from "@/lib/missio/sunday-feedback/open-link/flags";
import { openLinkLimit } from "@/lib/missio/sunday-feedback/open-link/limit";
import { submitOpenLinkFeedback } from "@/lib/missio/sunday-feedback/open-link/submit";
import { OPEN_BODY_MAX_BYTES, emptyOpenDraft, type OpenLinkDraft } from "@/lib/missio/sunday-feedback/open-link/validate";
import { readBodyWithLimit } from "@/lib/missio/sunday-feedback/server/body";

// POST /api/missio/sunday-feedback/open  { sunday, teamKind, name, overall?, details?, website? }
//
// Public (middleware allow-list for /api/missio/sunday-feedback): the open
// Sunday feedback link. No login and no token; the Sunday date is checked
// against the link window, and the whole route is off unless
// MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED is the exact string "true".
//   200 { ok: true }
//   400 { error, code: "invalid_input", fieldErrors }
//   403 { error, code: "preview_writes_disabled" }
//   404 { error, code: "invalid_sunday" | "link_closed" }   (flag on)
//   404 (empty body, no code)                                (flag off: nothing to tell it from any missing route)
//   413 { error, code: "payload_too_large" }   (body over 16 KiB, refused before parsing)
//   429 { error, code: "rate_limited" }        (per IP; Retry-After set)
//   503 { error, code: "unavailable" }

export const dynamic = "force-dynamic";

function reply(body: Record<string, unknown>, status: number) {
  const res = NextResponse.json(body, { status });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** A disabled route answers like a missing one: no body, no code. */
function notFound() {
  const res = new NextResponse(null, { status: 404 });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

function fail(code: string, status: number) {
  return reply({ error: openMessageForCode(code), code }, status);
}

function asDraft(raw: Record<string, unknown>): OpenLinkDraft {
  return {
    ...emptyOpenDraft(),
    teamKind: typeof raw.teamKind === "string" ? raw.teamKind : "",
    name: typeof raw.name === "string" ? raw.name : "",
    overall: typeof raw.overall === "number" || typeof raw.overall === "string" ? raw.overall : null,
    details: typeof raw.details === "string" ? raw.details : "",
    website: typeof raw.website === "string" ? raw.website : "",
  };
}

export async function POST(request: Request) {
  if (!isOpenLinkEnabled()) return notFound();

  const limited = await openLinkLimit(request);
  if (limited) return limited;

  const text = await readBodyWithLimit(request, OPEN_BODY_MAX_BYTES);
  if (text === null) return fail("payload_too_large", 413);
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = text ? JSON.parse(text) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
  } catch {
    raw = {};
  }

  const result = await submitOpenLinkFeedback({ sunday: raw.sunday, draft: asDraft(raw) });
  if (result.ok) return reply({ ok: true }, 200);
  if (result.code === "not_found") return notFound();
  return reply(
    {
      error: openMessageForCode(result.code),
      code: result.code,
      ...(result.fieldErrors ? { fieldErrors: result.fieldErrors } : {}),
    },
    result.status,
  );
}
