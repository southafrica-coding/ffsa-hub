import { describe, expect, it } from "vitest";
import { confirmCopy, summarizeOutcomes } from "@/lib/schools/wrap-up";
import { wrapUpStudentList } from "./wrap-up-screen";

describe("wrapUpStudentList", () => {
  it("sorts by name and pre-selects Graduated", () => {
    const { rows, outcomes } = wrapUpStudentList([
      { enrollmentId: "2", name: "Pete B." },
      { enrollmentId: "1", name: "Aimee H." },
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Aimee H.", "Pete B."]);
    expect(outcomes).toEqual([
      { id: "1", status: "graduated" },
      { id: "2", status: "graduated" },
    ]);
  });

  it("keeps confirm counts in sync when exceptions are marked", () => {
    const { outcomes } = wrapUpStudentList([
      { enrollmentId: "a", name: "A" },
      { enrollmentId: "b", name: "B" },
      { enrollmentId: "c", name: "C" },
    ]);
    outcomes[1]!.status = "decided_to_leave";
    outcomes[2]!.status = "did_not_graduate";
    const s = summarizeOutcomes(outcomes);
    expect(s).toEqual({ graduated: 1, left: 1, didnt: 1, total: 3 });
    expect(confirmCopy(s, "2026-11-20")).toContain("1 student will be marked Graduated");
  });
});
