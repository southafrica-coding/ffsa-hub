import { afterEach, describe, expect, it, vi } from "vitest";
import { isMissioWaJoinEnabled } from "./join-flags";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("isMissioWaJoinEnabled", () => {
  it("is on only for the exact string 'true'", () => {
    vi.stubEnv("MISSIO_WA_JOIN_ENABLED", "true");
    expect(isMissioWaJoinEnabled()).toBe(true);
  });

  it("is off when unset", () => {
    vi.stubEnv("MISSIO_WA_JOIN_ENABLED", "true");
    vi.unstubAllEnvs();
    delete process.env.MISSIO_WA_JOIN_ENABLED;
    expect(process.env.MISSIO_WA_JOIN_ENABLED).toBeUndefined();
    expect(isMissioWaJoinEnabled()).toBe(false);
    expect(isMissioWaJoinEnabled({})).toBe(false);
  });

  it("is off for any other value", () => {
    for (const value of ["TRUE", " true", "true ", "1", "yes", "on", "false", ""]) {
      vi.stubEnv("MISSIO_WA_JOIN_ENABLED", value);
      expect(isMissioWaJoinEnabled(), value).toBe(false);
    }
  });
});
