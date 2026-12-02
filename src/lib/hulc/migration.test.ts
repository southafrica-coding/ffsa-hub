import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  HULC_CAMPUS_STATUSES,
  HULC_CAPTURE_SOURCES,
  HULC_COUNT_KINDS,
  HULC_GAP_KINDS,
  HULC_GAP_REASONS,
  HULC_RESPONSES,
  HULC_ROLES,
  HULC_SIDE_STATES,
  HULC_STAGES,
  HULC_CORE_TEAM_CAP,
} from "./db-types";

// Migrations 479–482 are not applied. These checks read the SQL text so
// grants, policies and the hand-written types can't drift before they are.
// The full role matrix runs in supabase/tests/hulc_phase1_rls.sql
// (disposable database only; see rls.test.ts).

const root = path.resolve(__dirname, "../../..");
const dir = path.join(root, "supabase/migrations");
const FILES = [
  "479_hulc_structure_roles.sql",
  "480_hulc_nights.sql",
  "481_hulc_people_timeline.sql",
  "482_hulc_follow_up_rpcs.sql",
] as const;
const strip = (sql: string) => sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--.*$/gm, "");
const code = Object.fromEntries(FILES.map((f) => [f, strip(readFileSync(path.join(dir, f), "utf8"))])) as Record<
  (typeof FILES)[number],
  string
>;
const all = FILES.map((f) => code[f]).join("\n");

const quoted = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

describe("HULC phase 1 migrations 479–482", () => {
  it("are the only 479–482 files and avoid Gideon's 463–469", () => {
    const files = readdirSync(dir);
    for (const n of ["479", "480", "481", "482"]) {
      expect(files.filter((f) => f.startsWith(`${n}_`))).toEqual([FILES.find((f) => f.startsWith(n))]);
    }
    expect(FILES.some((f) => /^46[3-9]_/.test(f))).toBe(false);
    for (const f of FILES) {
      expect(readdirSync(path.join(root, "supabase/rollbacks"))).toContain(f);
    }
  });

  it("each is one transaction and touches no existing table", () => {
    for (const f of FILES) {
      expect(code[f].trim().startsWith("BEGIN;")).toBe(true);
      expect(code[f].trim().endsWith("COMMIT;")).toBe(true);
    }
    expect(all).not.toMatch(/ALTER TABLE public\.(?!hulc_)\w+/i);
    expect(all).not.toMatch(/\bDROP TABLE\b/i);
    expect(all).not.toMatch(/INSERT INTO public\.(contacts|labels|contact_labels|activity_events)\b/i);
    // Only seed rows: night types. People and grants live in supabase/seed-data/hulc (not applied).
    const inserts = [...all.matchAll(/INSERT INTO (public\.\w+)/g)].map((m) => m[1]);
    expect(new Set(inserts)).toEqual(
      new Set(["public.hulc_night_types", "public.hulc_timeline", "public.hulc_contact_log", "public.hulc_access_log", "public.hulc_night_counts", "public.hulc_night_gaps"])
    );
  });

  it("enables RLS on every table, revokes anon, grants authenticated SELECT only", () => {
    const tables = [...all.matchAll(/CREATE TABLE IF NOT EXISTS (public\.hulc_\w+)/g)].map((m) => m[1]);
    expect(tables.length).toBe(18);
    for (const t of tables) {
      expect(all).toMatch(new RegExp(`ALTER TABLE ${t.replace(".", "\\.")}\\s+ENABLE ROW LEVEL SECURITY;`));
      expect(all).toMatch(new RegExp(`REVOKE ALL ON TABLE ${t.replace(".", "\\.")}\\s+FROM PUBLIC, anon, authenticated;`));
    }
    const grants = [...all.matchAll(/GRANT ([^;]+?) ON TABLE (public\.\w+)\s+TO (\w+);/g)].filter((m) => m[3] === "authenticated");
    expect(grants.every((m) => m[1].trim() === "SELECT")).toBe(true);
    expect(grants.map((m) => m[2])).not.toContain("public.hulc_connect_links");
    expect(all).not.toMatch(/\bTO anon\b/);
    expect(all).not.toMatch(/\bTO (PUBLIC|public)\b(?!\.)/);
  });

  it("every policy is SELECT for authenticated, active users, and admin-or-HULC", () => {
    const policies = [...all.matchAll(/CREATE POLICY "[^"]+"\s+ON (public\.\w+)\s+FOR (\w+)\s+TO (\w+)\s+USING \(([\s\S]*?)\);/g)];
    expect(policies.length).toBe(17);
    for (const p of policies) {
      expect(`${p[2]} ${p[3]}`).toBe("SELECT authenticated");
      expect(p[4]).toMatch(/\(SELECT public\.is_active_hub_user\(\)\)/);
      expect(p[4]).toMatch(/\(SELECT public\.is_admin\(\)\)/);
      expect(p[4]).toMatch(/public\.hulc_\w+\(/);
      expect(p[4]).not.toMatch(/staff_ministr|leadership|has_org_role/i);
    }
  });

  it("every function is SECURITY DEFINER-safe and anon cannot execute it", () => {
    const fns = [...all.matchAll(/CREATE OR REPLACE FUNCTION (public\.hulc_\w+)\(([^)]*)\)[\s\S]*?AS \$\$/g)];
    expect(fns.length).toBeGreaterThan(25);
    for (const f of fns) {
      expect(f[0]).toMatch(/SET search_path = ''/);
      expect(all).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${f[1].replace(".", "\\.")}\\([^)]*\\)\\s+FROM PUBLIC, anon`));
    }
  });

  it("keeps faith responses and prayer needs off contacts and hulc_people", () => {
    const people = code["481_hulc_people_timeline.sql"].match(/CREATE TABLE IF NOT EXISTS public\.hulc_people \(([\s\S]*?)\n\);/)?.[1] ?? "";
    expect(people).not.toMatch(/whatsapp|email|phone|prayer|response|gave_life/i);
    expect(people).toMatch(/contact_id\s+uuid REFERENCES public\.contacts \(id\) ON DELETE SET NULL/);
    expect(people).toMatch(/CONSTRAINT hulc_people_minor_no_crm CHECK \(NOT is_minor OR contact_id IS NULL\)/);
  });

  it("db-types enums match the CHECK constraints", () => {
    expect(all).toContain(`CHECK (role IN (${quoted(HULC_ROLES)}))`);
    expect(all).toContain(`CHECK (status IN (${quoted(HULC_CAMPUS_STATUSES)}))`);
    expect(all).toContain(`CHECK (stage IN (${quoted(HULC_STAGES)}))`);
    expect(all).toContain(`side_state IN (${quoted(HULC_SIDE_STATES)})`);
    expect(all).toContain(`CHECK (first_source IN (${quoted(HULC_CAPTURE_SOURCES)}))`);
    expect(all).toContain(`CHECK (response IN (${quoted(HULC_RESPONSES)}))`);
    expect(all).toContain(`CHECK (kind IN (${quoted(HULC_COUNT_KINDS)}))`);
    expect(all).toContain(`CHECK (kind IN (${quoted(HULC_GAP_KINDS)}))`);
    expect(all).toContain(`CHECK (reason IN (${quoted(HULC_GAP_REASONS)}))`);
    expect(code["479_hulc_structure_roles.sql"]).toMatch(new RegExp(`AS \\$\\$ SELECT ${HULC_CORE_TEAM_CAP} \\$\\$`));
  });

  it("cap applies to core team only and raises HU001", () => {
    const trig = code["481_hulc_people_timeline.sql"];
    expect(trig).toMatch(/ARRAY\['core_team'\]\)\s+AND NOT public\.hulc_user_role_covers\([^)]*ARRAY\['national_admin', 'captain'\]\)/);
    expect(trig).toMatch(/ERRCODE = 'HU001'/);
    expect(trig).toMatch(/pg_advisory_xact_lock/);
  });
});
