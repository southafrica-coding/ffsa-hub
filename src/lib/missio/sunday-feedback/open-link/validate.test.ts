import { describe, expect, it } from "vitest";
import { SUNDAY_FEEDBACK_TEAM_KINDS, TEAM_DETAILS_QUESTION, teamCopy, teamOverallQuestion } from "../teams";
import { OPEN_NAME_MAX, emptyOpenDraft, validateOpenLink } from "./validate";

const draft = (patch: Partial<ReturnType<typeof emptyOpenDraft>> = {}) => ({
  ...emptyOpenDraft(),
  teamKind: "worship",
  name: "Lerato M",
  overall: 4,
  details: "Great set.",
  ...patch,
});

describe("validateOpenLink", () => {
  it("accepts all nine teams and builds team_answers {overall, details}", () => {
    expect(SUNDAY_FEEDBACK_TEAM_KINDS).toHaveLength(9);
    for (const teamKind of SUNDAY_FEEDBACK_TEAM_KINDS) {
      const checked = validateOpenLink(draft({ teamKind }));
      expect(checked.ok, teamKind).toBe(true);
    }
    const ok = validateOpenLink(draft());
    expect(ok.ok && ok.payload).toMatchObject({
      teamKind: "worship",
      name: "Lerato M",
      nameKey: "lerato m",
      overall: 4,
      details: "Great set.",
      teamAnswers: { overall: 4, details: "Great set." },
    });
  });

  it("uses the exact question wording from teams.ts for every team", () => {
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) {
      const name = teamCopy(kind).displayName;
      expect(teamOverallQuestion(name)).toBe(`How did ${name} go this Sunday overall?`);
      expect(teamCopy(kind).fields.map((f) => f.label)).toEqual([teamOverallQuestion(name), TEAM_DETAILS_QUESTION]);
    }
    expect(TEAM_DETAILS_QUESTION).toBe("Anything you want the pastors to know? Wins, issues, people to follow up with. Totally up to you.");
  });

  it("rating and details are each optional, but not both missing", () => {
    expect(validateOpenLink(draft({ overall: null })).ok).toBe(true);
    expect(validateOpenLink(draft({ details: "" })).ok).toBe(true);
    const empty = validateOpenLink(draft({ overall: null, details: "   " }));
    expect(empty).toMatchObject({ ok: false, fieldErrors: { form: expect.any(String) } });
  });

  it("rejects an unknown team (including prototype keys)", () => {
    for (const teamKind of ["", "nope", "__proto__", "constructor", "Worship"]) {
      expect(validateOpenLink(draft({ teamKind })), teamKind).toMatchObject({ ok: false, fieldErrors: { teamKind: expect.any(String) } });
    }
  });

  it("rejects out-of-range or non-integer ratings", () => {
    for (const overall of [0, 6, 2.5, -1, "x", "4.5"]) {
      expect(validateOpenLink(draft({ overall })), String(overall)).toMatchObject({ ok: false, fieldErrors: { overall: expect.any(String) } });
    }
    expect(validateOpenLink(draft({ overall: "3" })).ok).toBe(true);
  });

  it("needs a name; tidies it; caps it at 120 characters", () => {
    expect(validateOpenLink(draft({ name: "   " }))).toMatchObject({ ok: false, fieldErrors: { name: expect.any(String) } });
    expect(validateOpenLink(draft({ name: "\u200B\u200B" })).ok).toBe(false);
    const tidy = validateOpenLink(draft({ name: "  Lerato\u0000   Mokoena \u200B" }));
    expect(tidy.ok && tidy.payload.name).toBe("Lerato Mokoena");
    expect(validateOpenLink(draft({ name: "LERATO" })).ok && true).toBe(true);
    expect(validateOpenLink(draft({ name: "a".repeat(OPEN_NAME_MAX) })).ok).toBe(true);
    expect(validateOpenLink(draft({ name: "a".repeat(OPEN_NAME_MAX + 1) })).ok).toBe(false);
  });

  it("dedupe key ignores case and spacing", () => {
    const a = validateOpenLink(draft({ name: "Lerato  M" }));
    const b = validateOpenLink(draft({ name: "lerato m" }));
    expect(a.ok && b.ok && a.payload.nameKey === b.payload.nameKey).toBe(true);
  });

  it("caps details at 2,000 characters", () => {
    expect(validateOpenLink(draft({ details: "x".repeat(2000) })).ok).toBe(true);
    expect(validateOpenLink(draft({ details: "x".repeat(2001) }))).toMatchObject({ ok: false, fieldErrors: { details: expect.any(String) } });
  });

  it("never lets extra keys through to team_answers", () => {
    const checked = validateOpenLink({ ...draft(), orgId: "x", source: "invite", teamAnswers: { evil: "1" } } as never);
    expect(checked.ok && Object.keys(checked.payload.teamAnswers).sort()).toEqual(["details", "overall"]);
  });
});
