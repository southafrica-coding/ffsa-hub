import { describe, expect, it } from "vitest";
import {
  PCO_MATCH_ENABLED,
  PCO_SUNDAYS_ENABLED,
  SERVE_JOIN_ONRAMP_ENABLED,
  SERVE_PCO_INVITE_ENABLED,
} from "./flags";

describe("serve-join flags", () => {
  it("are hard-off in this draft", () => {
    expect(SERVE_JOIN_ONRAMP_ENABLED).toBe(false);
    expect(PCO_MATCH_ENABLED).toBe(false);
    expect(SERVE_PCO_INVITE_ENABLED).toBe(false);
    expect(PCO_SUNDAYS_ENABLED).toBe(false);
  });
});
