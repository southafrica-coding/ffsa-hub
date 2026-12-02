import { execFileSync } from "node:child_process";
import { describe, it } from "vitest";

// HULC phase 1 (migrations 479–483) RLS, RPC and concurrency rules,
// against a throwaway database — same shape as
// src/lib/missio/care-rls.test.ts, but opt-in and uniquely named.
//
// It runs ONLY when both are true:
//   1. HULC_RLS_DB_TEST=1 is set (explicit opt-in), and
//   2. this machine has a local Postgres reachable as `sudo -n -u postgres`.
// CI sets neither, so it skips. The database it creates is named
// hulc_rls_test_<pid>_<time>; it is created fresh and dropped in a
// `finally`, and nothing else is ever dropped.
//
//   HULC_RLS_DB_TEST=1 npx vitest run src/lib/hulc/rls.test.ts
//
// By hand, same checks:
//   createdb hulc_phase1_scratch
//   psql -v ON_ERROR_STOP=1 -d hulc_phase1_scratch -f supabase/tests/hulc_phase1_rls.sql
//   HULC_RACE_DB=hulc_phase1_scratch PSQL="psql" bash supabase/tests/hulc_phase1_race.sh
//
// Covers: anon gets nothing; a department / Leadership member or a plain
// HULC member reads nothing; FFSA admin and super_admin read everything;
// national > region > campus scope; core team see own people plus the
// campus inbox; hosts (live host grant only) see no table rows, only the
// host-level function; minors are captain-only; the core team cap of 5
// holds on assignment, reactivation and under REPEATABLE READ; opt-out
// is locked to the captain reversal; hulc_capture (idempotency, WhatsApp
// dedupe, race retry, minors); hulc_bump_count; close-night gap check;
// append-only timeline and access log.

const OPT_IN = process.env.HULC_RLS_DB_TEST === "1";

function postgresUp(): boolean {
  try {
    execFileSync("sudo", ["-n", "-u", "postgres", "pg_isready", "-q"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const dbName = `hulc_rls_test_${process.pid}_${Date.now()}`;
const pg = (args: string[]) => execFileSync("sudo", ["-n", "-u", "postgres", ...args], { stdio: "pipe", cwd: process.cwd() });

describe.skipIf(!OPT_IN || !postgresUp())("HULC phase 1 RLS", () => {
  it("roles, RPCs and concurrency on a throwaway database", () => {
    if (!/^hulc_rls_test_\d+_\d+$/.test(dbName)) throw new Error(`unsafe database name ${dbName}`);
    pg(["createdb", dbName]);
    try {
      pg(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-d", dbName, "-f", "supabase/tests/hulc_phase1_rls.sql"]);
      execFileSync("bash", ["supabase/tests/hulc_phase1_race.sh"], {
        stdio: "pipe",
        cwd: process.cwd(),
        env: { ...process.env, HULC_RACE_DB: dbName, PSQL: "sudo -n -u postgres psql" },
      });
    } finally {
      pg(["dropdb", "--if-exists", dbName]);
    }
  }, 180_000);
});
