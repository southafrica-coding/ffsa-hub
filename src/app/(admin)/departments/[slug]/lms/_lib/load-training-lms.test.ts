import { describe, expect, it, vi } from "vitest";
import { loadProgramGradebook, loadTrainingLmsOverview } from "./load-training-lms";

function createQueryChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, unknown> = {};
  const methods = ["select", "eq", "in", "order", "single"];
  for (const m of methods) {
    chain[m] = vi.fn(() => chain);
  }
  chain.then = (resolve: (v: unknown) => void) => resolve(result);
  return chain;
}

describe("load-training-lms (M1, M2, S5, S6, S7)", () => {
  it("calls migration 541 RPCs with exact parameter names and excludes archived programs", async () => {
    const rpc = vi.fn(async (fnName: string) => {
      if (fnName === "lms_needs_grading_rows") {
        return {
          data: [
            {
              submission_id: "sub-1",
              program_id: "prog-active",
              program_name: "School of Worship",
              course_id: "c-1",
              course_title: "Foundations",
              assignment_id: "asg-1",
              assignment_title: "Psalm 23 Reflection",
              due_at: "2026-12-20T18:00:00Z",
              max_points: 20,
              enrollment_id: "enr-1",
              student_user_id: "u-1",
              first_name: "Amina",
              last_name: "Nkosi",
              preferred_name: null,
              attempt_no: 2,
              is_resubmission: true,
              submitted_at: "2026-12-21T08:00:00Z",
              is_late: false,
              waiting_seconds: 3600,
            },
          ],
          error: null,
        };
      }
      if (fnName === "lms_gradebook_rows") {
        return {
          data: [
            {
              program_id: "prog-active",
              program_name: "School of Worship",
              course_id: "c-1",
              course_title: "Foundations",
              enrollment_id: "enr-1",
              student_user_id: "u-1",
              first_name: "Amina",
              last_name: "Nkosi",
              preferred_name: null,
              enrollment_status: "active",
              viewer_role: "staff",
              total_assignments: 2,
              submitted_count: 1,
              graded_count: 0,
              late_count: 0,
              missing_count: 1,
              earned_points: 0,
              possible_points: 40,
              percentage: 0,
            },
          ],
          error: null,
        };
      }
      return { data: null, error: { message: "unexpected" } };
    });

    const from = vi.fn((table: string) => {
      if (table === "programs") {
        return createQueryChain({
          data: [
            { id: "prog-active", name: "School of Worship", code: "SOW", status: "active" },
            { id: "prog-archived", name: "Old School 2023", code: "OLD", status: "archived" },
          ],
          error: null,
        });
      }
      if (table === "lms_courses") {
        return createQueryChain({
          data: [{ id: "c-1", program_id: "prog-active", title: "Foundations", published: true }],
          error: null,
        });
      }
      if (table === "lms_assignments") {
        return createQueryChain({
          data: [{ id: "asg-1", course_id: "c-1", title: "Psalm 23 Reflection", max_points: 20, due_at: "2026-12-20T18:00:00Z", published: true }],
          error: null,
        });
      }
      return createQueryChain({ data: [], error: null });
    });

    const overview = await loadTrainingLmsOverview({ from, rpc });

    // Exact 541 RPC names & parameter keys
    expect(rpc).toHaveBeenCalledWith("lms_needs_grading_rows", { p_program_id: null, p_course_id: null });
    expect(rpc).toHaveBeenCalledWith("lms_gradebook_rows", { p_program_id: null, p_course_id: null });

    // S6: archived program filtered out
    expect(overview.schools).toHaveLength(1);
    expect(overview.schools[0].programId).toBe("prog-active");
    expect(overview.schools[0].studentCount).toBe(1);
    expect(overview.schools[0].needsGradingCount).toBe(1);
    expect(overview.schools[0].missingCount).toBe(1);

    // Non-empty parsed queue
    expect(overview.queue).toHaveLength(1);
    expect(overview.queue[0].studentName).toBe("Amina Nkosi");
    expect(overview.queue[0].queueStatus).toBe("resubmitted");
    expect(overview.loadError).toBeNull();
  });

  it("falls back to lms_grading_roster with exact { target_program_id } when 541 RPCs are unavailable", async () => {
    const rpc = vi.fn(async (fnName: string) => {
      if (fnName === "lms_needs_grading_rows" || fnName === "lms_gradebook_rows") {
        return { data: null, error: { code: "PGRST202", message: "function not found" } };
      }
      if (fnName === "lms_grading_roster") {
        return {
          data: [
            { enrollment_id: "enr-1", first_name: "Caleb", last_name: "van Wyk", preferred_name: null },
          ],
          error: null,
        };
      }
      return { data: null, error: { message: "unexpected" } };
    });

    const from = vi.fn((table: string) => {
      if (table === "programs") {
        return createQueryChain({
          data: [{ id: "prog-1", name: "School of Worship", code: "SOW", status: "active" }],
          error: null,
        });
      }
      if (table === "lms_courses") {
        return createQueryChain({
          data: [{ id: "c-1", program_id: "prog-1", title: "Foundations", published: true }],
          error: null,
        });
      }
      if (table === "lms_assignments") {
        return createQueryChain({
          data: [
            { id: "asg-future", course_id: "c-1", title: "Future Work", max_points: 20, due_at: "2026-12-30T18:00:00Z", published: true },
            { id: "asg-past", course_id: "c-1", title: "Past Work", max_points: 20, due_at: "2026-12-18T18:00:00Z", published: true },
          ],
          error: null,
        });
      }
      if (table === "lms_submissions") {
        return createQueryChain({
          data: [
            {
              id: "sub-draft",
              assignment_id: "asg-past",
              enrollment_id: "enr-1",
              attempt_no: 1,
              status: "submitted",
              submitted_at: "2026-12-17T10:00:00Z",
              is_late: false,
              lms_grades: [{ id: "g-1", points: 18, released_at: null }],
            },
          ],
          error: null,
        });
      }
      return createQueryChain({ data: [], error: null });
    });

    const overview = await loadTrainingLmsOverview({ from, rpc }, new Date("2026-12-23T12:00:00Z"));

    // M1: exact parameter key target_program_id (NEVER p_program_id)
    expect(rpc).toHaveBeenCalledWith("lms_grading_roster", { target_program_id: "prog-1" });
    expect(overview.schools[0].studentCount).toBe(1);
    // S5: future assignment not counted as missing
    expect(overview.schools[0].missingCount).toBe(0);
    // S7: held draft tracked separately from needsGradingCount
    expect(overview.schools[0].needsGradingCount).toBe(0);
    expect(overview.schools[0].heldDraftCount).toBe(1);
    expect(overview.totals.needsGrading).toBe(0);
    expect(overview.totals.heldDrafts).toBe(1);
  });

  it("loadProgramGradebook calls lms_gradebook_rows with exact { p_program_id, p_course_id } and falls back to { target_program_id }", async () => {
    const rpc = vi.fn(async (fnName: string) => {
      if (fnName === "lms_gradebook_rows") {
        return {
          data: [
            {
              program_id: "prog-1",
              program_name: "School of Worship",
              course_id: "c-1",
              course_title: "Foundations",
              enrollment_id: "enr-1",
              student_user_id: "u-1",
              first_name: "Zanele",
              last_name: "Dlamini",
              preferred_name: null,
              enrollment_status: "active",
              viewer_role: "staff",
              total_assignments: 1,
              submitted_count: 0,
              graded_count: 0,
              late_count: 0,
              missing_count: 0,
              earned_points: 0,
              possible_points: 20,
              percentage: 0,
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const from = vi.fn((table: string) => {
      if (table === "programs") {
        return createQueryChain({
          data: { id: "prog-1", name: "School of Worship", code: "SOW", status: "active" },
          error: null,
        });
      }
      if (table === "lms_courses") {
        return createQueryChain({ data: [{ id: "c-1", title: "Foundations" }], error: null });
      }
      if (table === "lms_assignments") {
        return createQueryChain({
          data: [{ id: "asg-1", course_id: "c-1", title: "Essay", max_points: 20, due_at: "2026-12-30T18:00:00Z" }],
          error: null,
        });
      }
      return createQueryChain({ data: [], error: null });
    });

    const gb = await loadProgramGradebook({ from, rpc }, "prog-1", new Date("2026-12-23T12:00:00Z"));
    expect(rpc).toHaveBeenCalledWith("lms_gradebook_rows", { p_program_id: "prog-1", p_course_id: null });
    expect(gb?.rows).toHaveLength(1);
    expect(gb?.rows[0].studentName).toBe("Zanele Dlamini");
    expect(gb?.summary.totalMissing).toBe(0);
  });
});
