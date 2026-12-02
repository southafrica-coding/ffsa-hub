import { afterEach, describe, expect, it, vi } from "vitest";
import { hulcConnectCardLive, hulcFollowUpEnabled } from "./flags";

afterEach(() => vi.unstubAllEnvs());

describe("HULC flags", () => {
  it.each([
    ["HULC_FOLLOW_UP_ENABLED", hulcFollowUpEnabled],
    ["HULC_CONNECT_CARD_LIVE", hulcConnectCardLive],
  ] as const)("%s is on only for the exact string 'true', read at call time", (name, read) => {
    vi.stubEnv(name, "");
    expect(read()).toBe(false);
    for (const value of ["TRUE", "True", "1", "yes", " true", "true "]) {
      vi.stubEnv(name, value);
      expect(read()).toBe(false);
    }
    vi.stubEnv(name, "true");
    expect(read()).toBe(true);
    vi.stubEnv(name, "false");
    expect(read()).toBe(false);
  });

  it("the two flags are independent", () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
    vi.stubEnv("HULC_CONNECT_CARD_LIVE", "");
    expect(hulcFollowUpEnabled()).toBe(true);
    expect(hulcConnectCardLive()).toBe(false);
  });
});
