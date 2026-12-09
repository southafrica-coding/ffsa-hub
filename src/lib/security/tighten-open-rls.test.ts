import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { MISSIO_HOUSE_ROLES } from "@/lib/missio/house-roles";

// Migration 458 replaces the RLS policies that were open to every signed-in
// user (Store buyers included) with scoped ones. These checks keep the SQL
// and the app in step: the Missio weekly form policy must list the same
// house roles the app gates on, and the rollback must restore every policy
// the migration drops. Behaviour per role is exercised against a local
// Postgres harness (hub-qa/tighten-open-rls/test-458.sh), not here.

const root = path.resolve(__dirname, "../../..");
const migration = readFileSync(
  path.join(root, "supabase/migrations/458_tighten_open_rls.sql"),
  "utf8"
);
const rollback = readFileSync(
  path.join(root, "supabase/rollbacks/458_tighten_open_rls.sql"),
  "utf8"
);
const code = (sql: string) => sql.replace(/--.*$/gm, "");

const replaced: Array<[table: string, oldName: string, newName: string]> = [
  ["slack_settings", "slack_settings_select_all", "slack_settings_admin_read"],
  [
    "user_label_assignments",
    "Anyone can read label assignments",
    "Users read own label assignments, prayer room staff read all",
  ],
  ["user_labels", "Anyone can read labels", "Hub users can read labels"],
  ["consent_records", "Anyone can insert consent records", "Users can insert own consent records"],
  ["consent_agreements", "Anyone can read consent agreements", "Hub users can read consent agreements"],
  [
    "reference_questions",
    "Anyone can read reference questions",
    "Program viewers can read reference questions",
  ],
  ["forms", "Active forms readable by anyone", "Staff and Missio house roles can read forms"],
  [
    "event_feedback_forms",
    "Open feedback forms readable by anyone",
    "Event staff can read feedback forms",
  ],
];

describe("458 tighten open RLS", () => {
  it.each(replaced)("%s: drops the open policy and creates the scoped one", (table, oldName, newName) => {
    const sql = code(migration);
    expect(sql).toContain(`DROP POLICY IF EXISTS "${oldName}" ON public.${table};`);
    expect(sql).toContain(`DROP POLICY IF EXISTS "${newName}" ON public.${table};`);
    expect(sql).toContain(`CREATE POLICY "${newName}"`);
  });

  it.each(replaced)("%s: rollback restores the old policy and drops the new one", (table, oldName, newName) => {
    const sql = code(rollback);
    expect(sql).toContain(`DROP POLICY IF EXISTS "${newName}" ON public.${table};`);
    expect(sql).toContain(`CREATE POLICY "${oldName}" ON public.${table}`);
  });

  it("creates no always-true policy and every new policy is for authenticated only", () => {
    const sql = code(migration);
    expect(sql).not.toMatch(/USING\s*\(\s*true\s*\)/i);
    expect(sql).not.toMatch(/WITH CHECK\s*\(\s*true\s*\)/i);
    const creates = sql.match(/CREATE POLICY[\s\S]*?;/g) ?? [];
    expect(creates).toHaveLength(replaced.length);
    for (const c of creates) expect(c).toMatch(/TO authenticated\b/);
  });

  it("keeps slack_settings (bot_token_ref) to admins", () => {
    expect(code(migration)).toMatch(
      /CREATE POLICY "slack_settings_admin_read" ON public\.slack_settings\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.is_admin\(\)\)\);/
    );
  });

  it("scopes consent inserts to the caller's own, non-application rows", () => {
    expect(code(migration)).toContain(
      "WITH CHECK (user_id = (SELECT auth.uid()) AND application_id IS NULL);"
    );
  });

  it("lets the Missio house roles the app gates on read the weekly form", () => {
    const m = code(migration).match(/has_org_role\('missio', ARRAY\[([^\]]*)\]\)/);
    expect(m).not.toBeNull();
    const roles = m![1].split(",").map((s) => s.trim().replace(/'/g, ""));
    expect([...roles].sort()).toEqual([...MISSIO_HOUSE_ROLES].sort());
  });

  it("requires an active Hub user where the old helpers skip is_active", () => {
    const sql = code(migration);
    // has_org_role ignores users.is_active, so the Missio branch adds it.
    expect(sql).toMatch(
      /has_org_role\('missio', ARRAY\[[^\]]*\]\)\)\s+AND \(SELECT public\.is_active_hub_user\(\)\)/
    );
    // is_program_staff / is_program_leader ignore it too.
    const helper = sql.slice(sql.indexOf("FUNCTION public.has_program_view_access"));
    expect(helper).toMatch(/AS \$\$\s+SELECT public\.is_active_hub_user\(\)\s+AND \(/);
  });

  it("runs the new helpers with an empty search_path", () => {
    const sql = code(migration);
    const defs = sql.match(/CREATE OR REPLACE FUNCTION[\s\S]*?\$\$;/g) ?? [];
    expect(defs).toHaveLength(2);
    for (const d of defs) {
      expect(d).toContain("SET search_path = ''");
      expect(d).not.toMatch(/SET search_path = public/);
    }
  });

  it("grants the new helpers to authenticated and service_role only", () => {
    const sql = code(migration);
    for (const fn of ["public.is_active_hub_user()", "public.has_program_view_access(uuid)"]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${fn} FROM PUBLIC, anon;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${fn} TO authenticated, service_role;`);
    }
    expect(code(rollback)).toContain("DROP FUNCTION IF EXISTS public.is_active_hub_user();");
    expect(code(rollback)).toContain("DROP FUNCTION IF EXISTS public.has_program_view_access(uuid);");
  });
});
