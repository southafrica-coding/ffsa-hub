import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PCO_MATCH_ENABLED,
  SERVE_JOIN_ONRAMP_ENABLED,
  SERVE_PCO_INVITE_ENABLED,
  isPcoSundaysEnabled,
} from "./flags";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("serve-join flags", () => {
  it("the on-ramps that are not env-gated stay hard-off", () => {
    expect(SERVE_JOIN_ONRAMP_ENABLED).toBe(false);
    expect(PCO_MATCH_ENABLED).toBe(false);
    expect(SERVE_PCO_INVITE_ENABLED).toBe(false);
  });

  it("PCO Sundays is on only for the exact string 'true'", () => {
    vi.stubEnv("PCO_SUNDAYS_ENABLED", "true");
    expect(isPcoSundaysEnabled()).toBe(true);
  });

  it("PCO Sundays is off when unset", () => {
    vi.stubEnv("PCO_SUNDAYS_ENABLED", "true");
    vi.unstubAllEnvs();
    delete process.env.PCO_SUNDAYS_ENABLED;
    expect(process.env.PCO_SUNDAYS_ENABLED).toBeUndefined();
    expect(isPcoSundaysEnabled()).toBe(false);
    expect(isPcoSundaysEnabled({})).toBe(false);
  });

  it("PCO Sundays is off for any other value", () => {
    for (const value of ["TRUE", " true", "true ", "1", "yes", "on", "false", ""]) {
      vi.stubEnv("PCO_SUNDAYS_ENABLED", value);
      expect(isPcoSundaysEnabled(), value).toBe(false);
    }
  });
});
