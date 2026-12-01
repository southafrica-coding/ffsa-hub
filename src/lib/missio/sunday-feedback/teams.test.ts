import { describe, expect, it } from "vitest";
import { ALLOWED_TEAM_ANSWER_KEYS, resolveTeamKind, SUNDAY_FEEDBACK_TEAM_KINDS, teamCopy } from "./teams";

describe("resolveTeamKind", () => {
  it("maps all nine teams from hub slugs or PCO names", () => {
    expect(resolveTeamKind({ hubTeamId: "tech-team" })).toBe("tech-team");
    expect(resolveTeamKind({ pcoTeamName: "Audio/Visual" })).toBe("tech-team");
    expect(resolveTeamKind({ hubTeamId: "setup-and-set-down" })).toBe("setup-and-set-down");
    expect(resolveTeamKind({ pcoTeamName: "Setup/Teardown Team (Team 1)" })).toBe("setup-and-set-down");
    expect(resolveTeamKind({ hubTeamId: "welcoming" })).toBe("welcoming");
    expect(resolveTeamKind({ pcoTeamName: "Ushers" })).toBe("welcoming");
    expect(resolveTeamKind({ hubTeamId: "kids-church" })).toBe("kids-church");
    expect(resolveTeamKind({ pcoTeamName: "Kids Ministry" })).toBe("kids-church");
    expect(resolveTeamKind({ hubTeamId: "intercession" })).toBe("intercession");
    expect(resolveTeamKind({ hubTeamId: "hospitality" })).toBe("hospitality");
    expect(resolveTeamKind({ hubTeamId: null, pcoTeamName: "Worship Team" })).toBe("worship");
    expect(resolveTeamKind({ hubTeamId: null, pcoTeamName: "Service Leaders" })).toBe("service-leaders");
    expect(resolveTeamKind({ hubTeamId: null, pcoTeamName: "Host" })).toBe("host");
  });

  it("returns null for an unmapped team", () => {
    expect(resolveTeamKind({ hubTeamId: null, pcoTeamName: "Parking" })).toBeNull();
    expect(resolveTeamKind({ hubTeamId: null, pcoTeamName: null })).toBeNull();
  });

  it("has official tech keys from the mockup and questions for every kind", () => {
    expect(SUNDAY_FEEDBACK_TEAM_KINDS).toHaveLength(9);
    expect(ALLOWED_TEAM_ANSWER_KEYS["tech-team"]).toEqual(["av_quality", "equipment"]);
    expect(teamCopy("tech-team").heading).toBe("For the tech team");
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) {
      expect(teamCopy(kind).fields.length).toBeGreaterThan(0);
    }
  });
});
