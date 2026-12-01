import { describe, expect, it } from "vitest";
import { TEAM_NAME_DB_WS, TEAM_NAME_MAX, cleanTeamName, fallbackTeamName, inviteTeamName, storedTeamName, teamNameMeetsDbCheck } from "./team-name";
import { normA, teamNameFuzzCases } from "./testing/team-name-fuzz";

const cp = (s: string) => [...s].length;
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const NASTY: unknown[] = [
  null, undefined, 42, "", " ", "   ", "\t\n\r", "\u00a0", "\u200b", "\u200b\u200c\u200d\u2060\ufeff",
  "\u00a0\u200b \u3000\u2028\u2029\u202f\u205f", "\u0000", "\u0000Host\u0000", "\ud800", "\udc00 Host \ud800", "  Host  ",
  "\u00a0Service Leaders\u200b", "\u200b\u00a0\u200bWorship Team\ufeff\u00a0", "\tKids\n\nMinistry\r\n", "Audio/Visual",
  "😀".repeat(200), "x".repeat(119) + " " + "y".repeat(10), "x".repeat(119) + "\u00a0\u200b" + "y".repeat(10),
  "a".repeat(119) + "👨\u200d👩\u200d👧", "x".repeat(118) + " \u200d", "Ushers\u200c", "\u2060Host", "Team\u200d ",
  " ".repeat(500) + "Host" + " ".repeat(500), "a" + "\u200b".repeat(300),
];

describe("inviteTeamName (472 team_name, Review's normaliser)", () => {
  it.each(NASTY.map((x) => [JSON.stringify(x) ?? String(x), x]))("%s: passes 472's CHECK and is stable", (_label, input) => {
    const name = inviteTeamName(input, "777");
    expect(teamNameMeetsDbCheck(name)).toBe(true);
    expect(name).toBe(name.trim());
    expect(cp(name)).toBeGreaterThan(0);
    expect(cp(name)).toBeLessThanOrEqual(TEAM_NAME_MAX);
    expect(name).not.toContain("\u0000");
    expect(name).not.toMatch(LONE);
    expect(inviteTeamName(name, "777")).toBe(name);
  });

  it("trims, collapses inner whitespace, keeps the visible name", () => {
    expect(inviteTeamName("  Host  ", "9")).toBe("Host");
    expect(inviteTeamName("\u00a0Service Leaders\u200b", "9")).toBe("Service Leaders");
    expect(inviteTeamName("\tKids\n\nMinistry\r\n", "9")).toBe("Kids Ministry");
    expect(inviteTeamName("\u0000Host\u0000", "9")).toBe("Host");
    expect(inviteTeamName("Ushers\u200c", "9")).toBe("Ushers");
    expect(inviteTeamName("\u2060Host", "9")).toBe("Host");
    expect(inviteTeamName("\ud800Lead", "9")).toBe("\ufffdLead");
    expect(inviteTeamName("Cafe\u0301", "9")).toBe("Café"); // NFC
  });

  it("cuts at 120 code points and re-trims, including a cut right after a ZWJ", () => {
    expect(inviteTeamName("😀".repeat(200), "9")).toBe("😀".repeat(120));
    expect(inviteTeamName("x".repeat(119) + " " + "y".repeat(10), "9")).toBe("x".repeat(119));
    expect(inviteTeamName("x".repeat(121), "9")).toBe("x".repeat(120));
    expect(inviteTeamName("a".repeat(119) + "👨\u200d👩\u200d👧", "9")).toBe("a".repeat(119) + "👨");
    expect(inviteTeamName("a".repeat(118) + "👨\u200d👩", "9")).toBe("a".repeat(118) + "👨");
  });

  it("order: live PCO name, else the team map's name, else 'PCO team <id>'", () => {
    expect(inviteTeamName("audio / visual", "200", "Audio/Visual")).toBe("audio / visual");
    expect(inviteTeamName("  ", "200", "Host")).toBe("Host");
    expect(inviteTeamName(null, "200", "\u200b")).toBe("PCO team 200");
    expect(inviteTeamName(undefined, "200")).toBe(fallbackTeamName("200"));
  });

  it("each of 472's WS characters is trimmed from both ends", () => {
    expect([...TEAM_NAME_DB_WS].map((c) => c.codePointAt(0)!.toString(16))).toEqual(["20", "9", "a", "d", "a0", "200b", "200c", "200d", "2060", "feff"]);
    for (const ws of TEAM_NAME_DB_WS) {
      expect(inviteTeamName(`${ws}Host${ws}`, "1")).toBe("Host");
      expect(inviteTeamName(ws.repeat(3), "1")).toBe("PCO team 1");
    }
  });

  it("teamNameMeetsDbCheck mirrors 472's CHECK", () => {
    for (const ok of ["Host", "x", "😀".repeat(120), "A\u200bB", "Kids Ministry", "\u00adHost", "PCO team 1"]) expect(teamNameMeetsDbCheck(ok)).toBe(true);
    for (const bad of [null, "", " ", " Host", "Host ", "\u00a0Host", "Host\u200b", "Host\u200c", "Host\u200d", "\u2060Host", "\ufeff", "\tHost", "Host\r", "x".repeat(121), "😀".repeat(121)]) {
      expect(teamNameMeetsDbCheck(bad as string | null)).toBe(false);
    }
  });

  it("Review's fuzz (20,010 inputs): 0 outputs fail the CHECK; the earlier normaliser fails some", () => {
    const cases = teamNameFuzzCases();
    expect(cases).toHaveLength(20010);
    const bad = cases.filter((c, i) => !teamNameMeetsDbCheck(inviteTeamName(c, String(1000 + i))));
    expect(bad).toEqual([]);
    const badA = cases.filter((c) => {
      const a = normA(c);
      return a !== null && !teamNameMeetsDbCheck(a);
    });
    expect(badA.length).toBeGreaterThan(0);
  });

  it("storedTeamName hides the 'PCO team <id>' fallback; cleanTeamName returns null for nothing", () => {
    expect(storedTeamName("PCO team 200")).toBeNull();
    expect(storedTeamName(" Host ")).toBe("Host");
    expect(storedTeamName("Team")).toBe("Team");
    expect(cleanTeamName("\u200b")).toBeNull();
    expect(cleanTeamName(5)).toBeNull();
  });
});
