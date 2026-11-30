import { describe, expect, it } from "vitest";
import { lastPreviewPrefix } from "./preview";

describe("lastPreviewPrefix", () => {
  it("is empty for inbound and missing previews", () => {
    expect(lastPreviewPrefix({ lastDirection: "in" })).toBe("");
    expect(lastPreviewPrefix({ lastDirection: null })).toBe("");
  });

  it("labels a pastor reply as You and a bot reply as Bot", () => {
    expect(lastPreviewPrefix({ lastDirection: "out" })).toBe("You: ");
    expect(lastPreviewPrefix({ lastDirection: "out", lastFromBot: false })).toBe("You: ");
    expect(lastPreviewPrefix({ lastDirection: "out", lastFromBot: true })).toBe("Bot: ");
  });
});
