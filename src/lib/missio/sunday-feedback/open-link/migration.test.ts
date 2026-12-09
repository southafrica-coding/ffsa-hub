import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SUNDAY_FEEDBACK_TEAM_KINDS } from "../teams";

const root = path.resolve(__dirname, "../../../../../supabase");
const sql = readFileSync(path.join(root, "migrations/475_missio_sunday_feedback_open_link.sql"), "utf8");

describe("475 migration (open link)", () => {
  it("is the only 475, has a rollback, and touches only missio_sunday_feedback", () => {
    expect(readdirSync(path.join(root, "migrations")).filter((f) => f.startsWith("475_"))).toHaveLength(1);
    expect(readFileSync(path.join(root, "rollbacks/475_missio_sunday_feedback_open_link.sql"), "utf8")).toContain("WHERE invite_id IS NULL");
    const tables = [...sql.matchAll(/ALTER TABLE public\.(\w+)/g)].map((m) => m[1]);
    expect(new Set(tables)).toEqual(new Set(["missio_sunday_feedback"]));
    expect(sql).not.toMatch(/GRANT|POLICY|DROP TABLE/);
  });

  it("allows exactly the nine team kinds and one open row per org + Sunday + team + name", () => {
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) expect(sql).toContain(`'${kind}'`);
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS missio_sunday_feedback_open_link_key[\s\S]*\(org_id, service_date, team_kind, submitter_key\)[\s\S]*WHERE source = 'open_link'/);
  });
});

const rollback = (name: string) => readFileSync(path.join(root, "rollbacks", name), "utf8");
/** Statements only: comments stripped. */
const code = (text: string) => text.replace(/--.*$/gm, "");

describe("478 migration (open link is append-only)", () => {
  const m478 = readFileSync(path.join(root, "migrations/478_missio_sunday_feedback_open_link_append_only.sql"), "utf8");
  const r478 = rollback("478_missio_sunday_feedback_open_link_append_only.sql");

  it("is the only 478, drops 475's unique index, adds only a non-unique partial read index, and changes no data", () => {
    expect(readdirSync(path.join(root, "migrations")).filter((f) => f.startsWith("478_"))).toHaveLength(1);
    const body = code(m478);
    expect(body).toMatch(/DROP INDEX IF EXISTS public\.missio_sunday_feedback_open_link_key;/);
    expect(body).toMatch(/CREATE INDEX IF NOT EXISTS missio_sunday_feedback_open_link_read_idx[\s\S]*\(org_id, service_date, team_kind, submitted_at DESC\)[\s\S]*WHERE source = 'open_link'/);
    expect(body).not.toMatch(/UNIQUE|DELETE|UPDATE|INSERT|DROP TABLE|DROP COLUMN|GRANT|POLICY|DO \$/);
  });

  it("has an idempotent rollback that restores the unique index and deletes nothing", () => {
    const body = code(r478);
    expect(body).toMatch(/DROP INDEX IF EXISTS public\.missio_sunday_feedback_open_link_read_idx;/);
    expect(body).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS missio_sunday_feedback_open_link_key/);
    expect(body).not.toMatch(/DELETE|DROP TABLE|DROP COLUMN/);
  });
});

describe("rollbacks are idempotent (IF EXISTS everywhere, no DO blocks)", () => {
  it.each(["475_missio_sunday_feedback_open_link.sql", "477_missio_sunday_feedback_reminders.sql", "478_missio_sunday_feedback_open_link_append_only.sql"])("%s", (name) => {
    const body = code(rollback(name));
    expect(body).not.toMatch(/DO \$/);
    for (const line of body.split(";")) {
      if (/\bDROP (INDEX|TABLE|CONSTRAINT|COLUMN)\b/i.test(line)) expect(line, name).toMatch(/IF EXISTS/);
      if (/\bALTER TABLE\b/i.test(line)) expect(line, name).toMatch(/ALTER TABLE IF EXISTS/);
    }
  });

  it("475's rollback never selects on the source column it drops (a second run would fail)", () => {
    const body = code(rollback("475_missio_sunday_feedback_open_link.sql"));
    expect(body).toMatch(/DELETE FROM public\.missio_sunday_feedback WHERE invite_id IS NULL;/);
    expect(body).not.toMatch(/DELETE[^;]*source/);
    // The delete is wrapped in NO FORCE / FORCE so it works without BYPASSRLS, and FORCE is put back.
    expect(body).toMatch(/NO FORCE ROW LEVEL SECURITY;\s*DELETE[^;]*;\s*ALTER TABLE IF EXISTS public\.missio_sunday_feedback FORCE ROW LEVEL SECURITY;/);
  });
});

describe("477 migration (reminders)", () => {
  const m477 = readFileSync(path.join(root, "migrations/477_missio_sunday_feedback_reminders.sql"), "utf8");
  it("is the only 477 and creates one new table with RLS forced; its rollback exists", () => {
    expect(readdirSync(path.join(root, "migrations")).filter((f) => f.startsWith("477_"))).toHaveLength(1);
    expect(code(m477)).toMatch(/CREATE TABLE IF NOT EXISTS public\.missio_sunday_feedback_reminders/);
    expect(code(m477)).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(rollback("477_missio_sunday_feedback_reminders.sql")).toContain("DROP TABLE IF EXISTS public.missio_sunday_feedback_reminders");
  });
});

describe("477 and 478 and their rollbacks run inside BEGIN/COMMIT with search_path '' and lock_timeout (as 473)", () => {
  const files = [
    "migrations/477_missio_sunday_feedback_reminders.sql",
    "rollbacks/477_missio_sunday_feedback_reminders.sql",
    "migrations/478_missio_sunday_feedback_open_link_append_only.sql",
    "rollbacks/478_missio_sunday_feedback_open_link_append_only.sql",
  ];
  it.each(files)("%s", (f) => {
    const c = code(readFileSync(path.join(root, f), "utf8"));
    expect(c).toMatch(/BEGIN;\s*SET LOCAL search_path = '';\s*SET LOCAL lock_timeout = '5s';/);
    expect(c.trimEnd().endsWith("COMMIT;")).toBe(true);
  });
});
