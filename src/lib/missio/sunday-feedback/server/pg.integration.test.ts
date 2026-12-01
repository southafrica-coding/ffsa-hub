import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { DEFAULT_PCO_SUNDAYS_CONFIG } from "@/lib/missio/serve-join/pco-services";
import { formatCelebrateFollowup } from "../format";
import { codePoints, jsonBytes, pgJsonbTextBytes, teamAnswersWithinCap, validateSundayFeedback, emptyDraft } from "../validate";
import { loadLastSundayRecipients } from "./recipients";
import { inviteTeamName, teamNameMeetsDbCheck } from "./team-name";
import { PLAN_22, PLAN_29, pcoFake } from "./testing/pco-fake";
import { normA, teamNameFuzzCases } from "./testing/team-name-fuzz";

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
    (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, hub_team_id, team_name, position, channel, status, token_hash, expires_at, sent_at)
    VALUES ('${MISSIO}', '2026-11-29', '${PLAN_29}', '${team}', '${person}', NULL, 'Host', 'Lead', 'whatsapp', 'sent', '${seq.toString(16).padStart(64, "0")}', now() + interval '5 days', now() - interval '1 hour')
    RETURNING id;`);
  if (!r.ok) throw new Error(r.message);
  return { id: r.out.split("\n").at(-1)!, team, person };
}

function insertFeedback(teamAnswers: unknown, celebrate: string | null = null, wentWell = "ok") {
  const inv = invite();
  return psql(`INSERT INTO public.missio_sunday_feedback
    (org_id, invite_id, service_date, pco_plan_id, pco_team_id, pco_person_id, hub_team_id, position, rating, went_well, improve, issues, celebrate_followup, team_answers)
    VALUES ('${MISSIO}', '${inv.id}', '2026-11-29', '${PLAN_29}', '${inv.team}', '${inv.person}', NULL, 'Lead', 4, ${lit(wentWell)}, 'ok', NULL,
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
      INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, team_name, position, channel, status)
        VALUES ('${MISSIO}', '2026-11-29', '${PLAN_22}', '1', '42', 'Audio/Visual', 'Lead', 'whatsapp', 'pending')
        ON CONFLICT (org_id, pco_plan_id, pco_team_id, pco_person_id) DO NOTHING;
      INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, team_name, position, channel, status)
        VALUES ('${MISSIO}', '2026-11-29', '${PLAN_22}', '1', '42', 'Audio/Visual', 'Lead', 'whatsapp', 'pending')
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
      INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, team_name, channel, status, token_hash, expires_at, sent_at)
        VALUES ('${MISSIO}', '2026-11-29', '${PLAN_22}', '1', '43', 'Audio/Visual', 'whatsapp', 'sent', '${h("5")}', now()+interval '1 day', now()),
               ('${MISSIO}', '2026-11-29', '${PLAN_22}', '1', '44', 'Audio/Visual', 'whatsapp', 'sent', '${h("6")}', now()+interval '1 second', now()-interval '1 hour');
      UPDATE public.missio_sunday_feedback_invites SET status='cancelled', token_hash=NULL WHERE pco_person_id='43' AND status IN ('pending','sent','reminded');
      UPDATE public.missio_sunday_feedback_invites SET expires_at = sent_at + interval '1 minute' WHERE pco_person_id='44';
      UPDATE public.missio_sunday_feedback_invites SET status='expired' WHERE org_id='${MISSIO}' AND status IN ('sent','reminded') AND expires_at <= now();
      SELECT string_agg(pco_person_id || ':' || status, ',' ORDER BY pco_person_id) FROM public.missio_sunday_feedback_invites WHERE pco_plan_id='${PLAN_22}';
    `);
    expect(r.ok, r.ok ? "" : r.message).toBe(true);
    if (r.ok) expect(r.out.split("\n")).toEqual(["reminded", "submitted true true", "1", "42:submitted,43:cancelled,44:expired"]);
  });

  it("the invites a real run creates (numeric PCO ids from the fake plan) pass 472's CHECKs; a non-numeric plan id doesn't", async () => {
    const found = await loadLastSundayRecipients("2026-11-29", DEFAULT_PCO_SUNDAYS_CONFIG, "Basic x", pcoFake().deps);
    if (found.status !== "ok") throw new Error(found.status);
    expect(found.planId).toBe(PLAN_29);
    // Same row shape as store.ensureInvites (upsert, ignore duplicates).
    const values = found.leads
      .map((l) => `('${MISSIO}', '2026-11-29', ${lit(found.planId)}, ${lit(l.pcoTeamId)}, ${lit(l.pcoPersonId)}, ${l.hubTeamId ? lit(l.hubTeamId) : "NULL"}, ${lit(inviteTeamName(l.teamName, l.pcoTeamId))}, ${lit(l.position ?? "")}, 'whatsapp', 'pending')`)
      .join(",\n");
    const sql = (rows: string) => `INSERT INTO public.missio_sunday_feedback_invites
      (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, hub_team_id, team_name, position, channel, status)
      VALUES ${rows} ON CONFLICT (org_id, pco_plan_id, pco_team_id, pco_person_id) DO NOTHING;
      SELECT count(*) FROM public.missio_sunday_feedback_invites WHERE pco_plan_id = ${lit(found.planId)} AND service_date = '2026-11-29' AND pco_person_id ~ '^100[0-9]$';`;
    expect(psql(sql(values))).toEqual({ ok: true, out: String(found.leads.length) });
    expect(psql(sql(values))).toEqual({ ok: true, out: String(found.leads.length) }); // re-run: no duplicates
    const bad = psql(sql(`('${MISSIO}', '2026-11-29', 'P29', '1', '1001', NULL, 'Audio/Visual', 'Lead', 'whatsapp', 'pending')`));
    expect(bad).toMatchObject({ ok: false, code: "23514" });
    if (!bad.ok) expect(bad.message).toContain("missio_sunday_feedback_invites_pco_plan_id_digits");
  });

  it("went_well: 2000 emoji (what the app now accepts) are stored, 2001 refused by the DB as by the app", () => {
    const ok = "😀".repeat(2000);
    const over = "😀".repeat(2001);
    expect(validateSundayFeedback({ ...emptyDraft(), rating: 4, wentWell: ok, improve: "x" }, "tech-team").ok).toBe(true);
    expect(validateSundayFeedback({ ...emptyDraft(), rating: 4, wentWell: over, improve: "x" }, "tech-team").ok).toBe(false);
    expect(insertFeedback({}, null, ok).ok).toBe(true);
    const refused = insertFeedback({}, null, over);
    expect(refused).toMatchObject({ ok: false, code: "23514" });
    if (!refused.ok) expect(refused.message).toContain('constraint "missio_sunday_feedback_went_well_len"');
  });

  it("team_name: NOT NULL and the d4da6f84 CHECK (no edge WS, 1-120, a non-WS char) hold on real inserts; every inviteTeamName output passes", async () => {
    const found = await loadLastSundayRecipients("2026-11-29", DEFAULT_PCO_SUNDAYS_CONFIG, "Basic x", pcoFake().deps);
    if (found.status !== "ok") throw new Error(found.status);
    expect(psql(`SELECT team_name FROM public.missio_sunday_feedback_invites WHERE pco_plan_id = ${lit(PLAN_29)} AND pco_team_id IN ('8','9') AND pco_person_id ~ '^100[0-9]$' ORDER BY pco_team_id, pco_person_id;`)).toEqual({
      ok: true,
      out: "Service Leaders\nHost\nHost",
    });
    let person = 7000;
    const insert = (teamName: string | null) => {
      person += 1;
      return psql(`INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, team_name, channel, status)
        VALUES ('${MISSIO}', '2026-11-29', ${lit(PLAN_29)}, '77', '${person}', ${teamName === null ? "NULL" : lit(teamName)}, 'whatsapp', 'pending');`);
    };
    const omitted = psql(`INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, channel, status)
      VALUES ('${MISSIO}', '2026-11-29', ${lit(PLAN_29)}, '77', '6999', 'whatsapp', 'pending');`);
    expect(omitted).toMatchObject({ ok: false, code: "23502" });
    expect(insert(null)).toMatchObject({ ok: false, code: "23502" });
    // d4da6f84: no leading/trailing WS (space, tab, LF, CR, NBSP, U+200B-200D, U+2060, U+FEFF), and a non-WS character.
    const WS = [" ", "\t", "\n", "\r", "\u00a0", "\u200b", "\u200c", "\u200d", "\u2060", "\ufeff"];
    const edgeBad = WS.flatMap((ws) => [`${ws}Host`, `Host${ws}`, ws, ws + ws]);
    for (const bad of ["", "   ", "x".repeat(121), "😀".repeat(121), WS.join(""), ...edgeBad]) {
      const r = insert(bad);
      expect(r, bad.slice(0, 10)).toMatchObject({ ok: false, code: "23514" });
      if (!r.ok) expect(r.message).toContain("missio_sunday_feedback_invites_team_name_len");
    }
    for (const good of ["😀".repeat(120), "x", "A\u200bB", "Kids\u00a0Ministry", "\u00adHost"]) {
      expect(insert(good).ok, JSON.stringify(good)).toBe(true);
      expect(teamNameMeetsDbCheck(good)).toBe(true);
    }
    for (const bad of edgeBad) expect(teamNameMeetsDbCheck(bad), JSON.stringify(bad)).toBe(false);
    const nasty = [
      "", "   ", "\u00a0\u200b\ufeff", "\t\n", "\u0000Host\u0000", "  Host  ", "😀".repeat(300), "x".repeat(119) + " y",
      "x".repeat(119) + "\u2060y", "\u200bService Leaders\u00a0", "\ufeff\u200c\u200d\u2060Host\r\n", "\u3000Host\u2028", ...WS.map((ws) => ws + "Host" + ws),
    ];
    for (const raw of nasty) {
      const name = inviteTeamName(raw, "77");
      expect(insert(name).ok, JSON.stringify(raw)).toBe(true);
      // What Postgres stores is already trimmed: btrim and a full-whitespace trim change nothing.
      const back = psql(`SELECT team_name = btrim(team_name) AND team_name ~ '\\S' AND team_name !~ '^\\s|\\s$' FROM public.missio_sunday_feedback_invites WHERE pco_person_id = '${person}';`);
      expect(back).toEqual({ ok: true, out: "t" });
    }
  });

  it("Review's team_name fuzz (20,010 inputs) on real inserts: 0 CHECK rejections, stored unchanged; the earlier normaliser is rejected", () => {
    const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    const cases = teamNameFuzzCases();
    expect(cases).toHaveLength(20010);
    const rows = cases.map((c, i) => ({ k: "b", i, n: inviteTeamName(c, String(1000 + i)) }));
    // normA outputs Postgres can carry at all (no NUL, no lone surrogate), to show the harness bites.
    cases.forEach((c, i) => {
      const a = normA(c);
      if (a !== null && !a.includes("\u0000") && !LONE.test(a)) rows.push({ k: "a", i, n: a });
    });
    const json = JSON.stringify(rows);
    expect(json).not.toContain("$sfb$");
    const r = psql(`BEGIN;
      CREATE TEMP TABLE sfb_fuzz (k text, ok boolean, same boolean) ON COMMIT DROP;
      DO $do$
      DECLARE r record;
      BEGIN
        FOR r IN SELECT * FROM jsonb_to_recordset(${lit(json)}::jsonb) AS x(k text, i int, n text) LOOP
          BEGIN
            INSERT INTO public.missio_sunday_feedback_invites (org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, team_name, channel, status)
              VALUES ('${MISSIO}', '2026-11-29', '424242', CASE r.k WHEN 'b' THEN 3000000 ELSE 4000000 END + r.i, '1', r.n, 'whatsapp', 'pending');
            INSERT INTO sfb_fuzz VALUES (r.k, true, (SELECT team_name = r.n FROM public.missio_sunday_feedback_invites
              WHERE pco_plan_id = '424242' AND pco_team_id = (CASE r.k WHEN 'b' THEN 3000000 ELSE 4000000 END + r.i)::text));
          EXCEPTION WHEN check_violation THEN
            INSERT INTO sfb_fuzz VALUES (r.k, false, NULL);
          END;
        END LOOP;
      END
      $do$;
      SELECT k || ':' || count(*) || ':' || count(*) FILTER (WHERE NOT ok) || ':' || count(*) FILTER (WHERE same) FROM sfb_fuzz GROUP BY k ORDER BY k;
      ROLLBACK;`);
    expect(r.ok, r.ok ? "" : r.message).toBe(true);
    if (!r.ok) return;
    const [a, b] = r.out.split("\n").map((l) => l.split(":"));
    // b: every one of the 20,010 normalised names inserted, none rejected, stored as sent.
    expect(b).toEqual(["b", "20010", "0", "20010"]);
    // a: the earlier normaliser is rejected by the same real CHECK.
    expect(a[0]).toBe("a");
    expect(Number(a[2])).toBeGreaterThan(0);
    console.info(`sfb fuzz: inviteTeamName 20010 inserted, 0 rejected; normA ${a[1]} tried, ${a[2]} rejected`);
  }, 120_000);
});
