import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/testing/fake-supabase";

type WrapResult =
  | { ok: true; updated: number; completedAt: string }
  | { ok: false; status: number; error: string };

const wrapUpSchool = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]): Promise<WrapResult> => ({
    ok: true,
    updated: 2,
    completedAt: "2026-11-20T00:00:00.000+02:00",
  }))
);
const userCanManageProgram = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => true)
);
const previewWriteRefusal = vi.hoisted(() => vi.fn(() => null as { status: 403; body: { error: string; message: string } } | null));

type ProgramRow = { id: string; wrapped_up_at: string | null };
type CourseRow = { end_date: string | null; status: string };
type EnrolRow = { id: string };

const db = vi.hoisted(() => ({
  user: null as ReturnType<typeof createFakeSupabase>["client"] | null,
  program: { id: "prog", wrapped_up_at: null } as ProgramRow | null,
  courses: [{ end_date: "2026-11-20", status: "active" }] as CourseRow[],
  arrived: [{ id: "a" }, { id: "b" }] as EnrolRow[],
  audit: [] as unknown[],
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db.user }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(table: string) {
      const q: Record<string, unknown> = {
        select() { return q; },
        eq() { return q; },
        is() { return q; },
        maybeSingle() {
          if (table === "programs") {
            return Promise.resolve({
              data: db.program,
              error: db.program ? null : { message: "not found" },
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
        insert(row: unknown) {
          db.audit.push(row);
          return Promise.resolve({ error: null });
        },
        then(resolve: (v: unknown) => unknown) {
          const data = table === "billing_courses" ? db.courses : table === "enrollments" ? db.arrived : [];
          return Promise.resolve({ data, error: null }).then(resolve);
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/auth/check-schools-access", () => ({ userCanManageProgram }));
vi.mock("@/services/schools", () => ({ wrapUpSchool }));
vi.mock("@/lib/preview-writes", () => ({ previewWriteRefusal }));

import { POST } from "./route";

function req(body: unknown, now = "2026-11-30T10:00:00.000+02:00") {
  vi.setSystemTime(new Date(now));
  return new Request("http://localhost/api/schools/enrollments/wrap-up", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

const allGraduated = {
  programId: "prog",
  outcomes: [
    { id: "a", status: "graduated" },
    { id: "b", status: "graduated" },
  ],
};

describe("POST /api/schools/enrollments/wrap-up", () => {
  beforeEach(() => {
    db.user = createFakeSupabase({ user: { id: "lead" } }).client;
    db.program = { id: "prog", wrapped_up_at: null };
    db.courses = [{ end_date: "2026-11-20", status: "active" }];
    db.arrived = [{ id: "a" }, { id: "b" }];
    db.audit = [];
    wrapUpSchool.mockClear();
    wrapUpSchool.mockResolvedValue({
      ok: true,
      updated: 2,
      completedAt: "2026-11-20T00:00:00.000+02:00",
    });
    userCanManageProgram.mockReset();
    userCanManageProgram.mockResolvedValue(true);
    previewWriteRefusal.mockReturnValue(null);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T10:00:00.000+02:00"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 401 when nobody is signed in", async () => {
    db.user = createFakeSupabase({ user: null }).client;
    const res = await POST(req(allGraduated));
    expect(res.status).toBe(401);
    expect(wrapUpSchool).not.toHaveBeenCalled();
  });

  it("returns 403 for arrival-only staff", async () => {
    userCanManageProgram.mockResolvedValue(false);
    const res = await POST(req(allGraduated));
    expect(res.status).toBe(403);
    expect(wrapUpSchool).not.toHaveBeenCalled();
  });

  it("lets a program manager wrap up with every arrived student graduated", async () => {
    const res = await POST(req(allGraduated));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.completedAt).toBe("2026-11-20T00:00:00.000+02:00");
    expect(wrapUpSchool).toHaveBeenCalledTimes(1);
    expect(wrapUpSchool).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        programId: "prog",
        wrappedUpBy: "lead",
        completedAt: "2026-11-20T00:00:00.000+02:00",
        outcomes: allGraduated.outcomes,
      })
    );
  });

  it("accepts mixed outcomes in one request", async () => {
    const outcomes = [
      { id: "a", status: "graduated" },
      { id: "b", status: "decided_to_leave" },
    ];
    const res = await POST(req({ programId: "prog", outcomes }));
    expect(res.status).toBe(200);
    expect(wrapUpSchool).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcomes })
    );
  });

  it("refuses before the school end date", async () => {
    const res = await POST(req(allGraduated, "2026-11-20T10:00:00.000+02:00"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/has not ended/i);
    expect(wrapUpSchool).not.toHaveBeenCalled();
  });

  it("returns 409 on a second wrap-up", async () => {
    db.program = { id: "prog", wrapped_up_at: "2026-11-30T08:00:00Z" };
    const res = await POST(req(allGraduated));
    expect(res.status).toBe(409);
    expect(wrapUpSchool).not.toHaveBeenCalled();
  });

  it("refuses a payload that omits or adds students, or uses a removed row", async () => {
    expect((await POST(req({ programId: "prog", outcomes: [{ id: "a", status: "graduated" }] }))).status).toBe(400);
    expect(
      (await POST(req({
        programId: "prog",
        outcomes: [
          ...allGraduated.outcomes,
          { id: "c", status: "graduated" },
        ],
      }))).status
    ).toBe(400);
    db.arrived = [{ id: "a" }]; // b was removed or never arrived
    expect((await POST(req(allGraduated))).status).toBe(400);
    expect(wrapUpSchool).not.toHaveBeenCalled();
  });

  it("refuses a scoped leader wrapping a different school", async () => {
    userCanManageProgram.mockImplementation(async (...args: unknown[]) => args[2] === "other");
    const res = await POST(req(allGraduated));
    expect(res.status).toBe(403);
    expect(wrapUpSchool).not.toHaveBeenCalled();
  });

  it("does not write when the RPC fails mid-batch — the service returns the error", async () => {
    wrapUpSchool.mockResolvedValue({
      ok: false,
      status: 500,
      error: "boom",
    });
    const res = await POST(req(allGraduated));
    expect(res.status).toBe(500);
    expect(db.audit).toHaveLength(0);
  });
});
