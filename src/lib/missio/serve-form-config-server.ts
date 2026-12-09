import "server-only";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { isMissingServeFormConfigTable } from "@/lib/missio/serve-join/errors";
import {
  defaultServeFormConfig,
  missingRequiredTeamIds,
  parseServeFormConfig,
  requiredServeFormTeamIds,
  validateServeFormConfig,
  type ServeFormConfig,
} from "@/lib/missio/serve-form-config";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

type Fail = { ok: false; status: number; code: string; error: string };
type Ok<T> = { ok: true; body: T };

function fail(status: number, code: string, error: string): Fail {
  return { ok: false, status, code, error };
}

export type ServeFormConfigView = {
  config: ServeFormConfig;
  persisted: boolean;
  unapplied: boolean;
};

function log(message: string) {
  console.error(`[missio-serve-form-config] ${message}`);
}

/**
 * Read the org's form config, or the serve-teams.ts default when the table
 * is missing (migration 428 not applied) or the org has no row.
 */
export async function loadServeFormConfig(db: Client, orgId: string): Promise<Ok<ServeFormConfigView> | Fail> {
  const { data, error } = await db
    .from("missio_serve_form_config")
    .select("title, intro, questions, teams")
    .eq("org_id", orgId)
    .maybeSingle();
  if (error) {
    if (isMissingServeFormConfigTable(error)) {
      return { ok: true, body: { config: defaultServeFormConfig(), persisted: false, unapplied: true } };
    }
    log("read failed");
    return fail(503, "unavailable", "Form settings didn’t load.");
  }
  if (!data) {
    return { ok: true, body: { config: defaultServeFormConfig(), persisted: false, unapplied: false } };
  }
  return { ok: true, body: { config: parseServeFormConfig(data), persisted: true, unapplied: false } };
}

export async function saveServeFormConfig(
  db: Client,
  args: { orgId: string; userId: string; input: unknown }
): Promise<Ok<ServeFormConfigView> | Fail> {
  if (previewWritesDisabled()) {
    return fail(403, "preview_writes_disabled", "This preview cannot change the serve form.");
  }
  const validated = validateServeFormConfig(args.input);
  if (!validated.ok) {
    return fail(400, "invalid_input", validated.issues[0]?.message ?? "Check the fields and try again.");
  }
  const { config } = validated;
  const existing = await loadServeFormConfig(db, args.orgId);
  if (!existing.ok) return existing;
  const missing = missingRequiredTeamIds(
    config.teams,
    requiredServeFormTeamIds(existing.body.config, existing.body.persisted)
  );
  if (missing.length) {
    return fail(400, "invalid_input", "Keep every existing team and hide it instead of removing it.");
  }
  const { error } = await db.from("missio_serve_form_config").upsert(
    {
      org_id: args.orgId,
      title: config.title,
      intro: config.intro,
      questions: config.questions,
      teams: config.teams,
      updated_by: args.userId,
    },
    { onConflict: "org_id" }
  );
  if (error) {
    if (isMissingServeFormConfigTable(error)) {
      return fail(503, "unapplied", "Form settings aren’t on this database yet.");
    }
    log("save failed");
    return fail(503, "unavailable", "Couldn’t save form settings.");
  }
  return { ok: true, body: { config, persisted: true, unapplied: false } };
}
