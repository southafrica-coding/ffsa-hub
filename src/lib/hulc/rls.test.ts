import { execFileSync } from "node:child_process";
import { describe, it } from "vitest";

// HULC phase 1 (migrations 479–482) RLS and RPC rules, against a
// throwaway database — same shape as src/lib/missio/care-rls.test.ts.
// Skips when this machine has no local Postgres (CI does not start one).
// Run by hand with:
//
//   dropdb --if-exists hulc_phase1 && createdb hulc_phase1
//   psql -v ON_ERROR_STOP=1 -d hulc_phase1 -f supabase/tests/hulc_phase1_rls.sql
//
// Covers: anon gets nothing; a department member / Leadership member
// without a HULC role reads no newcomer, phone, response or prayer need;
// FFSA admin and super_admin read everything; national > region > campus
// scope; core team see own people plus the campus inbox; hosts see only
// their night; minors are captain-only; cap of 5 for core team only;
// close-night gap check; append-only timeline.

function postgresUp(): boolean {
  try {
    execFileSync("sudo", ["-n", "-u", "postgres", "pg_isready", "-q"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!postgresUp())("HULC phase 1 RLS", () => {
  it("HULC role (scoped) or FFSA admin; everyone else denied", () => {
    const pg = (args: string[]) => execFileSync("sudo", ["-u", "postgres", ...args], { stdio: "pipe" });
    pg(["dropdb", "--if-exists", "hulc_phase1"]);
    pg(["createdb", "hulc_phase1"]);
    execFileSync(
      "sudo",
      ["-u", "postgres", "psql", "-X", "-v", "ON_ERROR_STOP=1", "-d", "hulc_phase1", "-f", "supabase/tests/hulc_phase1_rls.sql"],
      { stdio: "pipe", cwd: process.cwd() }
    );
  }, 120_000);
});
