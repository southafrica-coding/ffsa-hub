import { describe, expect, it } from "vitest";
import { SERVE_TEAMS } from "@/lib/missio/serve-teams";
import {
  defaultServeFormConfig,
  isServeTeamId,
  knownServeTeamIds,
  parseServeFormConfig,
  suggestTeamId,
  validateServeFormConfig,
  visibleServeTeams,
} from "./serve-form-config";

describe("serve form config", () => {
  it("falls back to serve-teams.ts with every optional question on", () => {
    const config = defaultServeFormConfig();
    expect(config.teams.map((team) => team.id)).toEqual(SERVE_TEAMS.map((team) => team.id));
    expect(config.questions).toEqual({ family: true, houseChurch: true, availability: true, servedBefore: true });
    expect(visibleServeTeams(config).map((team) => team.id)).toEqual(SERVE_TEAMS.map((team) => team.id));
  });

  it("keeps a team id when the label is renamed and omits hidden teams from the public list", () => {
    const parsed = parseServeFormConfig({
      title: "Come serve",
      intro: "We would love your help.",
      questions: { family: false, houseChurch: true, availability: true, servedBefore: false },
      teams: [
        { id: "welcoming", label: "Front door", description: "Meet people", sort: 1, hidden: false },
        { id: "tech-team", label: "Tech team", sort: 0, hidden: true },
        { id: "not valid", label: "Bad", sort: 2, hidden: false },
      ],
    });
    expect(parsed.title).toBe("Come serve");
    expect(parsed.questions.family).toBe(false);
    expect(parsed.questions.servedBefore).toBe(false);
    expect(parsed.teams.map((team) => team.id)).toEqual(["tech-team", "welcoming"]);
    expect(visibleServeTeams(parsed)).toEqual([
      { id: "welcoming", label: "Front door", description: "Meet people" },
    ]);
    expect(knownServeTeamIds(parsed).has("tech-team")).toBe(true);
  });

  it("suggests a new unique slug and never reuses an existing id", () => {
    expect(isServeTeamId("kids-church")).toBe(true);
    expect(isServeTeamId("Kids Church")).toBe(false);
    const first = suggestTeamId("Kids Church", []);
    expect(first).toBe("kids-church");
    expect(suggestTeamId("Kids Church", ["kids-church"])).toBe("kids-church-2");
  });

  it("rejects a save that hides every team or drops the title", () => {
    const hidden = validateServeFormConfig({
      title: "Serve",
      intro: "Hello",
      questions: { family: true, houseChurch: true, availability: true, servedBefore: true },
      teams: [{ id: "welcoming", label: "Welcoming", description: "", hidden: true }],
    });
    expect(hidden.ok).toBe(false);
    const untitled = validateServeFormConfig({
      title: "  ",
      intro: "Hello",
      questions: { family: true, houseChurch: true, availability: true, servedBefore: true },
      teams: [{ id: "welcoming", label: "Welcoming", description: "", hidden: false }],
    });
    expect(untitled.ok).toBe(false);
  });

  it("parses empty or unknown input as the default config", () => {
    expect(parseServeFormConfig(null).teams.map((team) => team.id)).toEqual(SERVE_TEAMS.map((team) => team.id));
    expect(parseServeFormConfig({ teams: [] }).title).toBe(defaultServeFormConfig().title);
  });
});
