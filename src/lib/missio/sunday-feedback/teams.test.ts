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

  it("gives every team, including Tech, Jack's two optional questions, using the display name", () => {
    expect(SUNDAY_FEEDBACK_TEAM_KINDS).toHaveLength(9);
    expect(teamCopy("tech-team").heading).toBe("For the tech team");
    expect(teamCopy("tech-team").displayName).toBe("Audio/Visual");
    const details = "Anything you want the pastors to know? Wins, issues, people to follow up with. Totally up to you.";
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) {
      const copy = teamCopy(kind);
      expect(ALLOWED_TEAM_ANSWER_KEYS[kind]).toEqual(["overall", "details"]);
      expect(copy.fields).toHaveLength(2);
      expect(copy.fields[0]).toMatchObject({
        kind: "scale",
        key: "overall",
        optional: true,
        label: `How did ${copy.displayName} go this Sunday overall?`,
      });
      expect(copy.fields[1]).toMatchObject({ kind: "text", key: "details", optional: true, label: details });
      expect(copy.fields[0]!.label).not.toMatch(/PCO team /);
      expect(copy.displayName).not.toMatch(/PCO team /);
    }
  });
});
