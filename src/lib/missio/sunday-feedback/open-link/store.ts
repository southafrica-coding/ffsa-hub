import "server-only";
import { supabaseSundayFeedbackStore } from "../server/store";
import type { OpenLinkPayload } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type OpenLinkSave = { orgId: string; sunday: string; at: string; payload: OpenLinkPayload };
/** duplicate: an identical note from the same person landed moments ago, so this one was not stored again. */
export type OpenLinkSaveResult =
  | { ok: true; duplicate: boolean }
  | { ok: false; code: string; constraint: string | null };

export interface OpenLinkStore {
  missioOrgId(): Promise<string | null>;
  /**
   * Append-only: every submission is its own row and nothing ever updates or
   * overwrites an earlier one. The only thing that is not stored is a
   * byte-for-byte repeat of the same person's note within
   * OPEN_DUPLICATE_WINDOW_SECONDS (a double click or a retry).
   */
  save(row: OpenLinkSave): Promise<OpenLinkSaveResult>;
}

/** A repeat of the same person + team + Sunday + answers inside this window is a double-submit, not a new entry. */
export const OPEN_DUPLICATE_WINDOW_SECONDS = 120;

const FEEDBACK = "missio_sunday_feedback";

function failure(error: { code?: string | null; message?: string | null }): OpenLinkSaveResult {
  const named = /constraint "([a-z0-9_]{1,63})"/.exec(String(error.message ?? ""));
  return { ok: false, code: String(error.code ?? "db error"), constraint: named?.[1] ?? null };
}

/** JSON with sorted keys, so jsonb's key order can't make two equal notes look different. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Service role only: 472 is FORCE RLS and anon has no grants. */
export function supabaseOpenLinkStore(admin: Client): OpenLinkStore {
  const base = supabaseSundayFeedbackStore(admin);
  return {
    missioOrgId: () => base.missioOrgId(),

    async save({ orgId, sunday, at, payload }) {
      const key = {
        org_id: orgId,
        service_date: sunday,
        source: "open_link",
        team_kind: payload.teamKind,
        submitter_key: payload.nameKey,
      };

      // Double-submit guard (read only). If this read fails we still insert: losing a note is worse than a repeat.
      const cutoff = new Date(Date.parse(at) - OPEN_DUPLICATE_WINDOW_SECONDS * 1000).toISOString();
      const recent = await admin.from(FEEDBACK).select("id, rating, team_answers").match(key).gte("submitted_at", cutoff).limit(20);
      if (!recent.error) {
        const wanted = canonical({ rating: payload.overall, answers: payload.teamAnswers });
        const same = (recent.data ?? []).some(
          (row: { rating: number | null; team_answers: unknown }) => canonical({ rating: row.rating, answers: row.team_answers ?? {} }) === wanted,
        );
        if (same) return { ok: true, duplicate: true };
      }

      // A plain insert. Before migration 478 the old unique index is still there and a second note from the same
      // person for the same team and Sunday fails with 23505 (reported as a failure, never as an update).
      const inserted = await admin.from(FEEDBACK).insert({
        ...key,
        rating: payload.overall,
        team_answers: payload.teamAnswers,
        submitter_name: payload.name,
        submitted_at: at,
      });
      if (!inserted.error) return { ok: true, duplicate: false };
      return failure(inserted.error);
    },
  };
}
