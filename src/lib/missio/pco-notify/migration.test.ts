import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../../..");
const file = "461_missio_pco_schedule_request.sql";
const migration = readFileSync(path.join(root, "supabase/migrations", file), "utf8");
const rollback = readFileSync(path.join(root, "supabase/rollbacks", file), "utf8");

function stripSqlComments(sql: string) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--.*$/gm, "");
}

const code = stripSqlComments(migration);
// DDL only: drop COMMENT ON … IS '…'; statements (their prose mentions phones/secrets).
const ddl = code.replace(/COMMENT ON [\s\S]*?';\s*$/gm, "");
const down = stripSqlComments(rollback);
const tables = [
  "missio_pco_assignments",
  "missio_pco_wa_messages",
  "missio_pco_webhook_receipts",
  "missio_pco_writebacks",
];
// Jack (30 Nov 2026 23:01 SAST): pastors and team leaders. 'team_leader' is the
// org_staff_roles.role value (338 CHECK) and Backend's MISSIO_NOTIFY_BOARD_ROLES /
// MISSIO_SUNDAY_ROSTER_ROLES. 458's is_active_hub_user() covers has_org_role_id
// skipping users.is_active.
const MISSIO_461_READ_ROLES = ["pastor", "team_leader"] as const;
const readUsing =
  "(SELECT public.is_active_hub_user())\n    AND public.has_org_role_id(org_id, ARRAY['pastor', 'team_leader'])";

describe("461 Missio PCO scheduling request", () => {
  it("is migration 461, one transaction, with a rollback", () => {
    expect(code.trim().startsWith("BEGIN;")).toBe(true);
    expect(code.trim().endsWith("COMMIT;")).toBe(true);
    expect(rollback).toMatch(/Rollback for 461_missio_pco_schedule_request/);
  });

  it("creates the four tables idempotently and seeds nothing", () => {
    for (const table of tables) {
      expect(code).toMatch(new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table} \\(`));
    }
    expect(code).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(code).not.toMatch(/\bUPDATE\s+public\./i);
  });

  it("has no DO blocks, SET ROLE or cron jobs; only updated_at and the status-stamp triggers", () => {
    expect(code).not.toMatch(/\bDO\s+\$/i);
    expect(code).not.toMatch(/SET ROLE/i);
    expect(code).not.toMatch(/\bcron\./i);
    expect(code).not.toMatch(/SECURITY DEFINER/i);
    const functions = code.match(/CREATE (OR REPLACE )?FUNCTION public\.\w+/g) ?? [];
    expect(functions).toEqual(["CREATE OR REPLACE FUNCTION public.missio_pco_assignments_status_stamp"]);
    const triggers = code.match(/CREATE TRIGGER \w+/g) ?? [];
    expect(triggers).toEqual([
      "CREATE TRIGGER missio_pco_assignments_status_stamp",
      "CREATE TRIGGER set_updated_at",
      "CREATE TRIGGER set_updated_at",
      "CREATE TRIGGER set_updated_at",
    ]);
    expect(code.match(/EXECUTE FUNCTION public\.handle_updated_at\(\)/g)).toHaveLength(3);
  });

  it("pins pco_status_changed_at / pco_status_change_source and the stamp trigger", () => {
    expect(code).toMatch(/\n  pco_status_changed_at    timestamptz NULL,\n  pco_status_change_source text NULL\n/);
    expect(code).toMatch(/CHECK \(pco_status_change_source IN \('writeback', 'sync'\)\)/);
    expect(code).toMatch(
      /CONSTRAINT missio_pco_assignments_status_change_pair CHECK \(\s+\(pco_status_changed_at IS NULL\) = \(pco_status_change_source IS NULL\)\s+\)/,
    );
    const fn = code.match(/CREATE OR REPLACE FUNCTION public\.missio_pco_assignments_status_stamp\(\)[\s\S]*?\$\$;/)?.[0] ?? "";
    expect(fn).toMatch(/SECURITY INVOKER\s+SET search_path = ''/);
    expect(fn).toMatch(
      /BEGIN\s+IF NEW\.pco_status IS DISTINCT FROM OLD\.pco_status\s+AND NEW\.pco_status_changed_at IS NOT DISTINCT FROM OLD\.pco_status_changed_at THEN\s+NEW\.pco_status_changed_at := now\(\);\s+NEW\.pco_status_change_source := 'sync';\s+END IF;\s+RETURN NEW;\s+END;/,
    );
    expect(fn).not.toMatch(/TG_OP|INSERT/);
    expect(code).toMatch(
      /REVOKE ALL ON FUNCTION public\.missio_pco_assignments_status_stamp\(\) FROM PUBLIC, anon, authenticated;/,
    );
    expect(code).not.toMatch(/GRANT [^;]*missio_pco_assignments_status_stamp[^;]*TO (PUBLIC|anon|authenticated)/i);
    expect(code).toMatch(
      /DROP TRIGGER IF EXISTS missio_pco_assignments_status_stamp ON public\.missio_pco_assignments;\s+CREATE TRIGGER missio_pco_assignments_status_stamp\s+BEFORE UPDATE ON public\.missio_pco_assignments\s+FOR EACH ROW EXECUTE FUNCTION public\.missio_pco_assignments_status_stamp\(\);/,
    );
    // No defaults, no future-skew CHECK, no index on the new columns.
    expect(code).not.toMatch(/pco_status_change(d_at|_source)[^\n,]*DEFAULT/);
    expect(code).not.toMatch(/pco_status_changed_at\s*[<>]=?\s*now\(\)/);
    expect(code).not.toMatch(/INDEX[^;]*pco_status_change/);
  });

  it("builds only the scheduling request: no reminder tables, columns, kinds or slots", () => {
    expect(code).not.toMatch(/remind/i);
    expect(code).not.toMatch(/\bslot\b/i);
    expect(code).not.toMatch(/leader_reply/);
    expect(code).toMatch(
      /CHECK \(kind IN \('request', 'confirmation', 'reason_prompt', 'writeback_error',\s+'already_recorded', 'accept', 'decline', 'reason'\)\)/,
    );
    expect(code).toMatch(/AND kind IN \('request', 'confirmation', 'reason_prompt', 'writeback_error', 'already_recorded'\)/);
  });

  it("does not depend on 460", () => {
    expect(code).not.toMatch(/missio_pco_config/);
    expect(code).not.toMatch(/missio_pco_team_map/);
  });

  it("stores no phone numbers, names, tokens, secrets or payloads", () => {
    expect(ddl).toMatch(/CREATE TABLE IF NOT EXISTS public\.missio_pco_writebacks/);
    expect(ddl).not.toMatch(/COMMENT ON/);
    expect(ddl).not.toMatch(/phone/i);
    expect(ddl).not.toMatch(/\b(first_name|last_name|full_name|display_name|profile_name)\b/);
    expect(ddl).not.toMatch(/\btoken\b/i);
    expect(ddl).not.toMatch(/\bsecret\b/i);
    expect(ddl).not.toMatch(/\b(payload|body)\s+(jsonb|json|text)\b/i);
  });

  it("enables RLS, revokes anon/PUBLIC, gives authenticated SELECT and service_role ALL", () => {
    for (const table of tables) {
      expect(code).toMatch(new RegExp(`ALTER TABLE public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`));
      expect(code).toMatch(new RegExp(`REVOKE ALL ON TABLE public\\.${table}\\s+FROM PUBLIC, anon, authenticated;`));
      expect(code).toMatch(new RegExp(`GRANT SELECT ON TABLE public\\.${table}\\s+TO authenticated;`));
      expect(code).toMatch(new RegExp(`GRANT ALL ON TABLE public\\.${table}\\s+TO service_role;`));
    }
    expect(code).toMatch(/REVOKE ALL ON SEQUENCE public\.missio_pco_webhook_receipts_id_seq FROM PUBLIC, anon, authenticated;/);
    expect(code).not.toMatch(/GRANT [^;]*\bTO\s+[^;]*\banon\b/i);
    expect(code).not.toMatch(/GRANT [^;]*\bTO\s+PUBLIC\b/i);
    expect(code).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*TO authenticated/i);
  });

  it("has one pastor + team_leader SELECT policy per table, with no is_admin() or org 'admin' arm", () => {
    const policies = code.match(/CREATE POLICY[\s\S]*?;/g) ?? [];
    expect(policies).toHaveLength(4);
    expect(readUsing).toContain(`ARRAY[${MISSIO_461_READ_ROLES.map((r) => `'${r}'`).join(", ")}]`);
    for (const policy of policies) {
      expect(policy).toMatch(/FOR SELECT\s+TO authenticated/);
      expect(policy).toMatch(/^CREATE POLICY "Missio pastors and team leaders read /);
      expect(policy).toContain(readUsing);
      expect(policy).not.toMatch(/is_admin|has_role|'admin'|'coach'|'house_church_leader'|'team_lead'(?!er)/);
      expect(policy).not.toMatch(/WITH CHECK/);
      expect(policy).not.toMatch(/\banon\b|\bpublic\b(?!\.)/);
    }
  });

  it("drops every earlier draft policy name on re-apply", () => {
    for (const label of ["PCO assignments", "PCO WhatsApp messages", "PCO webhook receipts", "PCO writebacks"]) {
      for (const prefix of ["Missio leaders read", "Missio pastors read", "Missio pastors and team leaders read"]) {
        expect(code).toContain(`DROP POLICY IF EXISTS "${prefix} ${label}"`);
      }
    }
    expect(migration).toMatch(/ROLLBACK FIRST on any database that has an earlier draft of 461/);
    expect(rollback).toMatch(/required first step before re-applying 461/);
  });

  it("enforces idempotency with unique keys", () => {
    expect(code).toMatch(/CONSTRAINT missio_pco_assignments_plan_person_id_key UNIQUE \(plan_person_id\)/);
    expect(code).toMatch(/CONSTRAINT missio_pco_wa_messages_idempotency_key_key UNIQUE \(idempotency_key\)/);
    expect(code).toMatch(/CONSTRAINT missio_pco_wa_messages_wamid_key UNIQUE \(wamid\)/);
    expect(code).toMatch(/CONSTRAINT missio_pco_webhook_receipts_delivery_id_key UNIQUE \(delivery_id\)/);
    expect(code).toMatch(
      /missio_pco_wa_messages_one_request_key\s+ON public\.missio_pco_wa_messages \(assignment_id, notification_sent_at\) NULLS NOT DISTINCT\s+WHERE kind = 'request'/,
    );
    expect(code).toMatch(/missio_pco_writebacks_one_pending_key\s+ON public\.missio_pco_writebacks \(assignment_id\)\s+WHERE status = 'pending'/);
    // One pending or succeeded writeback per tap; failed/unconfirmed may be retried.
    // Dropped first so a re-apply replaces an earlier draft's full unique index.
    expect(code).toMatch(
      /DROP INDEX IF EXISTS public\.missio_pco_writebacks_inbound_message_key;\s+CREATE UNIQUE INDEX missio_pco_writebacks_inbound_message_key\s+ON public\.missio_pco_writebacks \(inbound_message_id\)\s+WHERE inbound_message_id IS NOT NULL AND status IN \('pending', 'succeeded'\);/,
    );
    expect(code.match(/missio_pco_writebacks_inbound_message_key/g)).toHaveLength(2);
    expect(code).not.toMatch(/ON CONFLICT/i);
  });

  it("uses org-safe composite FKs; audit can't be cascaded away", () => {
    expect(code).toMatch(/REFERENCES public\.organisations \(id\) ON DELETE RESTRICT/);
    expect(code).toMatch(/CONSTRAINT missio_pco_assignments_id_org_key UNIQUE \(id, org_id\)/);
    expect(code.match(/REFERENCES public\.missio_pco_assignments \(id, org_id\) ON DELETE RESTRICT/g)).toHaveLength(2);
    expect(code).not.toMatch(/ON DELETE CASCADE/);
    expect(code).toMatch(/removed_from_pco_at\s+timestamptz NULL/);
    expect(code).toMatch(/WHERE pco_status = 'U' AND removed_from_pco_at IS NULL/);
    expect(code).toMatch(/REFERENCES public\.missio_whatsapp_threads \(id, org_id\) ON DELETE SET NULL \(thread_id\)/);
    expect(code).toMatch(/CONSTRAINT missio_pco_wa_messages_id_assignment_org_key UNIQUE \(id, assignment_id, org_id\)/);
    expect(code).toMatch(
      /FOREIGN KEY \(inbound_message_id, assignment_id, org_id\)\s+REFERENCES public\.missio_pco_wa_messages \(id, assignment_id, org_id\) ON DELETE RESTRICT/,
    );
    expect(code).not.toMatch(/REFERENCES public\.missio_pco_wa_messages \(id\)/);
    expect(code).toMatch(/inbound_message_id\s+uuid NULL,/);
    expect(code).toMatch(/REFERENCES public\.users \(id\) ON DELETE SET NULL/);
  });

  it("checks PCO ids, statuses and message shapes", () => {
    expect(code).toMatch(/CHECK \(pco_status IN \('U', 'C', 'D'\)\)/);
    expect(code).toMatch(/CHECK \(plan_person_id ~ '\^\[0-9\]\{1,20\}\$'\)/);
    expect(code).toMatch(/missio_pco_wa_messages_direction_shape CHECK/);
    expect(code).toMatch(/missio_pco_writebacks_reason_only_decline CHECK/);
    expect(code).toMatch(/missio_pco_writebacks_confirmed_shape CHECK/);
    // Postgres regex repetition counts must stay <= 255.
    for (const m of code.matchAll(/\{(\d+),(\d+)\}/g)) {
      expect(Number(m[2])).toBeLessThanOrEqual(255);
    }
  });

  it("rollback drops the four tables, children first, and nothing shared", () => {
    const drops = down.match(/DROP TABLE IF EXISTS public\.\w+/g) ?? [];
    expect(drops).toEqual([
      "DROP TABLE IF EXISTS public.missio_pco_writebacks",
      "DROP TABLE IF EXISTS public.missio_pco_wa_messages",
      "DROP TABLE IF EXISTS public.missio_pco_webhook_receipts",
      "DROP TABLE IF EXISTS public.missio_pco_assignments",
    ]);
    expect(down.match(/DROP FUNCTION[^;]*;/g)).toEqual([
      "DROP FUNCTION IF EXISTS public.missio_pco_assignments_status_stamp();",
    ]);
    expect(down.indexOf("DROP FUNCTION")).toBeGreaterThan(down.indexOf("DROP TABLE IF EXISTS public.missio_pco_assignments"));
    expect(down).not.toMatch(/missio_whatsapp_threads|organisations/);
  });
});
