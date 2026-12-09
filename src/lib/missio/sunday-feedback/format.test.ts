import { describe, expect, it } from "vitest";
import { formatCelebrateFollowup, parseCelebrateFollowup } from "./format";

describe("celebrate_followup", () => {
  it("formats name and note into one column and splits them back", () => {
    expect(formatCelebrateFollowup("Lerato", "Played beautifully")).toBe("Lerato — Played beautifully");
    expect(parseCelebrateFollowup("Lerato — Played beautifully")).toEqual({
      name: "Lerato",
      note: "Played beautifully",
    });
  });

  it("keeps a name-only or note-only value", () => {
    expect(formatCelebrateFollowup("Lerato", "  ")).toBe("Lerato");
    expect(formatCelebrateFollowup("  ", "Follow up")).toBe("Follow up");
    expect(formatCelebrateFollowup("", "")).toBeNull();
    expect(parseCelebrateFollowup("Lerato")).toEqual({ name: "Lerato", note: "" });
  });
});
