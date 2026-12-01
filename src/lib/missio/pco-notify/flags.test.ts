import { describe, expect, it } from "vitest";
import { PCO_WA_NOTIFY_ENABLED } from "./flags";

describe("pco-notify flags", () => {
  it("are hard-off in this draft", () => {
    expect(PCO_WA_NOTIFY_ENABLED).toBe(false);
  });
});
