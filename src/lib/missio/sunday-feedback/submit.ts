import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { missioSundayFeedbackEnabled, type EnvMap, type SundayFeedbackFlags } from "./flags";
import { hashSundayFeedbackToken, tokenLooksValid } from "./hash";
import { inviteIsOpen } from "./load";
import { storedTeamName } from "./server/team-name";
import { supabaseSundayFeedbackStore, type SundayFeedbackStore } from "./server/store";
import { resolveTeamKind } from "./teams";
import { validateSundayFeedback, type FieldErrors, type SundayFeedbackDraft } from "./validate";
import { FIELD_ERROR } from "./copy";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type SubmitSundayFeedbackResult =
  | { ok: true; status: "submitted" }
  | { ok: false; status: number; code: string; fieldErrors?: FieldErrors };

/** Same answer for unknown, malformed, pending, used, expired and cancelled tokens. */
const INVALID: SubmitSundayFeedbackResult = { ok: false, status: 404, code: "invalid_token" };

/** 472's 16 KiB CHECK on team_answers, if the app check ever lets one through. */
const TEAM_ANSWERS_SIZE_CHECK = "missio_sunday_feedback_team_answers_size";

/**
 * Save one Sunday note from the public form. In order:
 *   1. flag off → 404 flag_off; preview deployment → 403 (no DB call for either)
 *   2. token shape, then lookup by SHA-256 hash only; the invite must be
 *      sent or reminded, unexpired, with a matching hash → else 404 invalid_token
 *   3. validate the answers (field errors → 400 invalid_input)
 *   4. claim the invite (sent/reminded → submitted, still unexpired, same hash)
 *      with one conditional UPDATE, then insert the note. A second submit, or
 *      two at once, lose the claim and get 404 invalid_token: links are
 *      single-use. If the insert fails the claim is undone.
 * Every read and write goes through the service-role client (472 is FORCE
 * RLS). Org, plan, team and person always come from the invite, never the body.
 */
export async function submitSundayFeedback(
  rawToken: string,
  draft: SundayFeedbackDraft,
  options: { db?: Client; now?: Date; env?: EnvMap; flags?: SundayFeedbackFlags; store?: SundayFeedbackStore } = {},
): Promise<SubmitSundayFeedbackResult> {
  const env = options.env ?? process.env;
  if (!missioSundayFeedbackEnabled(env, options.flags)) {
    return { ok: false, status: 404, code: "flag_off" };
  }
  if (previewWritesDisabled(env as NodeJS.ProcessEnv)) {
    return { ok: false, status: 403, code: "preview_writes_disabled" };
  }

  const raw = rawToken?.trim() ?? "";
  if (!tokenLooksValid(raw)) return INVALID;
  const tokenHash = hashSundayFeedbackToken(raw);

  const db = options.db ?? createAdminClient();
  const store = options.store ?? supabaseSundayFeedbackStore(db);
  const now = options.now ?? new Date();

  try {
    const invite = await store.findInviteByTokenHash(tokenHash);
    if (!invite || !inviteIsOpen(invite, tokenHash, now)) return INVALID;

    // invites.team_name (472), stored at send time; no 460 team-map read.
    const kind = resolveTeamKind({ hubTeamId: invite.hub_team_id, pcoTeamName: storedTeamName(invite.team_name) });
    const checked = validateSundayFeedback(draft, kind);
    if (!checked.ok || !checked.payload) {
      return { ok: false, status: 400, code: "invalid_input", fieldErrors: checked.fieldErrors };
    }
    const payload = checked.payload;

    const at = now.toISOString();
    const previous = await store.claimSubmit(invite.id, { tokenHash, at });
    if (!previous) return INVALID;

    const written = await store.insertFeedback({
      invite,
      rating: payload.rating,
      wentWell: payload.wentWell,
      improve: payload.improve,
      issues: payload.issues,
      celebrateFollowup: payload.celebrateFollowup,
      teamAnswers: payload.teamAnswers,
      submittedAt: at,
    });
    if (!written.ok) {
      await store.revertSubmit(invite.id, { previous, at });
      if (written.code === "23514" && written.constraint === TEAM_ANSWERS_SIZE_CHECK) {
        return { ok: false, status: 400, code: "invalid_input", fieldErrors: { teamAnswers: FIELD_ERROR.teamAnswersTooLarge } };
      }
      if (written.code === "23514" && written.constraint === "missio_sunday_feedback_celebrate_followup_len") {
        return { ok: false, status: 400, code: "invalid_input", fieldErrors: { personNote: FIELD_ERROR.celebrate } };
      }
      console.error("[missio-sunday-feedback] submit write failed", written.code);
      return { ok: false, status: 503, code: "unavailable" };
    }
    return { ok: true, status: "submitted" };
  } catch (error) {
    console.error("[missio-sunday-feedback] submit failed", error instanceof Error ? error.name : "unknown");
    return { ok: false, status: 503, code: "unavailable" };
  }
}
