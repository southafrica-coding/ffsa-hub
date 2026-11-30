import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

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
