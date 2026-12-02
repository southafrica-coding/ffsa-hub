import "server-only";
import { supabaseSundayFeedbackStore } from "../server/store";
import type { OpenLinkPayload } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type OpenLinkSave = { orgId: string; sunday: string; at: string; payload: OpenLinkPayload };
export type OpenLinkSaveResult =
  | { ok: true; updated: boolean }
  | { ok: false; code: string; constraint: string | null };

export interface OpenLinkStore {
  missioOrgId(): Promise<string | null>;
  /** One row per org + Sunday + team + person-name: a repeat entry updates that row. */
  save(row: OpenLinkSave): Promise<OpenLinkSaveResult>;
}

const FEEDBACK = "missio_sunday_feedback";

function failure(error: { code?: string | null; message?: string | null }): OpenLinkSaveResult {
  const named = /constraint "([a-z0-9_]{1,63})"/.exec(String(error.message ?? ""));
  return { ok: false, code: String(error.code ?? "db error"), constraint: named?.[1] ?? null };
}

/** Service role only: 472 is FORCE RLS and anon has no grants. */
export function supabaseOpenLinkStore(admin: Client): OpenLinkStore {
  const base = supabaseSundayFeedbackStore(admin);
  return {
    missioOrgId: () => base.missioOrgId(),

    async save({ orgId, sunday, at, payload }) {
      const values = {
        rating: payload.overall,
        team_answers: payload.teamAnswers,
        submitter_name: payload.name,
        submitted_at: at,
      };
      const key = {
        org_id: orgId,
        service_date: sunday,
        source: "open_link",
        team_kind: payload.teamKind,
        submitter_key: payload.nameKey,
      };

      const update = async (): Promise<OpenLinkSaveResult | null> => {
        const res = await admin.from(FEEDBACK).update(values).match(key).select("id");
        if (res.error) return failure(res.error);
        return (res.data?.length ?? 0) > 0 ? { ok: true, updated: true } : null;
      };

      const first = await update();
      if (first) return first;
      const inserted = await admin.from(FEEDBACK).insert({ ...key, ...values });
      if (!inserted.error) return { ok: true, updated: false };
      // Two entries at once: the partial unique index lets one win; the other updates it.
      if (inserted.error.code === "23505") return (await update()) ?? failure(inserted.error);
      return failure(inserted.error);
    },
  };
}
