import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { isOpenLinkEnabled, type OpenLinkEnv } from "./flags";
import { supabaseOpenLinkStore, type OpenLinkStore } from "./store";
import { checkOpenSunday } from "./window";
import { OPEN_FIELD_ERROR } from "./copy";
import { validateOpenLink, type OpenLinkDraft, type OpenLinkFieldErrors } from "./validate";

export type OpenLinkSubmitResult =
  | { ok: true; status: "submitted" }
  | { ok: false; status: number; code: string; fieldErrors?: OpenLinkFieldErrors };

/** 472's 16 KiB CHECK on team_answers, if the app check ever lets one through. */
const TEAM_ANSWERS_SIZE_CHECK = "missio_sunday_feedback_team_answers_size";

/**
 * Save one note from the open link. In order:
 *   1. open-link flag off → a plain 404 (code "not_found", which the route sends with no body
 *      so a disabled route can't be told apart); preview deployment → 403 (no DB call for either)
 *   2. honeypot filled → pretend success, write nothing
 *   3. the Sunday must be a real Sunday, not after today (SAST), and inside the
 *      link window (to Saturday 23:59:59 SAST) → else 404 invalid_sunday / link_closed
 *   4. validate team, name, rating, details → else 400 invalid_input
 *   5. service-role write, append-only: every submission is its own row and an
 *      earlier one is never updated. Only a byte-for-byte repeat from the same
 *      person within two minutes (a double click) is not stored twice.
 * The org is the Missio org, resolved here; nothing about org, source or
 * ids comes from the request.
 */
export async function submitOpenLinkFeedback(
  input: { sunday: unknown; draft: OpenLinkDraft },
  options: { store?: OpenLinkStore; now?: Date; env?: OpenLinkEnv } = {},
): Promise<OpenLinkSubmitResult> {
  const env = options.env ?? process.env;
  if (!isOpenLinkEnabled(env)) return { ok: false, status: 404, code: "not_found" };
  if (previewWritesDisabled(env as NodeJS.ProcessEnv)) return { ok: false, status: 403, code: "preview_writes_disabled" };

  if (typeof input.draft.website === "string" && input.draft.website.trim() !== "") {
    return { ok: true, status: "submitted" };
  }

  const now = options.now ?? new Date();
  const day = checkOpenSunday(input.sunday, now);
  if (!day.ok) {
    return { ok: false, status: 404, code: day.reason === "expired" ? "link_closed" : "invalid_sunday" };
  }

  const checked = validateOpenLink(input.draft);
  if (!checked.ok) return { ok: false, status: 400, code: "invalid_input", fieldErrors: checked.fieldErrors };

  try {
    const store = options.store ?? supabaseOpenLinkStore(createAdminClient());
    const orgId = await store.missioOrgId();
    if (!orgId) return { ok: false, status: 503, code: "unavailable" };
    const saved = await store.save({ orgId, sunday: day.sunday, at: now.toISOString(), payload: checked.payload });
    if (saved.ok) return { ok: true, status: "submitted" };
    if (saved.code === "23514" && saved.constraint === TEAM_ANSWERS_SIZE_CHECK) {
      return { ok: false, status: 400, code: "invalid_input", fieldErrors: { details: OPEN_FIELD_ERROR.details } };
    }
    console.error("[missio-sunday-feedback-open] write failed", saved.code);
    return { ok: false, status: 503, code: "unavailable" };
  } catch (error) {
    console.error("[missio-sunday-feedback-open] submit failed", error instanceof Error ? error.name : "unknown");
    return { ok: false, status: 503, code: "unavailable" };
  }
}
