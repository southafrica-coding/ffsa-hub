import { describe, expect, it } from "vitest";
import { studentStatus, type SchoolCourse, type StudentTrack } from "./course-arrival";

const today = "2026-11-30";
const track: StudentTrack = { kind: "whole", codes: [] };
const ended: SchoolCourse = {
  id: "c1",
  code: "L-TRACK",
  name: "Leadership Track",
  sequence: 1,
  start_date: "2026-09-04",
  end_date: "2026-11-20",
  graded: false,
};

describe("studentStatus wrap-up outcomes", () => {
  it("treats graduated, left early, and didn’t graduate as terminal", () => {
    expect(
      studentStatus({
        enrollmentStatus: "graduated",
        track,
        courses: ended ? [ended] : [],
        arrivals: new Map(),
        today,
      })
    ).toEqual({ key: "graduated", label: "Graduated", tone: "done" });
    expect(
      studentStatus({
        enrollmentStatus: "decided_to_leave",
        track,
        courses: [ended],
        arrivals: new Map(),
        today,
      })
    ).toEqual({ key: "left", label: "Left early", tone: "gone" });
    expect(
      studentStatus({
        enrollmentStatus: "did_not_graduate",
        track,
        courses: [ended],
        arrivals: new Map(),
        today,
      })
    ).toEqual({ key: "didnt_graduate", label: "Didn’t graduate", tone: "gone" });
  });

  it("shows Finished, not Graduated, when the course has ended but the enrolment is still arrived", () => {
    expect(
      studentStatus({
        enrollmentStatus: "arrived",
        track,
        courses: [ended],
        arrivals: new Map(),
        today,
      })
    ).toEqual({ key: "finished", label: "Finished", tone: "done" });
  });
});
