import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(process.cwd(), "supabase/migrations");
const files = readdirSync(dir);
const read = (prefix: string) => readFileSync(join(dir, files.find((f) => f.startsWith(prefix))!), "utf8");

describe("486/487 building access migrations", () => {
  it("own their numbers", () => {
    expect(files.filter((f) => f.startsWith("486_"))).toEqual(["486_ops_building_access.sql"]);
    expect(files.filter((f) => f.startsWith("487_"))).toEqual(["487_ops_building_access_rls.sql"]);
  });

  it("carve-out: 486 carries 438's two helpers byte-for-byte, and its rollback leaves them alone", () => {
    const schema = read("486_");
    const dep = join(process.cwd(), "supabase/migrations/438_operations_schema.sql");
    const fn = (sql: string, name: string) => {
      const a = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
      const b = sql.indexOf(`GRANT EXECUTE ON FUNCTION public.${name}`, a);
      return sql.slice(a, sql.indexOf(";", b) + 1);
    };
    for (const name of ["has_unscoped_permission", "is_ops_team"]) {
      expect(fn(schema, name)).toMatch(/SECURITY DEFINER[\s\S]*SET search_path = ''/);
      // On the Departments stack (after the main merge) 438 is there too: same body.
      try {
        expect(fn(schema, name)).toBe(fn(readFileSync(dep, "utf8"), name));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      expect(schema.indexOf(`FUNCTION public.${name}`)).toBeLessThan(schema.indexOf("FUNCTION public.is_ops_access_admin"));
    }
    const r486 = readFileSync(join(process.cwd(), "supabase/rollbacks/486_ops_building_access.sql"), "utf8");
    expect(r486).not.toMatch(/DROP FUNCTION[^;]*(has_unscoped_permission|is_ops_team)/);
  });

  it("turns RLS on for every new table and keeps anon out", () => {
    const schema = read("486_");
    const rls = read("487_");
    const tables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1]);
    expect(tables.length).toBe(9); // 7 data tables + the r5 RPC marker table + the r8 Olarm throttle
    for (const t of tables) {
      expect(rls).toMatch(new RegExp(`ALTER TABLE public\\.${t}\\s+ENABLE ROW LEVEL SECURITY`));
      expect(rls).toContain(`public.${t}`);
    }
    expect(rls).toMatch(/FROM anon;/);
  });

  it("keeps acks and the alarm log append-only, and seeds no people", () => {
    const schema = read("486_");
    const rls = read("487_");
    expect(rls).toMatch(/REVOKE UPDATE, DELETE, TRUNCATE ON public\.ops_access_acks, public\.ops_access_alarm_log FROM authenticated/);
    expect(schema).not.toMatch(/INSERT INTO public\.ops_access_members/);
    expect(schema).not.toMatch(/INSERT INTO public\.user_permissions/);
  });

  it("every SECURITY DEFINER function pins search_path", () => {
    const sql = read("486_") + read("487_");
    const definers = sql.split(/CREATE OR REPLACE FUNCTION/).slice(1);
    for (const fn of definers) if (/SECURITY DEFINER/.test(fn.slice(0, 400))) expect(fn.slice(0, 400)).toMatch(/SET search_path = ''/);
  });

  it("r2: no direct alarm-log insert, face is enroller-only, rollbacks exist and clear grants", () => {
    const schema = read("486_");
    const rls = read("487_");
    expect(rls).not.toMatch(/CREATE POLICY ops_access_alarm_log_insert/);
    expect(rls).toMatch(/REVOKE INSERT ON public\.ops_access_acks, public\.ops_access_alarm_log FROM authenticated/);
    expect(schema).toMatch(/can_enrol_ops_access_face\(\)[\s\S]*?SELECT public\.has_unscoped_permission\('operations\.access\.face_enrol'\);/);
    expect(schema).toMatch(/ops_access_user_frozen/);
    expect(rls).toMatch(/ops_access_user_link_ok\(id, user_id\)/);
    const rb = (n: string) => readFileSync(join(process.cwd(), "supabase/rollbacks", n), "utf8");
    const r486 = rb("486_ops_building_access.sql");
    expect(r486).toMatch(/DROP FUNCTION IF EXISTS public\.can_sponsor_ops_access\(uuid\)/);
    expect(r486.indexOf("DELETE FROM public.user_permissions")).toBeLessThan(r486.indexOf("DELETE FROM public.permissions"));
    expect(r486.indexOf("DELETE FROM public.role_permissions")).toBeLessThan(r486.indexOf("DELETE FROM public.permissions"));
    expect(rb("487_ops_building_access_rls.sql")).toMatch(/DROP FUNCTION IF EXISTS public\.can_sponsor_ops_access\(uuid\)/);
    expect(rls).toMatch(/438/);
    expect(schema).toMatch(/438/);
  });

  it("r3: face self-enrol only for enrollers, cap is nullable, school-leader funnel is a distinct request type, nothing seeded", () => {
    const schema = read("486_");
    const rls = read("487_");
    expect(schema).toMatch(/cap\s+integer DEFAULT 3 CHECK \(cap IS NULL/);
    expect(schema).toMatch(/self_request_allowed\s+boolean NOT NULL DEFAULT false/);
    expect(schema).toMatch(/request_type\s+text NOT NULL DEFAULT 'sponsored' CHECK \(request_type IN \('sponsored', 'school_leader_self'\)\)/);
    expect(schema).toMatch(/ops_access_gates_valid/);
    expect(schema).toMatch(/ops_access_self_request_not_allowed/);
    expect(schema).toMatch(/ops_access_request_type_frozen/);
    expect(rls).toMatch(/school_leader_self/);
    // No people or grants are written by the migration (previews share the prod DB).
    expect(schema).not.toMatch(/INSERT INTO public\.(user_permissions|people|profiles|ops_access_members)/);
    const rb = readFileSync(join(process.cwd(), "supabase/rollbacks/486_ops_building_access.sql"), "utf8");
    expect(rb).toMatch(/ops_access_gates_valid/);
  });

  it("r5: the guard recognises its RPCs by an unforgeable marker, not a settable GUC", () => {
    const schema = read("486_");
    const rls = read("487_");
    expect(schema).not.toMatch(/current_setting\('app\.ops_access_rpc'/);
    expect(schema).not.toMatch(/set_config\('app\.ops_access_rpc'/);
    expect(schema).toMatch(/CREATE TABLE IF NOT EXISTS public\.ops_access_rpc_ctx/);
    expect(schema).toMatch(/REVOKE ALL ON public\.ops_access_rpc_ctx FROM PUBLIC, anon, authenticated, service_role/);
    expect(schema).toMatch(/WHERE xid = txid_current\(\) AND member_id = NEW\.id/);
    // each of the three RPCs marks, updates, and clears
    expect(schema.match(/INSERT INTO public\.ops_access_rpc_ctx/g)?.length).toBe(3);
    expect(schema.match(/DELETE FROM public\.ops_access_rpc_ctx/g)?.length).toBe(3);
    expect(rls).toMatch(/REVOKE ALL ON public\.ops_access_rpc_ctx FROM PUBLIC, authenticated, service_role/);
    const rb = readFileSync(join(process.cwd(), "supabase/rollbacks/486_ops_building_access.sql"), "utf8");
    expect(rb).toMatch(/ops_access_rpc_ctx/);
  });

  it("r4: every move into approved/active/declined is a decision; the DB floors the cap; face enroller ids are not open", () => {
    const schema = read("486_");
    expect(schema).toMatch(/is_decision := NEW\.status IN \('approved', 'active', 'declined'\)\s+AND OLD\.status IN \('pending', 'declined', 'revoked'\)/);
    expect(schema).toMatch(/ops_access_decision_not_rpc/);
    expect(schema).toMatch(/ops_access_admin_only/);
    expect(schema).toMatch(/ops_access_bad_status_move/);
    expect(schema).toMatch(/NEW\.decided_by IN \(OLD\.user_id, NEW\.user_id, OLD\.sponsor_id, NEW\.sponsor_id\)/);
    expect(schema).toMatch(/BEFORE UPDATE OF cap ON public\.ops_access_groups/);
    expect(schema).toMatch(/ops_access_cap_below_held/);
    expect(schema).toMatch(/ops_access_face_enroller_ids\(\) TO authenticated, service_role/);
    expect(schema).toMatch(/u\.id = auth\.uid\(\) OR public\.is_ops_access_admin\(\)/);
    const rb = readFileSync(join(process.cwd(), "supabase/rollbacks/486_ops_building_access.sql"), "utf8");
    expect(rb).toMatch(/ops_access_groups_cap_floor/);
  });
  it("r6: reinstate redoes onboarding; walkthroughs are signed off by walkthrough_signoff holders only", () => {
    const schema = read("486_");
    // Item 1: a decision out of revoked clears both onboarding stamps (so it lands on approved).
    expect(schema).toMatch(/OLD\.status = 'revoked'[\s\S]{0,700}NEW\.walkthrough_at := NULL; NEW\.walkthrough_by := NULL; NEW\.walkthrough_by_name := NULL;\s+NEW\.face_enrolled_at := NULL; NEW\.face_enrolled_by := NULL; NEW\.face_enrolled_by_name := NULL;/);
    // Item 2: the key is registered, not granted; RPC + guard + gates enforce it.
    expect(schema).toMatch(/\('operations', 'operations\.access\.walkthrough_signoff', /);
    expect(schema).not.toMatch(/INSERT INTO public\.(user_permissions|role_permissions)/);
    expect(schema).toMatch(/can_signoff_ops_access_walkthrough\(\)/);
    expect(schema).toMatch(/p_walk_by <> p_user OR public\.ops_access_holds_walkthrough_signoff\(p_user\)/);
    expect(schema).toMatch(/ops_access_walkthrough_signoff_only/);
    expect(schema).toMatch(/REVOKE ALL ON FUNCTION public\.ops_access_holds_walkthrough_signoff\(uuid\) FROM PUBLIC, anon, authenticated/);
    expect(schema).not.toMatch(/self_walkthrough_needs_own_face/);
    expect(read("487_")).toMatch(/OR public\.can_signoff_ops_access_walkthrough\(\)/);
    const rb = readFileSync(join(process.cwd(), "supabase/rollbacks/486_ops_building_access.sql"), "utf8");
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS public\.ops_access_holds_walkthrough_signoff\(uuid\)/);
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS public\.can_signoff_ops_access_walkthrough\(\)/);
    expect(rb).toMatch(/'operations\.access\.walkthrough_signoff'\);/);
  });

  it("r8: reinstating clears the signature too; Olarm calls are throttled and fully logged", () => {
    const schema = read("486_");
    const rls = read("487_");
    // Item 1: out of revoked, the signature goes as well, and reinstated_at is the guard's alone.
    expect(schema).toMatch(/reinstated_at\s+timestamptz/);
    expect(schema).toMatch(/OLD\.status = 'revoked'[\s\S]{0,700}NEW\.reinstated_at := now\(\);\s+NEW\.signed_at := NULL; NEW\.signed_name := NULL; NEW\.conditions_version := NULL;/);
    expect(schema).toMatch(/NEW\.reinstated_at := OLD\.reinstated_at;/);
    expect(schema).toMatch(/NEW\.signed_name IS DISTINCT FROM OLD\.signed_name/);
    expect(schema).toMatch(/NEW\.conditions_version IS DISTINCT FROM OLD\.conditions_version/);
    // r7's service-path decider check is still there.
    expect(schema).toMatch(/NEW\.decided_by IS NULL OR NEW\.decided_by IS NOT DISTINCT FROM OLD\.decided_by/);
    // Item 2: the log carries Olarm's status and the state read back; the claim throttles.
    expect(schema).toMatch(/olarm_status\s+integer CHECK/);
    expect(schema).toMatch(/state_after\s+text CHECK/);
    expect(schema).toMatch(/'unconfirmed'/);
    expect(schema).toMatch(/FUNCTION public\.ops_access_log_alarm\(\s*p_actor uuid, p_command text, p_area integer, p_result text, p_detail text,\s*p_olarm_status integer, p_state_after text, p_mock boolean/);
    expect(schema).toMatch(/FUNCTION public\.ops_access_olarm_claim\(p_actor uuid, p_kind text\)/);
    expect(schema).toMatch(/interval '20 seconds'/);
    expect(schema).toMatch(/FROM public\.ops_access_olarm_throttle WHERE kind = p_kind FOR UPDATE/);
    expect(rls).toMatch(/ALTER TABLE public\.ops_access_olarm_throttle\s+ENABLE ROW LEVEL SECURITY/);
    // Nothing secret goes to the database.
    expect(schema).not.toMatch(/OLARM_API_TOKEN|api_key|bearer/i);
    const rb = readFileSync(join(process.cwd(), "supabase/rollbacks/486_ops_building_access.sql"), "utf8");
    expect(rb).toMatch(/ops_access_olarm_throttle/);
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS public\.ops_access_olarm_claim\(uuid, text\)/);
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS public\.ops_access_log_alarm\(uuid, text, integer, text, text, integer, text, boolean\)/);
  });

  it("r9: the alarm log, Olarm slot and cached state are server-only; reads have their own budget", () => {
    const schema = read("486_");
    const rls = read("487_");
    // S1: no API role but service_role executes the three writers; the internals are nobody's.
    for (const sig of ["ops_access_log_alarm\\(uuid, text, integer, text, text, integer, text, boolean\\)", "ops_access_olarm_claim\\(uuid, text\\)", "ops_access_set_area_state\\(uuid, integer, text, text\\)"]) {
      expect(schema).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${sig} FROM PUBLIC, anon, authenticated;`));
      expect(schema).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${sig} TO service_role;`));
      expect(schema).not.toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${sig} TO authenticated`));
    }
    expect(schema).toMatch(/REVOKE ALL ON FUNCTION public\.ops_access_alarm_allowed_for\(uuid\) FROM PUBLIC, anon, authenticated, service_role/);
    expect(schema).toMatch(/REVOKE ALL ON FUNCTION public\.ops_access_user_name\(uuid\) FROM PUBLIC, anon, authenticated, service_role/);
    expect(rls).not.toMatch(/CREATE POLICY ops_access_alarm_state_write/);
    expect(rls).toMatch(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.ops_access_alarm_state FROM authenticated/);
    // S1: who took the slot; refusals capped; detail capped; N4 areas 0–8.
    expect(schema).toMatch(/last_by\s+uuid REFERENCES public\.users/);
    expect(schema).toMatch(/IF refusals >= 20 THEN RETURN NULL; END IF;/);
    expect(schema).toMatch(/left\(p_detail, 200\)/);
    expect(schema).toMatch(/area\s+integer NOT NULL CHECK \(area BETWEEN 0 AND 8\)/);
    // S2: a row per kind; reads skip a fresh cache; refused presses don't count.
    expect(schema).toMatch(/kind\s+text PRIMARY KEY CHECK \(kind IN \('action', 'read'\)\)/);
    expect(schema).toMatch(/'reason', 'fresh'/);
    expect(schema).toMatch(/result <> 'refused' AND at > clock_timestamp\(\) - interval '2 minutes'/);
    const rb = readFileSync(join(process.cwd(), "supabase/rollbacks/486_ops_building_access.sql"), "utf8");
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS public\.ops_access_set_area_state\(uuid, integer, text, text\)/);
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS public\.ops_access_alarm_allowed_for\(uuid\)/);
    expect(rb).toMatch(/DROP FUNCTION IF EXISTS public\.ops_access_user_name\(uuid\)/);
  });
});
