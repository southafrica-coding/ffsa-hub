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

  it("turns RLS on for every new table and keeps anon out", () => {
    const schema = read("486_");
    const rls = read("487_");
    const tables = [...schema.matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map((m) => m[1]);
    expect(tables.length).toBe(7);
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
});
