import { describe, expect, it } from "vitest";
import { feedbackTeam, isTeamKind } from "./team-key";
import { formatSastTime } from "./time";

describe("feedbackTeam (local shim for teamKeyForFeedback)", () => {
  it("uses team_kind for open-link rows", () => {
    expect(feedbackTeam({ team_kind: "kids-church" })).toEqual({ key: "kids-church", kind: "kids-church", label: "Kids Ministry" });
  });

  it("resolves invite rows through hub_team_id, then the PCO team name", () => {
    expect(feedbackTeam({ hub_team_id: "tech-team", team_name: "Audio / Visual", pco_team_id: "1" }).key).toBe("tech-team");
    expect(feedbackTeam({ hub_team_id: null, team_name: "Worship Team", pco_team_id: "2" })).toEqual({
      key: "worship",
      kind: "worship",
      label: "Worship",
    });
  });

  it("so an open-link row and an invite row for the same team share a key", () => {
    expect(feedbackTeam({ team_kind: "welcoming" }).key).toBe(feedbackTeam({ team_name: "Ushers", pco_team_id: "3" }).key);
  });

  it("falls back to the PCO team id, then the name, for unmapped teams", () => {
    expect(feedbackTeam({ team_name: "Car Park", pco_team_id: "77" })).toEqual({ key: "pco:77", kind: null, label: "Car Park" });
    expect(feedbackTeam({ team_name: "Car Park" }).key).toBe("name:car park");
    expect(feedbackTeam({}).label).toBe("Team");
    expect(feedbackTeam({ team_kind: "not-a-team", team_name: "Host" }).key).toBe("host");
  });

  it("isTeamKind only accepts the nine keys", () => {
    expect(isTeamKind("host")).toBe(true);
    expect(isTeamKind("pco:1")).toBe(false);
    expect(isTeamKind(null)).toBe(false);
  });
});

describe("formatSastTime", () => {
  it("formats HH:MM in Africa/Johannesburg", () => {
    expect(formatSastTime("2026-11-30T12:05:00.000Z")).toBe("14:05");
    expect(formatSastTime("2026-11-30T22:30:00Z")).toBe("00:30");
    expect(formatSastTime("nope")).toBeNull();
    expect(formatSastTime(null)).toBeNull();
  });
});
