import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

// pg_net's `net` schema is owned by supabase_admin, and every grant on it (USAGE for
// PUBLIC/anon/authenticated, ALL on the queue and response tables for PUBLIC, EXECUTE on
// the http functions for PUBLIC) was made by supabase_admin. Our migrations run as
// postgres, which is not the owner, not a member of it and holds no grant option, so a
// REVOKE on net.* only prints "no privileges could be revoked" and changes nothing
// (461 notes; Supabase KB "Revoking access to pg_net objects has no effect"). Closing
// that access needs Supabase. Until then anon/authenticated can only reach net through
// the Data API or through SQL we write, so this guard keeps both doors shut:
//   - `net` is never added to the exposed API schemas;
//   - no app code queries the `net` schema with a Supabase client;
//   - no migration grants on net (it can't), or revokes on net (it silently no-ops);
//   - only the campaign-drip cron job (152, runs as postgres) calls net.http_*; any new
//     caller must be a postgres-owned SECURITY DEFINER or cron job, added here on purpose.

const ROOT = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

function walk(dir: string, exts: string[], out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push(full);
  }
  return out;
}

/** SQL with -- comments and quoted string literals removed, so prose never matches. */
function sqlCode(sql: string): string {
  return sql.replace(/--[^\n]*/g, "").replace(/'(?:[^']|'')*'/g, "''");
}

const MIGRATIONS = readdirSync(path.join(ROOT, "supabase/migrations"))
  .filter((f) => f.endsWith(".sql"))
  .map((f) => ({ file: f, code: sqlCode(read(`supabase/migrations/${f}`)) }));

const NET_CALLERS_ALLOWED = new Set(["152_campaign_drip_pg_cron.sql", "462_drip_cron_hmac_job.sql"]);

describe("pg_net (net schema) exposure guard (461)", () => {
  it("only the allow-listed migration calls net.* functions or touches net tables", () => {
    const callers = MIGRATIONS.filter((m) => /\bnet\s*\.\s*(http_|_http|worker_|wake|check_worker|wait_until)/i.test(m.code)).map((m) => m.file);
    expect(callers.sort()).toEqual([...NET_CALLERS_ALLOWED].sort());
  });

  it("the allow-listed caller runs the request from a pg_cron job (as postgres), not from an API-callable function", () => {
    const m152 = read("supabase/migrations/152_campaign_drip_pg_cron.sql");
    expect(m152).toMatch(/cron\.schedule\(\s*'campaign-drip-send'/);
    expect(sqlCode(m152)).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i);
  });

  it("462 changes the job by name with cron.alter_job and creates no function", () => {
    const m462 = read("supabase/migrations/462_drip_cron_hmac_job.sql");
    expect(sqlCode(m462)).toMatch(/cron\.alter_job\(/);
    expect(m462).toMatch(/jobname\s*=\s*'campaign-drip-send'/);
    expect(sqlCode(m462)).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?FUNCTION/i);
  });

  it("no migration GRANTs or REVOKEs on the net schema or its objects (postgres is not the grantor: it would no-op)", () => {
    const offenders = MIGRATIONS.filter((m) =>
      /\b(GRANT|REVOKE)\b[^;]*\bON\s+(SCHEMA\s+net\b|(ALL\s+(TABLES|FUNCTIONS|SEQUENCES|ROUTINES)\s+IN\s+SCHEMA\s+net\b)|((TABLE|FUNCTION|SEQUENCE|ROUTINE)\s+)?net\s*\.)/i.test(m.code),
    ).map((m) => m.file);
    expect(offenders).toEqual([]);
  });

  it("no migration exposes net to PostgREST (pgrst.db_schemas) or moves pg_net", () => {
    const offenders = MIGRATIONS.filter(
      (m) => /pgrst\.db_schemas/i.test(m.code) || /ALTER\s+EXTENSION\s+pg_net/i.test(m.code),
    ).map((m) => m.file);
    expect(offenders).toEqual([]);
  });

  it("supabase/config.toml, if present, does not list net in [api] schemas", () => {
    const p = path.join(ROOT, "supabase/config.toml");
    if (!existsSync(p)) return;
    const api = /\[api\]([\s\S]*?)(\n\[|$)/.exec(readFileSync(p, "utf8"))?.[1] ?? "";
    const schemas = /^\s*(?:extra_)?schemas\s*=\s*\[([^\]]*)\]/gm;
    for (const m of api.matchAll(schemas)) expect(m[1]).not.toMatch(/["']net["']/);
  });

  it("no app code queries the net schema through a Supabase client", () => {
    const files = walk(path.join(ROOT, "src"), [".ts", ".tsx"]).filter((f) => !f.endsWith(".test.ts"));
    const offenders = files.filter((f) => /\.schema\(\s*["'`]net["'`]\s*\)/.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => path.relative(ROOT, f))).toEqual([]);
  });

  it("the ops check is plain SELECTs and never reads queue/response contents", () => {
    const ops = sqlCode(read("supabase/scripts/ops/list_net_access.sql"));
    expect(ops).not.toMatch(/\b(DO|GRANT|REVOKE|ALTER|CREATE|DROP|INSERT|UPDATE|DELETE|TRUNCATE|BEGIN|SET\s+ROLE)\b/i);
    expect(ops).toMatch(/count\(\*\)::text FROM net\.http_request_queue/);
    expect(ops).not.toMatch(/\b(headers|body|content|url)\b\s*(,|FROM)/i);
  });
});
