import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "vitest";

// Migrations 486 + 487 (RLS, guard trigger, RPCs, rollbacks) against a
// throwaway database: supabase/tests/ops_building_access_rls.sql, which
// encodes Hub Review's PR #852 attack (incl. the B1 relink) as assertions.
// Same pattern as lms-assignments-rls.test.ts: sudo -u postgres where that
// works, or a local throwaway server when OPS_ACCESS_RLS_PGPORT is set, e.g.
//   OPS_ACCESS_RLS_PGPORT=54417 PG_BIN=/usr/lib/postgresql/17/bin npx vitest run building-access/rls
// Skips when neither is available (CI does not start Postgres). Never point
// this at a shared or remote database: it drops and recreates
// ops_building_access_rls on the server it is given.

const DB = "ops_building_access_rls";
const SQL = "supabase/tests/ops_building_access_rls.sql";

type Runner = (bin: string, args: string[]) => void;

function sudoRunner(): Runner | null {
  try {
    execFileSync("sudo", ["-n", "-u", "postgres", "pg_isready", "-q"], { stdio: "ignore" });
    return (bin, args) => execFileSync("sudo", ["-u", "postgres", bin, ...args], { stdio: "pipe", cwd: process.cwd() });
  } catch {
    return null;
  }
}

function localRunner(): Runner | null {
  const port = process.env.OPS_ACCESS_RLS_PGPORT;
  if (!port) return null;
  const host = process.env.OPS_ACCESS_RLS_PGHOST ?? "localhost";
  if (host !== "localhost" && host !== "127.0.0.1") return null; // local only
  const bin = process.env.PG_BIN ?? "";
  const env = { ...process.env, PGHOST: host, PGPORT: port, PGUSER: process.env.OPS_ACCESS_RLS_PGUSER ?? "postgres" };
  try {
    execFileSync(path.join(bin, "pg_isready"), ["-q"], { stdio: "ignore", env });
    return (cmd, args) => execFileSync(path.join(bin, cmd), args, { stdio: "pipe", cwd: process.cwd(), env });
  } catch {
    return null;
  }
}

const run = sudoRunner() ?? localRunner();

describe.skipIf(!run)("OPS building access RLS (migrations 486 + 487)", () => {
  it("Review's r1 attack fails at every step; proper onboarding still works; rollbacks clean", () => {
    run!("dropdb", ["--if-exists", DB]);
    run!("createdb", [DB]);
    run!("psql", ["-q", "-v", "ON_ERROR_STOP=1", "-d", DB, "-f", SQL]);
  }, 120_000);
});
