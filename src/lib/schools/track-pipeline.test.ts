import { describe, it, expect } from "vitest";
import { summariseTrack, summariseAcceptedTrack, type PipelinePerson } from "./track-pipeline";

const segs = ["FFX", "FFBX", "FFWX"].map((code, i) => ({ id: code, code, name: code, sequence: i, start_date: null, end_date: null }));

const person = (
  kind: PipelinePerson["track"]["kind"],
  codes: string[] = [],
  stage: PipelinePerson["stage"] = "accepted"
): PipelinePerson => ({
  applicationId: Math.random().toString(),
  name: "x",
  email: null,
  status: stage === "applied" ? "submitted" : "accepted",
  stage,
  gotIn: stage === "accepted" || stage === "enrolled",
  enrollmentId: null,
  track: { kind, codes, source: "enrollment" },
  survey: { state: "not_sent", sentAt: null, answeredAt: null, remindedAt: null },
});

describe("track stats", () => {
  const people = [
    person("whole"),
    person("whole"),
    person("segments", ["FFX"]),
    person("segments", ["FFX", "FFWX"]),
    person("segments", ["FFBX"], "applied"),
    person("segments", ["FFX"], "enrolled"),
    person("unknown"),
  ];

  it("counts whole-programme people once, not in every course", () => {
    const s = summariseTrack(people, segs);
    expect(s.whole).toBe(2);
    expect(s.bySegment.map((b) => [b.code, b.expected])).toEqual([
      ["FFX", 3],
      ["FFBX", 1],
      ["FFWX", 1],
    ]);
  });

  it("shows accepted, enrolled and applying as separate stages that add up", () => {
    const s = summariseTrack(people, segs);
    expect([s.accepted, s.enrolled, s.applying, s.left, s.total]).toEqual([5, 1, 1, 0, 7]);
    expect(s.accepted + s.enrolled + s.applying + s.left).toBe(s.total);
    const ffx = s.bySegment.find((b) => b.code === "FFX")!;
    expect([ffx.accepted, ffx.enrolled, ffx.applying]).toEqual([2, 1, 0]);
    expect(ffx.accepted + ffx.enrolled + ffx.applying).toBe(ffx.expected);
  });

  it("counts people who left separately, so they are not accepted or applying", () => {
    const s = summariseTrack([person("whole"), person("whole", [], "left")], segs);
    expect([s.accepted, s.left, s.applying, s.total]).toEqual([1, 1, 0, 2]);
  });

  it("does the same for the leaders' view: accepted and enrolled people are planned for together", () => {
    const s = summariseAcceptedTrack(people, segs);
    expect(s.whole).toBe(2);
    expect(s.bySegment.map((b) => b.expected)).toEqual([3, 0, 1]);
    expect([s.accepted, s.enrolled, s.applying]).toEqual([5, 1, 1]);
  });
});
