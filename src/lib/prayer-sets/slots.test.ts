import { describe, expect, it } from "vitest";
import { DEFAULT_SLOT_TEMPLATE } from "./constants";
import { isAllowedOnWeekday, normaliseTemplate, slotsForWeekday } from "./slots";

const ids = new Set(["worship_leader", "vocals", "acoustic", "keys", "bass_guitar", "cajon", "md", "violin"]);

describe("prayer-set grid cells", () => {
  it("Tue/Wed/Fri get WL + 2 vocals + the full band", () => {
    const cells = slotsForWeekday("tue", DEFAULT_SLOT_TEMPLATE);
    expect(cells).toHaveLength(9);
    expect(cells.filter((c) => c.position_id === "vocals").map((c) => c.slot_index)).toEqual([1, 2]);
    expect(cells.filter((c) => c.section === "band").map((c) => c.position_id)).toEqual([
      "acoustic",
      "keys",
      "bass_guitar",
      "cajon",
      "md",
      "violin",
    ]);
  });

  it("Thursdays (Worship in the Word) are worship leader, vocals and keys only", () => {
    const cells = slotsForWeekday("thu", DEFAULT_SLOT_TEMPLATE);
    expect([...new Set(cells.map((c) => c.position_id))].sort()).toEqual(["keys", "vocals", "worship_leader"]);
    expect(isAllowedOnWeekday("thu", "md")).toBe(false);
    expect(isAllowedOnWeekday("wed", "md")).toBe(true);
  });

  it("a custom template still cannot put a band position on Thursday", () => {
    const tpl = normaliseTemplate([{ section: "band", position_id: "cajon", count: 1 }, { section: "band", position_id: "keys" }], ids);
    expect(tpl.ok).toBe(true);
    if (!tpl.ok) return;
    expect(slotsForWeekday("thu", tpl.template).map((c) => c.position_id)).toEqual(["keys"]);
  });

  it("rejects unknown positions and bad sections", () => {
    expect(normaliseTemplate([{ section: "band", position_id: "drums" }], ids).ok).toBe(false);
    expect(normaliseTemplate([{ section: "stage", position_id: "keys" }], ids).ok).toBe(false);
    expect(normaliseTemplate([{ section: "band", position_id: "keys", count: 0 }], ids).ok).toBe(false);
  });
});
