import { describe, expect, it, vi } from "vitest";

// index.ts also re-exports server code; the direct team-key import (what the UI uses) needs no mock.
vi.mock("server-only", () => ({}));
import { SUNDAY_FEEDBACK_TEAM_KINDS } from "./teams";
import { isFeedbackTeamKey, teamKeyForFeedback } from "./team-key";
import { teamKeyForFeedback as fromIndex } from "./index";

describe("teamKeyForFeedback", () => {
  it("returns an open-link row's team_kind as it is, snake or camel case", () => {
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) {
      expect(teamKeyForFeedback({ team_kind: kind })).toBe(kind);
      expect(teamKeyForFeedback({ teamKind: kind })).toBe(kind);
    }
  });
  it("maps a token (invite) row by its serve-form hub team id, then its PCO team name", () => {
    expect(teamKeyForFeedback({ hub_team_id: "welcoming", team_name: "Anything" })).toBe("welcoming");
    expect(teamKeyForFeedback({ hubTeamId: null, teamName: "Kids Church" })).toBe("kids-church");
  });
  it("is null for an unknown team_kind or a PCO-only team we can't map, and never invents a key", () => {
    expect(teamKeyForFeedback({ team_kind: "parking" })).toBeNull();
    expect(teamKeyForFeedback({ hub_team_id: null, team_name: "PCO team 12" })).toBeNull();
    expect(teamKeyForFeedback({})).toBeNull();
  });
  it("isFeedbackTeamKey accepts exactly the nine keys", () => {
    expect(SUNDAY_FEEDBACK_TEAM_KINDS).toHaveLength(9);
    expect(isFeedbackTeamKey("worship")).toBe(true);
    expect(isFeedbackTeamKey("Worship")).toBe(false);
    expect(isFeedbackTeamKey(null)).toBe(false);
  });
  it("is exported from the package index", () => {
    expect(fromIndex).toBe(teamKeyForFeedback);
  });
});
