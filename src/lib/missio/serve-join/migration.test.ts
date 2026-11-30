import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SERVE_TEAMS } from "@/lib/missio/serve-teams";

const root = path.resolve(__dirname, "../../../..");
const migration = readFileSync(path.join(root, "supabase/migrations/426_missio_serve_join.sql"), "utf8");
const rollback = readFileSync(path.join(root, "supabase/rollbacks/426_missio_serve_join.sql"), "utf8");

function stripSqlComments(sql: string) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--.*$/gm, "");
}

const code = stripSqlComments(migration);
const down = stripSqlComments(rollback);

describe("426 Missio serve join", () => {
  it("is migration 426 and has a rollback", () => {
    expect(path.basename(path.join(root, "supabase/migrations/426_missio_serve_join.sql"))).toBe("426_missio_serve_join.sql");
    expect(rollback).toMatch(/Rollback for 426_missio_serve_join/);
  });

  it("does not seed tokens, submissions, people, or teams", () => {
    expect(code).not.toMatch(/\bINSERT\s+INTO\b/i);
  });

  it("keeps the new tables service-role only: RLS on, no policies, revoke anon and authenticated", () => {
    for (const table of ["missio_serve_join_tokens", "missio_serve_submissions", "missio_serve_people"]) {
      expect(code).toMatch(new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`));
      expect(code).toMatch(new RegExp(`ALTER TABLE public\\.${table} FORCE ROW LEVEL SECURITY`));
      expect(code).toMatch(new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM PUBLIC, anon, authenticated`));
    }
    expect(code).not.toMatch(/CREATE POLICY/i);
    expect(code).not.toMatch(/is_admin\s*\(/);
    expect(code).not.toMatch(/\bhas_role\s*\(/);
  });

  it("stores only a SHA-256 token hash, never a raw token column", () => {
    expect(code).toMatch(/token_hash\s+text NOT NULL CHECK \(token_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    expect(code).not.toMatch(/\btoken\s+text\b/);
  });

  it("adds onramp to the WhatsApp session flow check", () => {
    expect(code).toMatch(/CHECK \(flow IN \('menu', 'serve', 'rest', 'onramp'\)\)/);
  });

  it("sets an empty search_path on every security definer function", () => {
    const functions = code.split(/CREATE OR REPLACE FUNCTION/).slice(1);
    expect(functions.length).toBeGreaterThanOrEqual(2);
    for (const fn of functions) {
      expect(fn).toMatch(/SECURITY DEFINER/);
      expect(fn).toMatch(/SET search_path = ''/);
    }
  });

  it("records versioned consent and does not force photo consent", () => {
    expect(code).toMatch(/data_consent\s+boolean NOT NULL/);
    expect(code).toMatch(/guardian_consent\s+boolean NOT NULL DEFAULT false/);
    expect(code).toMatch(/consent_version\s+text NOT NULL/);
    expect(code).toMatch(/consent_at\s+timestamptz NOT NULL DEFAULT now\(\)/);
    expect(code).toMatch(/data_consent = true AND whatsapp_opt_in = true/);
    expect(code).not.toMatch(/photo_consent = true/);
  });

  it("rollback drops the new tables and restores the original flow check", () => {
    expect(down).toMatch(/DROP TABLE IF EXISTS public\.missio_serve_people/);
    expect(down).toMatch(/DROP TABLE IF EXISTS public\.missio_serve_submissions/);
    expect(down).toMatch(/DROP TABLE IF EXISTS public\.missio_serve_join_tokens/);
    expect(down).toMatch(/CHECK \(flow IN \('menu', 'serve', 'rest'\)\)/);
  });
});

const migration427 = readFileSync(path.join(root, "supabase/migrations/427_missio_serve_served_before.sql"), "utf8");
const rollback427 = readFileSync(path.join(root, "supabase/rollbacks/427_missio_serve_served_before.sql"), "utf8");
const code427 = stripSqlComments(migration427);
const down427 = stripSqlComments(rollback427);

describe("427 Missio serve served before", () => {
  it("is migration 427 and has a rollback", () => {
    expect(path.basename(path.join(root, "supabase/migrations/427_missio_serve_served_before.sql"))).toBe(
      "427_missio_serve_served_before.sql"
    );
    expect(rollback427).toMatch(/Rollback for 427_missio_serve_served_before/);
  });

  it("is additive: adds a nullable jsonb column, does not seed rows or drop tables", () => {
    expect(code427).toMatch(/ALTER TABLE public\.missio_serve_people/);
    expect(code427).toMatch(/ADD COLUMN IF NOT EXISTS served_before jsonb/);
    expect(code427).toMatch(/served_before IS NULL OR jsonb_typeof\(served_before\) = 'object'/);
    expect(code427).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(code427).not.toMatch(/DROP TABLE/i);
  });

  it("rollback only drops the new column and its check", () => {
    expect(down427).toMatch(/DROP COLUMN IF EXISTS served_before/);
    expect(down427).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_people_served_before_shape/);
    expect(down427).not.toMatch(/DROP TABLE/i);
  });
});

const migration428 = readFileSync(path.join(root, "supabase/migrations/428_missio_serve_form_config.sql"), "utf8");
const rollback428 = readFileSync(path.join(root, "supabase/rollbacks/428_missio_serve_form_config.sql"), "utf8");
const code428 = stripSqlComments(migration428);
const down428 = stripSqlComments(rollback428);

describe("428 Missio serve form config", () => {
  it("is migration 428 and has a rollback", () => {
    expect(path.basename(path.join(root, "supabase/migrations/428_missio_serve_form_config.sql"))).toBe(
      "428_missio_serve_form_config.sql"
    );
    expect(rollback428).toMatch(/Rollback for 428_missio_serve_form_config/);
  });

  it("does not seed a config row or sign-ups", () => {
    expect(code428).not.toMatch(/\bINSERT\s+INTO\b/i);
  });

  it("enables RLS with Missio-org pastor write and no anon access", () => {
    expect(code428).toMatch(/ALTER TABLE public\.missio_serve_form_config ENABLE ROW LEVEL SECURITY/);
    expect(code428).toMatch(/ALTER TABLE public\.missio_serve_form_config FORCE ROW LEVEL SECURITY/);
    expect(code428).toMatch(/REVOKE ALL ON TABLE public\.missio_serve_form_config FROM PUBLIC, anon, authenticated/);
    expect(code428).toMatch(/GRANT SELECT, INSERT, UPDATE ON TABLE public\.missio_serve_form_config TO authenticated/);
    expect(code428).toMatch(/has_org_role_id\(org_id, ARRAY\['pastor'\]\)/);
    expect(code428).toMatch(/o\.slug = 'missio'/);
    expect(code428).toMatch(/missio_serve_form_config_org_is_missio/);
    expect(code428).toMatch(/EXECUTE FUNCTION public\.missio_serve_join_org_is_missio\(\)/);
    expect(code428).not.toMatch(/is_admin\s*\(/);
    expect(code428).not.toMatch(/TO anon\b/);
  });

  it("is re-runnable: drops new submission checks before adding them", () => {
    expect(code428).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_len/);
    expect(code428).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_availability_ok/);
    expect(code428).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_experience_ok/);
  });

  it("keeps team ids as stable slugs and allows pastors to hide a team", () => {
    expect(code428).toMatch(/missio_serve_form_teams_ok/);
    expect(code428).toMatch(/\^\[a-z0-9\]\+\(-\[a-z0-9\]\+\)\*\$/);
    expect(code428).toMatch(/hidden/);
  });

  it("sets an empty search_path on security definer functions", () => {
    const functions = code428.split(/CREATE OR REPLACE FUNCTION/).slice(1);
    expect(functions.length).toBeGreaterThanOrEqual(2);
    for (const fn of functions) {
      expect(fn).toMatch(/SET search_path = ''/);
    }
  });

  it("rollback drops the config table and does not drop serve-join tables", () => {
    expect(down428).toMatch(/DROP TABLE IF EXISTS public\.missio_serve_form_config/);
    expect(down428).not.toMatch(/DROP TABLE IF EXISTS public\.missio_serve_submissions/);
    expect(down428).not.toMatch(/DROP TABLE IF EXISTS public\.missio_serve_people/);
  });

  it("rollback is re-runnable: drops original submission checks before restoring them", () => {
    expect(down428).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_check/);
    expect(down428).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_availability_check/);
    expect(down428).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_experience_check/);
    expect(down428).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_house_shape/);
  });
});

const migration429 = readFileSync(path.join(root, "supabase/migrations/429_missio_serve_whatsapp.sql"), "utf8");
const rollback429 = readFileSync(path.join(root, "supabase/rollbacks/429_missio_serve_whatsapp.sql"), "utf8");
const code429 = stripSqlComments(migration429);
const down429 = stripSqlComments(rollback429);

describe("429 Missio WhatsApp serve to Volunteers", () => {
  it("is migration 429 and has a rollback", () => {
    expect(path.basename(path.join(root, "supabase/migrations/429_missio_serve_whatsapp.sql"))).toBe(
      "429_missio_serve_whatsapp.sql"
    );
    expect(rollback429).toMatch(/Rollback for 429_missio_serve_whatsapp/);
  });

  it("is additive and does not seed sign-ups or form settings", () => {
    expect(code429).toMatch(/ADD COLUMN IF NOT EXISTS thread_id/);
    expect(code429).toMatch(/ADD COLUMN IF NOT EXISTS session_id/);
    expect(code429).toMatch(/ADD COLUMN IF NOT EXISTS contact_id/);
    expect(code429).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS missio_serve_submissions_session_key/);
    expect(code429).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(code429).not.toMatch(/missio_serve_form_config/);
  });

  it("lets a WhatsApp row omit email, and keeps 428 house_shape for every source", () => {
    expect(code429).toMatch(/ALTER COLUMN submitter_email DROP NOT NULL/);
    expect(code429).toMatch(/ALTER COLUMN in_house_church DROP NOT NULL/);
    expect(code429).toMatch(/submitter_email IS NULL AND source = 'whatsapp'/);
    expect(code429).toMatch(/\(in_house_church IS NULL AND house_id IS NULL\)/);
    expect(code429).not.toMatch(/source = 'whatsapp' AND in_house_church IS NULL AND house_id IS NULL/);
  });

  it("keeps 428 time_ids 0–8 for every source and does not drop that check in the DO block", () => {
    expect(code429).toMatch(/~ 'submitter_email\|in_house_church\|house_id'/);
    expect(code429).not.toMatch(/time_ids\|in_house_church/);
    expect(code429).not.toMatch(/source <> 'whatsapp' AND pg_catalog\.cardinality\(time_ids\) BETWEEN 1 AND 8/);
    expect(code429).not.toMatch(/ADD CONSTRAINT missio_serve_submissions_time_ids_shape/);
    expect(code429).not.toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_len/);
  });

  it("allows team_other to stand alone when no form team mapped", () => {
    expect(code429).toMatch(/pg_catalog\.cardinality\(team_ids\) BETWEEN 0 AND 12/);
    expect(code429).toMatch(/team_other IS NOT NULL AND length\(team_other\) BETWEEN 1 AND 200/);
  });

  it("is re-runnable: drops new checks before adding them", () => {
    expect(code429).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_email_shape/);
    expect(code429).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_shape/);
    expect(code429).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_submissions_house_shape/);
    expect(code429).toMatch(/DROP CONSTRAINT IF EXISTS missio_serve_people_teams_shape/);
  });

  it("rollback drops only the 429 columns and restores earlier checks", () => {
    expect(down429).toMatch(/DROP COLUMN IF EXISTS thread_id/);
    expect(down429).toMatch(/DROP COLUMN IF EXISTS session_id/);
    expect(down429).toMatch(/DROP COLUMN IF EXISTS contact_id/);
    expect(down429).toMatch(/ALTER COLUMN submitter_email SET NOT NULL/);
    expect(down429).not.toMatch(/DROP TABLE/i);
    expect(down429).not.toMatch(/\bINSERT\s+INTO\b/i);
  });

  it("rollback restores only what 429 changed, never 428's constraints", () => {
    expect(down429).not.toMatch(/ALTER COLUMN in_house_church SET NOT NULL/);
    expect(down429).toMatch(/missio_serve_submissions_time_ids_len/);
    expect(down429).toMatch(/pg_catalog\.cardinality\(time_ids\) BETWEEN 0 AND 8/);
    expect(down429).not.toMatch(/cardinality\(time_ids\) BETWEEN 1 AND 8/);
    expect(down429).toMatch(/in_house_church IS NULL AND house_id IS NULL/);
    expect(down429).toMatch(/pg_catalog\.cardinality\(team_ids\) BETWEEN 1 AND 12/);
  });
});


const migration460 = readFileSync(path.join(root, "supabase/migrations/460_missio_pco_team_map.sql"), "utf8");
const rollback460 = readFileSync(path.join(root, "supabase/rollbacks/460_missio_pco_team_map.sql"), "utf8");
const migration457 = readFileSync(path.join(root, "supabase/migrations/457_revoke_anon_table_grants.sql"), "utf8");
const code460 = stripSqlComments(migration460);
const down460 = stripSqlComments(rollback460);

const PCO_SEED: Array<{ hubTeamId: string | null; pcoTeamName: string; isPublic: boolean; sort: number }> = [
  { hubTeamId: "tech-team", pcoTeamName: "Audio/Visual", isPublic: true, sort: 1 },
  { hubTeamId: "setup-and-set-down", pcoTeamName: "Setup/Teardown Team", isPublic: true, sort: 2 },
  { hubTeamId: "welcoming", pcoTeamName: "Ushers", isPublic: true, sort: 3 },
  { hubTeamId: "kids-church", pcoTeamName: "Kids Ministry", isPublic: true, sort: 4 },
  { hubTeamId: "intercession", pcoTeamName: "Intercession", isPublic: true, sort: 5 },
  { hubTeamId: "hospitality", pcoTeamName: "Hospitality", isPublic: true, sort: 6 },
  { hubTeamId: null, pcoTeamName: "Worship Team", isPublic: false, sort: 7 },
  { hubTeamId: null, pcoTeamName: "Service Leaders", isPublic: false, sort: 8 },
  { hubTeamId: null, pcoTeamName: "Host", isPublic: false, sort: 9 },
];

describe("460 Missio PCO team map", () => {
  it("is migration 460 and has a rollback", () => {
    expect(path.basename(path.join(root, "supabase/migrations/460_missio_pco_team_map.sql"))).toBe(
      "460_missio_pco_team_map.sql"
    );
    expect(rollback460).toMatch(/Rollback for 460_missio_pco_team_map/);
  });

  it("creates the agreed config and team-map columns", () => {
    expect(code460).toMatch(/CREATE TABLE IF NOT EXISTS public\.missio_pco_config/);
    expect(code460).toMatch(/id\s+boolean PRIMARY KEY DEFAULT true CHECK \(id\)/);
    expect(code460).toMatch(/service_type_id\s+text NOT NULL DEFAULT '1846441'/);
    expect(code460).toMatch(/service_type_id ~ '\^\[0-9\]\+\$'/);
    expect(code460).toMatch(/updated_at\s+timestamptz NOT NULL DEFAULT now\(\)/);
    expect(code460).toMatch(/updated_by\s+uuid NULL REFERENCES auth\.users \(id\) ON DELETE SET NULL/);

    expect(code460).toMatch(/CREATE TABLE IF NOT EXISTS public\.missio_pco_team_map/);
    expect(code460).toMatch(/id\s+uuid PRIMARY KEY DEFAULT gen_random_uuid\(\)/);
    expect(code460).toMatch(/hub_team_id\s+text NULL/);
    expect(code460).toMatch(/pco_team_name\s+text NOT NULL/);
    expect(code460).toMatch(/btrim\(pco_team_name\) <> ''/);
    expect(code460).toMatch(/pco_team_id\s+text NULL/);
    expect(code460).toMatch(/pco_team_id IS NULL OR pco_team_id ~ '\^\[0-9\]\+\$'/);
    expect(code460).toMatch(/is_public\s+boolean NOT NULL DEFAULT false/);
    expect(code460).toMatch(/sort\s+integer NOT NULL DEFAULT 0/);
    expect(code460).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS missio_pco_team_map_hub_team_id_key\s+ON public\.missio_pco_team_map \(hub_team_id\)\s+WHERE hub_team_id IS NOT NULL/
    );
    expect(code460).toMatch(/DROP INDEX IF EXISTS public\.missio_pco_team_map_pco_team_name_ci_key/);
    expect(code460).toMatch(
      /CREATE UNIQUE INDEX missio_pco_team_map_pco_team_name_ci_key\s+ON public\.missio_pco_team_map \(\s*lower\(btrim\(regexp_replace\(regexp_replace\(pco_team_name, '\\s\*\\\(\[\^\)\]\*\\\)\\s\*\$', ''\), '\\s\+', ' ', 'g'\)\)\)/
    );
    expect(code460).toMatch(/missio_pco_team_map_pco_team_name_normalised_not_blank/);
    expect(code460).toMatch(
      /CHECK \(\s*lower\(btrim\(regexp_replace\(regexp_replace\(pco_team_name, '\\s\*\\\(\[\^\)\]\*\\\)\\s\*\$', ''\), '\\s\+', ' ', 'g'\)\)\) <> ''/
    );
    expect(code460).toMatch(/ALTER COLUMN is_public SET DEFAULT false/);
  });

  it("seeds every serve-teams slug plus the three PCO-only rows, and no extras", () => {
    for (const row of PCO_SEED) {
      const hub = row.hubTeamId === null ? "NULL" : `'${row.hubTeamId}'`;
      const pub = row.isPublic ? "true" : "false";
      expect(code460).toMatch(
        new RegExp(
          `\\(${hub},\\s*'${row.pcoTeamName.replace(/[\\/]/g, "\\$&")}',\\s*${pub},\\s*${row.sort}\\)`
        )
      );
    }
    const seededHubIds = PCO_SEED.map((r) => r.hubTeamId).filter((id): id is string => id !== null);
    expect([...seededHubIds].sort()).toEqual([...SERVE_TEAMS.map((t) => t.id)].sort());
    expect(code460).not.toMatch(/'Kids Church'/);
    const privateOnly = PCO_SEED.filter((r) => r.hubTeamId === null);
    expect(privateOnly.map((r) => r.pcoTeamName)).toEqual(["Worship Team", "Service Leaders", "Host"]);
    expect(privateOnly.every((r) => r.isPublic === false)).toBe(true);
    expect(code460).toMatch(
      /ON CONFLICT \(lower\(btrim\(regexp_replace\(regexp_replace\(pco_team_name, '\\s\*\\\(\[\^\)\]\*\\\)\\s\*\$', ''\), '\\s\+', ' ', 'g'\)\)\)\) DO NOTHING/
    );
    expect(code460).toMatch(/INSERT INTO public\.missio_pco_config \(id, service_type_id\)\s+VALUES \(true, '1846441'\)\s+ON CONFLICT \(id\) DO NOTHING/);
  });

  it("enables RLS, admin-only policies, and grants that keep anon out", () => {
    for (const table of ["missio_pco_config", "missio_pco_team_map"]) {
      expect(code460).toMatch(new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`));
      expect(code460).toMatch(new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM PUBLIC, anon, authenticated`));
      expect(code460).toMatch(
        new RegExp(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\\.${table} TO authenticated`)
      );
      expect(code460).toMatch(new RegExp(`GRANT ALL ON TABLE public\\.${table} TO service_role`));
    }
    expect(code460).toMatch(/CREATE POLICY "Admins manage missio PCO config"/);
    expect(code460).toMatch(/CREATE POLICY "Admins manage missio PCO team map"/);
    expect(code460).toMatch(/FOR ALL\s+TO authenticated\s+USING \(\(SELECT public\.is_admin\(\)\)\)\s+WITH CHECK \(\(SELECT public\.is_admin\(\)\)\)/);
    expect(code460).toMatch(/EXECUTE FUNCTION public\.handle_updated_at\(\)/);
    expect(code460).not.toMatch(/TO anon\b/);
    expect(code460).not.toMatch(/GRANT [A-Z, ]+ ON TABLE public\.missio_pco_\w+ TO (PUBLIC|anon)/);
    expect(code460).not.toMatch(/CREATE (OR REPLACE )?FUNCTION/i);
    expect(code460).not.toMatch(/REFERENCES public\.serve_teams/);
  });

  it("does not add the new tables to 457's anon keep-list", () => {
    expect(migration457).not.toMatch(/missio_pco_config/);
    expect(migration457).not.toMatch(/missio_pco_team_map/);
    expect(code460).not.toMatch(/GRANT SELECT ON TABLE public\.missio_pco/);
  });

  it("rollback drops only the two new tables and leaves the shared helpers", () => {
    expect(down460).toMatch(/DROP TABLE IF EXISTS public\.missio_pco_team_map/);
    expect(down460).toMatch(/DROP TABLE IF EXISTS public\.missio_pco_config/);
    expect(down460).not.toMatch(/DROP FUNCTION/);
    expect(down460).not.toMatch(/handle_updated_at/);
    expect(down460).not.toMatch(/is_admin/);
  });
});
