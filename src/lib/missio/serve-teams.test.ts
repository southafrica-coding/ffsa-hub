import { describe, expect, it } from "vitest";
import { isKnownServeTeamId, SERVE_TEAMS, SETUP_AND_SET_DOWN_ID, SETUP_AND_SET_DOWN_NOTE, serveTeamLabel } from "@/lib/missio/serve-teams";

describe("SERVE_TEAMS", () => {
  it("is exactly Marlon’s five positions plus Tech team, in this order, labels as written", () => {
    expect(SERVE_TEAMS.map((team) => team.label)).toEqual([
      "Intercession (Prayer)",
      "Kids Church",
      "Welcoming",
      "Hospitality",
      "Setup and set down",
      "Tech team",
    ]);
    expect(SERVE_TEAMS.map((team) => team.id)).toEqual([
      "intercession",
      "kids-church",
      "welcoming",
      "hospitality",
      "setup-and-set-down",
      "tech-team",
    ]);
  });

  it("does not include Sound, Worship, Production, Welcome, Kids, or Other", () => {
    const labels = SERVE_TEAMS.map((team) => team.label);
    const ids = SERVE_TEAMS.map((team) => team.id);
    expect(labels).not.toContain("Sound");
    expect(labels).not.toContain("Worship");
    expect(labels).not.toContain("Production");
    expect(labels).not.toContain("Welcome");
    expect(labels).not.toContain("Kids");
    expect(ids).not.toContain("other");
    expect(isKnownServeTeamId("sound")).toBe(false);
    expect(isKnownServeTeamId("tech-team")).toBe(true);
    expect(serveTeamLabel("welcoming")).toBe("Welcoming");
  });

  it("tells people that Setup serves on Saturdays, 2:00–3:30pm", () => {
    const setup = SERVE_TEAMS.find((team) => team.id === SETUP_AND_SET_DOWN_ID);
    expect(setup?.description).toBe(SETUP_AND_SET_DOWN_NOTE);
    expect(SETUP_AND_SET_DOWN_NOTE).toBe("Setup serves on Saturdays, 2:00–3:30pm");
  });
});
