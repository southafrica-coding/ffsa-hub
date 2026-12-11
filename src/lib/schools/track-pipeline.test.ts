import { describe, it, expect, vi } from "vitest";
import { loadTrackPipeline, summariseTrack, summariseAcceptedTrack, type PipelinePerson } from "./track-pipeline";

vi.mock("@/lib/schools/track-segments", () => ({
  getTrackSegments: async () => [
    { id: "FFX", code: "FFX", name: "FFX", sequence: 0, start_date: null, end_date: null },
    { id: "FFBX", code: "FFBX", name: "FFBX", sequence: 1, start_date: null, end_date: null },
  ],
}));

// A chainable stand-in for the service-role client: every query on a table
// resolves to that table's rows (or error).
function fakeAdmin(tables: Record<string, { data?: unknown[]; error?: { message: string } }>) {
  return {
    from(table: string) {
      const result = { data: tables[table]?.data ?? [], error: tables[table]?.error ?? null };
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "in", "order"]) q[m] = () => q;
      q.then = (resolve: (v: unknown) => unknown) => resolve(result);
      return q;
    },
  };
}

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

describe("loadTrackPipeline: the enrolled users' emails", () => {
  const tables = (users: { data?: unknown[]; error?: { message: string } }) => ({
    application_responses: {
      data: [
        { id: "a1", status: "accepted", user_id: null as string | null, applicant_email: "Ann@X.com", applicant_info: {}, users: null },
      ],
    },
    enrollments: { data: [{ id: "e1", user_id: "u1", status: "arrived", person_email: null }] },
    users,
  });

  it("counts the applicant and their enrolment as one enrolled person when the lookup works", async () => {
    const out = await loadTrackPipeline(fakeAdmin(tables({ data: [{ id: "u1", email: "ann@x.com" }] })), "p1");
    expect(out.countsUnavailable).toBe(false);
    expect(out.people.map((p) => [p.stage, p.enrollmentId])).toEqual([["enrolled", "e1"]]);
  });

  it("reports the counts as unavailable when the lookup fails, instead of counting anyway", async () => {
    const out = await loadTrackPipeline(fakeAdmin(tables({ error: { message: "lookup down" } })), "p1");
    expect(out.countsUnavailable).toBe(true);
    expect(summariseTrack(out.people, out.segments, out.countsUnavailable).unavailable).toBe(true);
  });

  it("does not look anything up, and is available, when no application needs matching", async () => {
    const t = tables({ error: { message: "would fail if called" } });
    t.application_responses.data[0].user_id = "u1";
    const out = await loadTrackPipeline(fakeAdmin(t), "p1");
    expect(out.countsUnavailable).toBe(false);
  });
});

describe("summariseTrack unavailable flag", () => {
  it("is false by default and true when told the counts could not be built", () => {
    expect(summariseTrack([], segs).unavailable).toBe(false);
    expect(summariseTrack([], segs, true).unavailable).toBe(true);
  });
});
