import { describe, expect, it } from "vitest";
import { SUNDAY_FEEDBACK_DEBRIEF_ROLES, SUNDAY_FEEDBACK_REMIND_ROLES, SUNDAY_FEEDBACK_TEAM_FEEDBACK_ROLES, canReadTeamFeedback, canRemindTeam, canSeeSundayFeedbackDebrief } from "./roles";

describe("canSeeSundayFeedbackDebrief", () => {
  it("allows pastors only (org admins included in the refusals)", () => {
    expect(canSeeSundayFeedbackDebrief(["pastor"])).toBe(true);
    expect(canSeeSundayFeedbackDebrief(["admin"])).toBe(false);
    expect(canSeeSundayFeedbackDebrief(["admin", "finance"])).toBe(false);
    expect(canSeeSundayFeedbackDebrief(null)).toBe(false);
    expect(canSeeSundayFeedbackDebrief(["pastor", "team_leader"])).toBe(true);
    expect(canSeeSundayFeedbackDebrief(["team_leader"])).toBe(false);
    expect(canSeeSundayFeedbackDebrief(["coach"])).toBe(false);
    expect(canSeeSundayFeedbackDebrief(["house_church_leader"])).toBe(false);
    expect(canSeeSundayFeedbackDebrief([])).toBe(false);
  });
});

describe("Team feedback and Remind are pastor-only", () => {
  it("the read routes, Remind and the debrief all use exactly [pastor]", () => {
    expect([...SUNDAY_FEEDBACK_TEAM_FEEDBACK_ROLES]).toEqual(["pastor"]);
    expect([...SUNDAY_FEEDBACK_REMIND_ROLES]).toEqual(["pastor"]);
    expect([...SUNDAY_FEEDBACK_DEBRIEF_ROLES]).toEqual(["pastor"]);
  });

  it("canReadTeamFeedback allows pastors only", () => {
    expect(canReadTeamFeedback(["pastor"])).toBe(true);
    expect(canReadTeamFeedback(["pastor", "team_leader"])).toBe(true);
    for (const roles of [["admin"], ["coach"], ["team_leader"], ["house_church_leader"], []]) expect(canReadTeamFeedback(roles)).toBe(false);
    expect(canReadTeamFeedback(null)).toBe(false);
    expect(canReadTeamFeedback(undefined)).toBe(false);
  });

  it("canRemindTeam (the seam for a later own-team rule) allows pastors for any team, nobody else", () => {
    for (const team of ["worship", "host", "welcoming"]) {
      expect(canRemindTeam(["pastor"], team)).toBe(true);
      expect(canRemindTeam(["admin"], team)).toBe(false);
      expect(canRemindTeam(["coach"], team)).toBe(false);
      expect(canRemindTeam(["team_leader"], team)).toBe(false);
      expect(canRemindTeam(["house_church_leader", "finance"], team)).toBe(false);
      expect(canRemindTeam([], team)).toBe(false);
      expect(canRemindTeam(null, team)).toBe(false);
    }
  });
});
