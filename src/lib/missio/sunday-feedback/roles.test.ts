import { describe, expect, it } from "vitest";
import { SUNDAY_FEEDBACK_DEBRIEF_ROLES, SUNDAY_FEEDBACK_REMIND_ROLES, canRemindTeam, canSeeSundayFeedbackDebrief } from "./roles";

describe("canSeeSundayFeedbackDebrief", () => {
  it("allows pastors and org admins only", () => {
    expect(canSeeSundayFeedbackDebrief(["pastor"])).toBe(true);
    expect(canSeeSundayFeedbackDebrief(["admin"])).toBe(true);
    expect(canSeeSundayFeedbackDebrief(["pastor", "team_leader"])).toBe(true);
    expect(canSeeSundayFeedbackDebrief(["team_leader"])).toBe(false);
    expect(canSeeSundayFeedbackDebrief(["coach"])).toBe(false);
    expect(canSeeSundayFeedbackDebrief(["house_church_leader"])).toBe(false);
    expect(canSeeSundayFeedbackDebrief([])).toBe(false);
  });
});

describe("Remind roles match the read route (pastors and admins only, for now)", () => {
  it("uses exactly the debrief/read pair", () => {
    expect([...SUNDAY_FEEDBACK_REMIND_ROLES]).toEqual([...SUNDAY_FEEDBACK_DEBRIEF_ROLES]);
    expect([...SUNDAY_FEEDBACK_REMIND_ROLES]).toEqual(["pastor", "admin"]);
  });

  it("canRemindTeam (the seam for a later own-team rule) allows pastors and admins for any team, nobody else", () => {
    for (const team of ["worship", "host", "welcoming"]) {
      expect(canRemindTeam(["pastor"], team)).toBe(true);
      expect(canRemindTeam(["admin"], team)).toBe(true);
      expect(canRemindTeam(["coach"], team)).toBe(false);
      expect(canRemindTeam(["team_leader"], team)).toBe(false);
      expect(canRemindTeam(["house_church_leader", "finance"], team)).toBe(false);
      expect(canRemindTeam([], team)).toBe(false);
      expect(canRemindTeam(null, team)).toBe(false);
    }
  });
});
