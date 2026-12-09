import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

// Migration 462 swaps campaign-drip-send from Bearer <secret> to a
// 5-minute HMAC so the shared CRON_SECRET never enters pg_net's
// PUBLIC-readable queue. These checks pin the SQL token format to
// the app's dripToken() shape (fix/drip-cron-hmac):
//   Authorization: Drip <w>.<hex>
//   w   = floor(unix seconds / 300)
//   hex = encode(hmac('drip:' || w, vault ffsa_cron_secret, 'sha256'), 'hex')
// Behaviour and SQL/Node byte-parity are exercised against a local
// Postgres harness (hub-qa/drip-hmac/test-drip-hmac-job.sh), not here.

const root = path.resolve(__dirname, "../../..");
const migration = readFileSync(
  path.join(root, "supabase/migrations/462_drip_cron_hmac_job.sql"),
  "utf8"
);
const rollback = readFileSync(
  path.join(root, "supabase/rollbacks/462_drip_cron_hmac_job.sql"),
  "utf8"
);
const migration152 = readFileSync(
  path.join(root, "supabase/migrations/152_campaign_drip_pg_cron.sql"),
  "utf8"
);
const code = (sql: string) => sql.replace(/--.*$/gm, "");

const JOB_BODY = /\$job\$([\s\S]*?)\$job\$/;

describe("462 drip cron HMAC job", () => {
  it("looks up campaign-drip-send by jobname and alter_job's only the command", () => {
    const sql = code(migration);
    expect(sql).toMatch(/select jobid into jid from cron\.job where jobname = 'campaign-drip-send'/);
    expect(sql).toMatch(/raise exception 'campaign-drip-send job not found'/);
    expect(sql).toMatch(/perform cron\.alter_job\(/);
    expect(sql).toMatch(/job_id\s+:=\s+jid/);
    expect(sql).toMatch(/command\s+:=/);
    expect(sql).not.toMatch(/job_id\s+:=\s+\d+/);
    expect(sql).not.toMatch(/cron\.alter_job\([^)]*schedule/);
  });

  it("builds Authorization as 'Drip ' || w || '.' || hex(hmac('drip:' || w)) over a 300s window", () => {
    const sql = code(migration);
    const body = JOB_BODY.exec(sql)?.[1];
    expect(body).toBeTruthy();
    expect(body).toMatch(
      /'Drip '\s*\|\|\s*t\.w\s*\|\|\s*'\.'\s*\|\|\s*encode\(\s*extensions\.hmac\(\s*'drip:'\s*\|\|\s*t\.w\s*,/
    );
    expect(body).toMatch(/extensions\.hmac\([\s\S]*?'sha256'\s*\)/);
    expect(body).toMatch(/encode\([\s\S]*?,\s*'hex'\s*\)/);
    expect(body).toMatch(
      /from \(select floor\(extract\(epoch from now\(\)\)\s*\/\s*300\)::bigint as w\) t/
    );
    expect(body).toMatch(/timeout_milliseconds\s+:=\s+55000/);
    expect(body).toMatch(
      /vault\.decrypted_secrets\s+where name = 'ffsa_app_url'\)\s*\|\|\s*'\/api\/cron\/send-scheduled'/
    );
    expect(body).toMatch(
      /select decrypted_secret from vault\.decrypted_secrets\s+where name = 'ffsa_cron_secret'/
    );
    // w must come from now() at run time, not a literal baked in at apply.
    expect(body).toMatch(/extract\(epoch from now\(\)\)/);
    expect(body).not.toMatch(/floor\(\s*\d+\s*\/\s*300\s*\)/);
  });

  it("does not put a literal secret in the migration or the stored command", () => {
    const sql = code(migration);
    const body = JOB_BODY.exec(sql)?.[1] ?? "";
    // Comments may mention the old Bearer job; the executable SQL must not.
    expect(sql).not.toMatch(/Bearer /);
    expect(body).not.toMatch(/Bearer /);
    // The vault name is the only mention of the secret; the value is read at run time.
    expect(sql).toMatch(/name = 'ffsa_cron_secret'/);
    expect(sql).not.toMatch(/vault\.create_secret\s*\(/);
    expect(sql).not.toMatch(/CRON_SECRET\s*=/);
    // No hex literal that could be a baked token, and no quoted hmac key besides the vault select.
    expect(body).not.toMatch(/hmac\(\s*'drip:'\s*\|\|\s*t\.w\s*,\s*'/);
    expect(migration).not.toMatch(/['"][0-9a-f]{64}['"]/);
  });

  it("rollback re-applies 152's Bearer cron.schedule block exactly", () => {
    const rb = code(rollback);
    const m152 = code(migration152);
    expect(rb).toMatch(/cron\.unschedule\('campaign-drip-send'\)/);
    expect(rb).toMatch(/cron\.schedule\(\s*'campaign-drip-send'\s*,\s*'\*\/5 \* \* \* \*'/);
    const rbJob = JOB_BODY.exec(rb)?.[1];
    const m152Job = JOB_BODY.exec(m152)?.[1];
    expect(rbJob).toBeTruthy();
    expect(m152Job).toBeTruthy();
    expect(rbJob).toEqual(m152Job);
    expect(rbJob).toMatch(/'Bearer '\s*\|\|\s*\(select decrypted_secret from vault\.decrypted_secrets/);
    expect(rbJob).toMatch(/timeout_milliseconds\s+:=\s+55000/);
    expect(rb).not.toMatch(/Drip /);
    expect(rb).not.toMatch(/extensions\.hmac/);
  });
});
