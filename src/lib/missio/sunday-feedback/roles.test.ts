import { describe, expect, it } from "vitest";
import { canSeeSundayFeedbackDebrief } from "./roles";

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
