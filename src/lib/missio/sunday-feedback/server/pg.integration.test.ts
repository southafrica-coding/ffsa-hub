import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { formatCelebrateFollowup } from "../format";
import { codePoints, jsonBytes, pgJsonbTextBytes, teamAnswersWithinCap } from "../validate";

/**
 * Real-Postgres checks against migrations 460 + 472, on a throwaway local
 * PG17 (its own port and data dir; never Hub Data's instance, never prod).
 * Skipped unless SUNDAY_FEEDBACK_PG_PORT is set; run by
 * /workspace/hub-qa/missio-sunday-feedback/backend-qa/pg-backend.sh.
 */
const PORT = process.env.SUNDAY_FEEDBACK_PG_PORT;
const MISSIO = "10000000-0000-0000-0000-000000000001";

function psql(sql: string): { ok: true; out: string } | { ok: false; code: string; message: string } {
  try {
    const out = execFileSync(
      "psql",
      ["-h", "127.0.0.1", "-p", String(PORT), "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-qAtX"],
      { input: `SET ROLE service_role;\n${sql}`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
    return { ok: true, out: out.trim() };
  } catch (error) {
    const stderr = String((error as { stderr?: unknown }).stderr ?? "");
    const m = /ERROR:\s+([0-9A-Z]{5}):\s+(.*)/.exec(stderr);
    return { ok: false, code: m?.[1] ?? "?", message: m?.[2] ?? stderr };
  }
}

const lit = (text: string) => `$sfb$${text}$sfb$`;
let seq = 0;

/** A fresh sent invite; returns its id and keys. */
function invite(): { id: string; team: string; person: string } {
  seq += 1;
  const team = String(100 + seq);
  const person = String(5000 + seq);
  const r = psql(`INSERT INTO public.missio_sunday_feedback_invites
    (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, hub_team_id, position, channel, status, token_hash, expires_at, sent_at)
    VALUES ('${MISSIO}', '2026-11-29', '777', '${team}', '${person}', NULL, 'Lead', 'whatsapp', 'sent', '${seq.toString(16).padStart(64, "0")}', now() + interval '5 days', now() - interval '1 hour')
    RETURNING id;`);
  if (!r.ok) throw new Error(r.message);
  return { id: r.out.split("\n").at(-1)!, team, person };
}

function insertFeedback(teamAnswers: unknown, celebrate: string | null = null) {
  const inv = invite();
  return psql(`INSERT INTO public.missio_sunday_feedback
    (org_id, invite_id, service_date, pco_plan_id, pco_team_id, pco_person_id, hub_team_id, position, rating, went_well, improve, issues, celebrate_followup, team_answers)
    VALUES ('${MISSIO}', '${inv.id}', '2026-11-29', '777', '${inv.team}', '${inv.person}', NULL, 'Lead', 4, 'ok', 'ok', NULL,
      ${celebrate === null ? "NULL" : lit(celebrate)}, ${lit(JSON.stringify(teamAnswers))}::jsonb);`);
}

/** { k: "😀…€éxx…" } sized so the jsonb text is exactly `target` bytes (multibyte throughout). */
function payloadWithPgBytes(target: number): Record<string, string> {
  const left = target - pgJsonbTextBytes({ k: "" });
  const emojis = Math.floor((left - 5) / 4);
  return { k: "😀".repeat(emojis) + "€é" + "x".repeat(left - 5 - emojis * 4) };
}

describe.skipIf(!PORT)("real Postgres (460 + 472)", () => {
  it("team-map lookup: filters pco_team_id only; an org_id filter would fail (460 has no org_id)", () => {
    expect(psql(`UPDATE public.missio_pco_team_map SET pco_team_id = '9001' WHERE hub_team_id = 'tech-team' RETURNING hub_team_id;`).ok).toBe(true);
    const q = psql(`SELECT pco_team_name FROM public.missio_pco_team_map WHERE pco_team_id = '9001' ORDER BY sort LIMIT 1;`);
    expect(q).toEqual({ ok: true, out: "Audio/Visual" });
    const old = psql(`SELECT pco_team_name FROM public.missio_pco_team_map WHERE org_id = '${MISSIO}' AND pco_team_id = '9001';`);
    expect(old).toMatchObject({ ok: false, code: "42703" });
  });

  it("pgJsonbTextBytes equals octet_length(team_answers::text), multibyte and escapes included", () => {
    const samples = [
      {},
      { a: 1, bb: "é€😀\n", c: true, d: null, e: [1, "x"], f: { g: "\"\\/\t" } },
      payloadWithPgBytes(16384),
      { av_quality: "Great", equipment: "Mic 3 crackled — swap before next week 🎤" },
    ];
    for (const sample of samples) {
      const r = psql(`SELECT octet_length((${lit(JSON.stringify(sample))}::jsonb)::text);`);
      expect(r).toEqual({ ok: true, out: String(pgJsonbTextBytes(sample)) });
    }
  });

  it("team_answers at exactly 16384 jsonb bytes is stored; 16385 is refused by the named CHECK, matching the app rule", () => {
    const at = payloadWithPgBytes(16384);
    const over = payloadWithPgBytes(16385);
    expect(pgJsonbTextBytes(at)).toBe(16384);
    expect(pgJsonbTextBytes(over)).toBe(16385);
    expect(/[^\x00-\x7f]/.test(at.k)).toBe(true);
    expect(teamAnswersWithinCap(at)).toBe(true);
    expect(teamAnswersWithinCap(over)).toBe(false);
    expect(insertFeedback(at).ok).toBe(true);
    const refused = insertFeedback(over);
    expect(refused).toMatchObject({ ok: false, code: "23514" });
    if (!refused.ok) expect(refused.message).toContain('constraint "missio_sunday_feedback_team_answers_size"');
  });

  it("a payload at exactly 16384 by JSON.stringify alone would break the DB CHECK, which is why the app checks both", () => {
    const shell = jsonBytes({ k: "", m: "" });
    const big = { k: "€".repeat(2000), m: "x".repeat(16384 - shell - 6000) };
    expect(jsonBytes(big)).toBe(16384);
    expect(pgJsonbTextBytes(big)).toBeGreaterThan(16384);
    expect(teamAnswersWithinCap(big)).toBe(false);
    expect(insertFeedback(big)).toMatchObject({ ok: false, code: "23514" });
  });

  it("celebrate_followup: the DB counts code points like the app (2000 stored, 2001 refused)", () => {
    const name = "Zanele 😀";
    const overhead = codePoints(formatCelebrateFollowup(name, "a") ?? "") - 1;
    const at = formatCelebrateFollowup(name, "😀".repeat(500) + "a".repeat(2000 - overhead - 500)) ?? "";
    const over = at + "b";
    expect(codePoints(at)).toBe(2000);
    expect(insertFeedback({}, at).ok).toBe(true);
    const refused = insertFeedback({}, over);
    expect(refused).toMatchObject({ ok: false, code: "23514" });
    if (!refused.ok) expect(refused.message).toContain('constraint "missio_sunday_feedback_celebrate_followup_len"');
  });

  it("the store's conditional updates keep every invite CHECK happy", () => {
    const h = (c: string) => c.repeat(64);
    const r = psql(`
      INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, position, channel, status)
        VALUES ('${MISSIO}', '2026-11-29', '778', '1', '42', 'Lead', 'whatsapp', 'pending')
        ON CONFLICT (org_id, pco_plan_id, pco_team_id, pco_person_id) DO NOTHING;
      INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, position, channel, status)
        VALUES ('${MISSIO}', '2026-11-29', '778', '1', '42', 'Lead', 'whatsapp', 'pending')
        ON CONFLICT (org_id, pco_plan_id, pco_team_id, pco_person_id) DO NOTHING;
      -- claimSend, revertSend, claimSend again
      UPDATE public.missio_sunday_feedback_invites SET status='sent', sent_at=now(), token_hash='${h("1")}', expires_at=now()+interval '5 days' WHERE pco_person_id='42' AND status='pending';
      UPDATE public.missio_sunday_feedback_invites SET status='pending', sent_at=NULL, token_hash=NULL, expires_at=NULL WHERE pco_person_id='42' AND status='sent' AND token_hash='${h("1")}';
      UPDATE public.missio_sunday_feedback_invites SET status='sent', sent_at=now(), token_hash='${h("2")}', expires_at=now()+interval '5 days' WHERE pco_person_id='42' AND status='pending';
      -- claimRemind, revertRemind, claimRemind
      UPDATE public.missio_sunday_feedback_invites SET status='reminded', reminded_at=now()+interval '1 second', token_hash='${h("3")}' WHERE pco_person_id='42' AND status='sent' AND token_hash='${h("2")}';
      UPDATE public.missio_sunday_feedback_invites SET status='sent', reminded_at=NULL, token_hash='${h("2")}' WHERE pco_person_id='42' AND status='reminded' AND token_hash='${h("3")}';
      UPDATE public.missio_sunday_feedback_invites SET status='reminded', reminded_at=now()+interval '1 second', token_hash='${h("4")}' WHERE pco_person_id='42' AND status='sent' AND token_hash='${h("2")}';
      -- claimSubmit with the stale Monday hash matches nothing
      UPDATE public.missio_sunday_feedback_invites SET status='submitted', submitted_at=now()+interval '2 seconds' WHERE pco_person_id='42' AND status IN ('sent','reminded') AND token_hash='${h("2")}' AND expires_at > now();
      SELECT status FROM public.missio_sunday_feedback_invites WHERE pco_person_id='42';
      -- claimSubmit, revertSubmit, claimSubmit
      UPDATE public.missio_sunday_feedback_invites SET status='submitted', submitted_at=now()+interval '2 seconds' WHERE pco_person_id='42' AND status IN ('sent','reminded') AND token_hash='${h("4")}' AND expires_at > now();
      UPDATE public.missio_sunday_feedback_invites SET status='reminded', submitted_at=NULL WHERE pco_person_id='42' AND status='submitted';
      UPDATE public.missio_sunday_feedback_invites SET status='submitted', submitted_at=now()+interval '2 seconds' WHERE pco_person_id='42' AND status IN ('sent','reminded') AND token_hash='${h("4")}' AND expires_at > now();
      SELECT status || ' ' || (sent_at IS NOT NULL) || ' ' || (reminded_at IS NOT NULL) FROM public.missio_sunday_feedback_invites WHERE pco_person_id='42';
      SELECT count(*) FROM public.missio_sunday_feedback_invites WHERE pco_person_id='42';
      -- cancel and expireStale on other invites
      INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, channel, status, token_hash, expires_at, sent_at)
        VALUES ('${MISSIO}', '2026-11-29', '778', '1', '43', 'whatsapp', 'sent', '${h("5")}', now()+interval '1 day', now()),
               ('${MISSIO}', '2026-11-29', '778', '1', '44', 'whatsapp', 'sent', '${h("6")}', now()+interval '1 second', now()-interval '1 hour');
      UPDATE public.missio_sunday_feedback_invites SET status='cancelled', token_hash=NULL WHERE pco_person_id='43' AND status IN ('pending','sent','reminded');
      UPDATE public.missio_sunday_feedback_invites SET expires_at = sent_at + interval '1 minute' WHERE pco_person_id='44';
      UPDATE public.missio_sunday_feedback_invites SET status='expired' WHERE org_id='${MISSIO}' AND status IN ('sent','reminded') AND expires_at <= now();
      SELECT string_agg(pco_person_id || ':' || status, ',' ORDER BY pco_person_id) FROM public.missio_sunday_feedback_invites WHERE pco_plan_id='778';
    `);
    expect(r.ok, r.ok ? "" : r.message).toBe(true);
    if (r.ok) expect(r.out.split("\n")).toEqual(["reminded", "submitted true true", "1", "42:submitted,43:cancelled,44:expired"]);
  });
});
