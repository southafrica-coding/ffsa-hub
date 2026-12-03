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

// Migrations 479–483 are not applied. These checks read the SQL text so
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
  "483_hulc_capture_host_reads.sql",
] as const;
const strip = (sql: string) => sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--.*$/gm, "");
const code = Object.fromEntries(FILES.map((f) => [f, strip(readFileSync(path.join(dir, f), "utf8"))])) as Record<
  (typeof FILES)[number],
  string
>;
const all = FILES.map((f) => code[f]).join("\n");

const quoted = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

describe("HULC phase 1 migrations 479–483", () => {
  it("are the only 479–483 files and avoid Gideon's 463–469", () => {
    const files = readdirSync(dir);
    for (const n of ["479", "480", "481", "482", "483"]) {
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
      new Set([
        "public.hulc_night_types",
        "public.hulc_timeline",
        "public.hulc_contact_log",
        "public.hulc_access_log",
        "public.hulc_night_counts",
        "public.hulc_night_gaps",
        // inside hulc_capture (483), service role only
        "public.hulc_people",
        "public.hulc_person_contacts",
        "public.hulc_captures",
        "public.hulc_person_responses",
        "public.hulc_person_private",
        "public.hulc_held_answers",
        "public.hulc_reconnect_requests",
        "public.hulc_core_cap_locks",
        "public.hulc_capture_number_keys",
      ])
    );
  });

  it("enables RLS on every table, revokes anon, grants authenticated SELECT only", () => {
    const tables = [...all.matchAll(/CREATE TABLE IF NOT EXISTS (public\.hulc_\w+)/g)].map((m) => m[1]);
    expect(tables.length).toBe(22);
    for (const t of tables) {
      expect(all).toMatch(new RegExp(`ALTER TABLE ${t.replace(".", "\\.")}\\s+ENABLE ROW LEVEL SECURITY;`));
      expect(all).toMatch(new RegExp(`REVOKE ALL ON TABLE ${t.replace(".", "\\.")}\\s+FROM PUBLIC, anon, authenticated(?:, service_role)?;`));
    }
    const grants = [...all.matchAll(/GRANT ([^;]+?) ON TABLE (public\.\w+)\s+TO (\w+);/g)].filter((m) => m[3] === "authenticated");
    expect(grants.every((m) => m[1].trim() === "SELECT")).toBe(true);
    expect(grants.map((m) => m[2])).not.toContain("public.hulc_connect_links");
    expect(all).not.toMatch(/\bTO anon\b/);
    expect(all).not.toMatch(/\bTO (PUBLIC|public)\b(?!\.)/);
  });

  it("every policy is SELECT for authenticated, active users, and admin-or-HULC", () => {
    const policies = [...all.matchAll(/CREATE POLICY "[^"]+"\s+ON (public\.\w+)\s+FOR (\w+)\s+TO (\w+)\s+USING \(([\s\S]*?)\);/g)];
    expect(policies.length).toBe(20); // 17 from 479–481, captures policy rewritten in 483, plus held_answers and reconnect_requests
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
    // Lock the owner's live core_team role rows (any isolation level), not an advisory lock.
    expect(trig).toMatch(/FOR UPDATE/);
    expect(trig).toMatch(/hulc_core_cap_locks/);
    expect(trig).not.toMatch(/SET updated_at = now\(\)/);
    expect(trig).not.toMatch(/pg_advisory_xact_lock/);
    // Checked whenever a row becomes active again, not only on owner change.
    expect(trig).toMatch(/v_now_active AND NOT v_was_active/);
  });

  it("host helper needs a live host grant, and deactivated users hold nothing", () => {
    expect(code["480_hulc_nights.sql"]).toMatch(/hulc_user_role_covers\(h\.user_id, n\.campus_id, NULL, ARRAY\['host'\]\)/);
    expect(code["479_hulc_structure_roles.sql"]).toMatch(/u\.is_active IS NOT FALSE/);
    expect(code["479_hulc_structure_roles.sql"]).toMatch(/p_roles IS NULL AND r\.role <> 'member'/);
  });

  it("hosts get no table reads: people and capture policies are full/inbox only", () => {
    const f = code["481_hulc_people_timeline.sql"];
    expect(f).toMatch(/hulc_person_access\(id\) IN \('full', 'inbox'\)/);
    expect(f).not.toMatch(/hulc_caller_hosts_night\(p_night_id\)\s+AND/);
    expect(f).toMatch(/REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public\.hulc_access_log FROM service_role/);
    expect(f).toMatch(/REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public\.hulc_timeline\s+FROM service_role/);
  });

  it("number_key lives on a private side table with no client (or service_role) grants", () => {
    const f = code["483_hulc_capture_host_reads.sql"];
    expect(f).toMatch(/CREATE TABLE IF NOT EXISTS public\.hulc_capture_number_keys/);
    expect(f).toMatch(/REVOKE ALL ON TABLE public\.hulc_capture_number_keys FROM PUBLIC, anon, authenticated, service_role;/);
    expect(f).not.toMatch(/GRANT .+ ON TABLE public\.hulc_capture_number_keys/);
    // The TODO lives in a SQL comment; `code` strips comments, so read the raw file.
    expect(readFileSync(path.join(dir, "483_hulc_capture_host_reads.sql"), "utf8")).toMatch(/TODO: replace md5\(number\) with HMAC using a server-side secret/);
    expect(f).not.toMatch(/ADD COLUMN IF NOT EXISTS number_key/);
  });

  it("hulc_capture is service-role only and never writes contacts / CRM", () => {
    const f = code["483_hulc_capture_host_reads.sql"];
    expect(f).toMatch(/REVOKE ALL ON FUNCTION public\.hulc_capture\(jsonb\)\s+FROM PUBLIC, anon, authenticated;/);
    expect(f).toMatch(/GRANT EXECUTE ON FUNCTION public\.hulc_capture\(jsonb\)\s+TO service_role;/);
    expect(f).not.toMatch(/INSERT INTO public\.contacts|UPDATE public\.contacts/i);
    expect(f).toMatch(/EXCEPTION WHEN unique_violation/);
  });

  it("host-level list exposes exactly the agreed columns", () => {
    const f = code["483_hulc_capture_host_reads.sql"];
    const sig = f.match(/FUNCTION public\.hulc_host_night_people\(p_night_id uuid\)\s+RETURNS TABLE \(([\s\S]*?)\)\s+LANGUAGE/)?.[1] ?? "";
    const cols = sig.split(",").map((c) => c.trim().split(/\s+/)[0]);
    expect(cols).toEqual(["person_id", "capture_id", "first_name", "campus_id", "night_id", "stage", "source", "captured_at"]);
    expect(sig).not.toMatch(/next_step|contact_id|school|residence|home_church|last_name|owner/);
  });
});

describe("HULC phase 1 migration 484 (backend support)", () => {
  const file = "484_hulc_backend_support.sql";
  const raw = readFileSync(path.join(dir, file), "utf8");
  const sql = strip(raw);

  it("is a new 484 file with a matching rollback, and is one transaction", () => {
    const files = readdirSync(dir);
    expect(files.filter((f) => f.startsWith("484_"))).toEqual([file]);
    expect(readdirSync(path.join(root, "supabase/rollbacks"))).toContain(file);
    expect(sql.trim().startsWith("BEGIN;")).toBe(true);
    expect(sql.trim().endsWith("COMMIT;")).toBe(true);
    expect(file).not.toMatch(/^46[3-9]_/);
  });

  it("enables RLS, gives authenticated no writes, and count_changes no SELECT", () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.hulc_count_changes/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.hulc_confidentiality_acceptances/);
    expect(sql).toMatch(/ALTER TABLE public\.hulc_count_changes\s+ENABLE ROW LEVEL SECURITY;/);
    expect(sql).toMatch(/ALTER TABLE public\.hulc_confidentiality_acceptances\s+ENABLE ROW LEVEL SECURITY;/);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.hulc_count_changes FROM PUBLIC, anon, authenticated;/);
    expect(sql).not.toMatch(/GRANT SELECT ON TABLE public\.hulc_count_changes/);
    expect(sql).toMatch(/GRANT SELECT ON TABLE public\.hulc_confidentiality_acceptances TO authenticated;/);
    expect(sql).not.toMatch(/GRANT INSERT|GRANT UPDATE|GRANT ALL ON TABLE public\.hulc_confidentiality_acceptances TO authenticated/);
    expect(sql).not.toMatch(/GRANT INSERT|GRANT UPDATE|GRANT ALL ON TABLE public\.hulc_count_changes TO authenticated/);
  });

  it("functions are SECURITY DEFINER with an empty search_path; invite RPCs are service-role only", () => {
    for (const name of [
      "hulc_add_count",
      "hulc_accept_agreement",
      "hulc_display_names",
      "hulc_ensure_night_link",
      "hulc_invite_grant",
      "hulc_invite_rollback",
      "hulc_find_auth_user_by_email",
      "hulc_assign_owner",
    ]) {
      expect(sql).toMatch(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?SECURITY DEFINER[\\s\\S]*?SET search_path = ''`));
    }
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS public\.hulc_lock_invite\(text\);/);
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.hulc_lock_invite/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.hulc_invite_grant\(text, uuid, text, uuid, uuid, uuid, timestamptz, uuid, text\)\s+FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.hulc_invite_grant\(text, uuid, text, uuid, uuid, uuid, timestamptz, uuid, text\)\s+TO service_role;/);
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS public\.hulc_invite_rollback\(uuid, text\);/);
    expect(sql).toMatch(/RETURNS TABLE \(users_row_deleted boolean, has_roles boolean, status text\)/);
    expect(sql).toMatch(/WHEN foreign_key_violation OR restrict_violation/);
    expect(sql).toMatch(/'kept_referenced'/);
    expect(sql).toMatch(/SELECT u\.email INTO v_existing_email/);
    expect(sql).not.toMatch(/SELECT \* INTO \w+\s+FROM public\.users/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.hulc_invite_rollback\(uuid, text\)\s+FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.hulc_invite_rollback\(uuid, text\)\s+TO service_role;/);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.hulc_invite_users FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/ALTER TABLE public\.hulc_invite_users ENABLE ROW LEVEL SECURITY;/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.hulc_find_auth_user_by_email\(text\)\s+FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.hulc_find_auth_user_by_email\(text\)\s+TO service_role;/);
    expect(sql).toMatch(/raw_app_meta_data -> 'hulc_invite'/);
    expect(sql).toMatch(/ORDER BY u\.created_at, u\.id/);
    expect(sql).toMatch(/pg_advisory_xact_lock\(hashtext\('hulc_invite:'/);
    expect(sql).toMatch(/v_self_unassign/);
    // pgcrypto lives in schema "extensions" on prod: never an unqualified or public. call.
    expect(sql).toMatch(/extensions\.gen_random_bytes\(24\)/);
    expect(sql).not.toMatch(/public\.gen_random_bytes/);
    // Only the current agreement version is accepted; one place holds it.
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.hulc_current_agreement_version\(\)/);
    expect(sql).toMatch(/v_version <> public\.hulc_current_agreement_version\(\)/);
    expect(sql).toMatch(/u\.display_name/);
    expect(sql).not.toMatch(/SELECT u\.\*/);
  });
});
