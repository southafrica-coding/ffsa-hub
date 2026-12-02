import { describe, expect, it } from "vitest";
import { FIELD_ERROR } from "./copy";
import type { TeamQuestionField } from "./teams";
import {
  TEAM_ANSWERS_MAX_BYTES,
  cleanString,
  emptyDraft,
  jsonBytes,
  pgJsonbTextBytes,
  sanitizeTeamAnswers,
  teamAnswersWithinCap,
  validateSundayFeedback,
} from "./validate";

function draft(overrides: Partial<ReturnType<typeof emptyDraft>> = {}) {
  return {
    ...emptyDraft(),
    rating: 4,
    wentWell: "The band was tight.",
    improve: "Start on time.",
    ...overrides,
  };
}

describe("validateSundayFeedback", () => {
  it("requires rating, went well, and improve", () => {
    const result = validateSundayFeedback(emptyDraft(), "tech-team");
    expect(result.ok).toBe(false);
    expect(result.fieldErrors.rating).toBe("Choose a score.");
    expect(result.fieldErrors.wentWell).toBe("Please tell us.");
    expect(result.fieldErrors.improve).toBe("Please tell us.");
  });

  it("accepts a complete core payload and packs celebrate into one column", () => {
    const result = validateSundayFeedback(
      draft({
        issues: "  ",
        personName: " Lerato ",
        personNote: " Played beautifully ",
        teamAnswers: { overall: "5", details: " Desk was late. " },
      }),
      "tech-team",
    );
    expect(result.ok).toBe(true);
    expect(result.payload).toMatchObject({
      rating: 4,
      wentWell: "The band was tight.",
      improve: "Start on time.",
      issues: null,
      celebrateFollowup: "Lerato — Played beautifully",
      teamAnswers: { overall: 5, details: "Desk was late." },
    });
  });

  it("drops unknown team_answers keys and blank optional fields", () => {
    expect(
      sanitizeTeamAnswers({ overall: "3", details: "  ", extra: "nope" }, "tech-team"),
    ).toEqual({ overall: 3 });
    expect(sanitizeTeamAnswers({ overall: "9" }, "tech-team")).toEqual({});
    expect(sanitizeTeamAnswers({ overall: 4 }, null)).toEqual({});
  });

  it.each([
    [0, {}],
    [6, {}],
    [2.5, {}],
    [null, {}],
    ["3", { overall: 3 }],
  ] as const)("team rating %j is an integer 1–5 or is dropped", (value, expected) => {
    expect(sanitizeTeamAnswers({ overall: value }, "worship")).toEqual(expected);
  });

  it("drops legacy Tech av_quality / equipment keys on a new submit", () => {
    expect(sanitizeTeamAnswers({ av_quality: 5, equipment: "Mic 3", overall: "4", details: "Clear mix." }, "tech-team")).toEqual({
      overall: 4,
      details: "Clear mix.",
    });
    expect(sanitizeTeamAnswers({ av_quality: 5, equipment: "Mic 3" }, "tech-team")).toEqual({});
  });

  it("a submission with neither team question answered is still valid, with empty team_answers", () => {
    const result = validateSundayFeedback(draft({ teamAnswers: {} }), "worship");
    expect(result.ok).toBe(true);
    expect(result.payload?.teamAnswers).toEqual({});
  });

  it("keeps a 1–5 overall rating as an integer and clips optional details", () => {
    const result = validateSundayFeedback(
      draft({ teamAnswers: { overall: "4", details: "  Band was tight.  ", extra: "nope" } }),
      "worship",
    );
    expect(result.ok).toBe(true);
    expect(result.payload?.teamAnswers).toEqual({ overall: 4, details: "Band was tight." });
  });
});

// Three free-text team questions, so team_answers can reach the 16 KiB cap
// (the shipped teams have one text field each and can't).
const BIG_FIELDS: TeamQuestionField[] = ["a1", "a2", "a3"].map((key) => ({ kind: "text", key, label: key })) as TeamQuestionField[];

/** Flat answers whose Postgres jsonb text is exactly `target` bytes, using 3-byte "€" and ASCII. */
function answersAtPgBytes(target: number): Record<string, string> {
  const base = { a1: "€".repeat(2000), a2: "€".repeat(2000), a3: "" };
  const left = target - pgJsonbTextBytes(base);
  const a3 = "€".repeat(Math.floor(left / 3)) + "x".repeat(left % 3);
  const out = { ...base, a3 };
  expect(pgJsonbTextBytes(out)).toBe(target);
  return out;
}

describe("team_answers 16 KiB cap", () => {
  it("measures bytes like Buffer.byteLength(JSON.stringify(x)) and like Postgres jsonb::text", () => {
    const value = { a: 1, bb: "é€😀\n", c: true };
    expect(jsonBytes(value)).toBe(Buffer.byteLength(JSON.stringify(value), "utf8"));
    expect(jsonBytes(value)).toBe(35);
    // Checked on PG17: octet_length('{"a":1,"bb":"é€😀\\n","c":true}'::jsonb::text) = 40.
    expect(pgJsonbTextBytes(value)).toBe(40);
    expect(pgJsonbTextBytes({})).toBe(2);
  });

  it("accepts exactly 16384 bytes and refuses 16385 (multibyte), as the database measures it", () => {
    const at = answersAtPgBytes(TEAM_ANSWERS_MAX_BYTES);
    expect(teamAnswersWithinCap(at)).toBe(true);
    expect(jsonBytes(at)).toBe(TEAM_ANSWERS_MAX_BYTES - 5); // JSON.stringify has no spaces: 2 * 3 keys - 1
    const over = answersAtPgBytes(TEAM_ANSWERS_MAX_BYTES + 1);
    expect(teamAnswersWithinCap(over)).toBe(false);

    const base = { ...emptyDraft(), rating: 3, wentWell: "ok", improve: "ok" };
    const accepted = validateSundayFeedback({ ...base, teamAnswers: at }, "tech-team", { fields: BIG_FIELDS });
    expect(accepted.ok).toBe(true);
    const refused = validateSundayFeedback({ ...base, teamAnswers: over }, "tech-team", { fields: BIG_FIELDS });
    expect(refused.ok).toBe(false);
    expect(refused.fieldErrors.teamAnswers).toBe(FIELD_ERROR.teamAnswersTooLarge);
  });

  it("by JSON.stringify alone: 16384 bytes passes that rule but the jsonb text is bigger, so it is refused", () => {
    // One key, 4-byte emoji plus ASCII, stringify exactly 16384 bytes.
    const prefix = JSON.stringify({ k: "" }).length;
    const left = TEAM_ANSWERS_MAX_BYTES - prefix;
    const value = { k: "😀".repeat(Math.floor(left / 4)) + "x".repeat(left % 4) };
    expect(Buffer.byteLength(JSON.stringify(value), "utf8")).toBe(16384);
    expect(pgJsonbTextBytes(value)).toBe(16385);
    expect(teamAnswersWithinCap(value)).toBe(false);
    const smaller = { k: [...value.k].slice(0, -1).join("") };
    expect(pgJsonbTextBytes(smaller)).toBeLessThanOrEqual(16384);
    expect(teamAnswersWithinCap(smaller)).toBe(true);
  });
});

describe("celebrate field and NUL characters", () => {
  const base = { ...emptyDraft(), rating: 3, wentWell: "ok", improve: "ok" };

  it("checks name + note in the stored form (\"name — note\"): 2000 code points ok, 2001 refused", () => {
    const name = "N".repeat(200);
    const note = "é".repeat(2000 - 200 - 3);
    const ok = validateSundayFeedback({ ...base, personName: name, personNote: note }, null);
    expect(ok.ok).toBe(true);
    expect([...(ok.payload?.celebrateFollowup ?? "")].length).toBe(2000);
    const over = validateSundayFeedback({ ...base, personName: name, personNote: note + "é" }, null);
    expect(over.ok).toBe(false);
    expect(over.fieldErrors.personNote).toBe(FIELD_ERROR.celebrate);
  });

  it("a name alone or a note alone up to its own limit still fits", () => {
    expect(validateSundayFeedback({ ...base, personNote: "n".repeat(2000) }, null).ok).toBe(true);
    expect(validateSundayFeedback({ ...base, personName: "n".repeat(200) }, null).ok).toBe(true);
  });

  it("removes NUL from every string and repairs lone surrogates", () => {
    expect(cleanString("a\u0000b\u0000")).toBe("ab");
    expect(cleanString("x\uD800y")).toBe("x\uFFFDy");
    expect(cleanString("😀")).toBe("😀");
    const result = validateSundayFeedback(
      {
        ...base,
        wentWell: "\u0000good\u0000",
        improve: "be\u0000tter",
        issues: "\u0000",
        personName: "Ann\u0000",
        personNote: "\u0000",
        teamAnswers: { details: "desk\u0000", overall: "4" },
      },
      "tech-team",
    );
    expect(result.ok).toBe(true);
    expect(result.payload).toMatchObject({
      wentWell: "good",
      improve: "better",
      issues: null,
      celebrateFollowup: "Ann",
      teamAnswers: { details: "desk", overall: 4 },
    });
    expect(JSON.stringify(result.payload)).not.toContain("\\u0000");
  });

  it("a field that is only NULs counts as empty", () => {
    const result = validateSundayFeedback({ ...base, wentWell: "\u0000\u0000" }, null);
    expect(result.fieldErrors.wentWell).toBe(FIELD_ERROR.wentWell);
  });
});

describe("text limits count characters like Postgres length() (code points)", () => {
  const E = "😀"; // 1 code point, 2 UTF-16 units, 4 UTF-8 bytes
  const at = (n: number) => E.repeat(n);

  it.each([
    ["wentWell", 2000],
    ["improve", 2000],
    ["issues", 2000],
    ["personNote", 2000],
    ["personName", 200],
  ] as const)("%s: %i emoji pass, one more is refused", (field, max) => {
    const ok = validateSundayFeedback(draft({ [field]: at(max) }), "tech-team");
    expect(ok.ok, JSON.stringify(ok.fieldErrors)).toBe(true);
    expect(at(max).length).toBe(max * 2); // would have failed a UTF-16 .length rule
    const over = validateSundayFeedback(draft({ [field]: at(max + 1) }), "tech-team");
    expect(over.ok).toBe(false);
    expect(Object.keys(over.fieldErrors)).toContain(field);
  });

  it("stored values are whole: an emoji is never split", () => {
    const ok = validateSundayFeedback(draft({ wentWell: "a" + at(1999), improve: at(2000), issues: at(2000) }), "tech-team");
    expect(ok.ok).toBe(true);
    for (const value of [ok.payload!.wentWell, ok.payload!.improve, ok.payload!.issues!]) {
      expect([...value].length).toBe(2000);
      expect(value).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }
  });

  it("team text answers: 2000 emoji pass, 2001 refused", () => {
    const ok = validateSundayFeedback(draft({ teamAnswers: { details: at(2000) } }), "tech-team");
    expect(ok.ok, JSON.stringify(ok.fieldErrors)).toBe(true);
    expect(ok.payload!.teamAnswers.details).toBe(at(2000));
    const over = validateSundayFeedback(draft({ teamAnswers: { details: at(2001) } }), "tech-team");
    expect(over.ok).toBe(false);
    expect(over.fieldErrors["team.details"]).toBeDefined();
  });

  it("mixed: 1999 ASCII + 1 emoji is 2000 characters (passes); + 2 emoji is 2001 (refused)", () => {
    expect(validateSundayFeedback(draft({ improve: "x".repeat(1999) + E }), "tech-team").ok).toBe(true);
    expect(validateSundayFeedback(draft({ improve: "x".repeat(1999) + E + E }), "tech-team").ok).toBe(false);
  });
});
