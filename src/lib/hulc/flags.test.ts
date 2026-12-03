import { afterEach, describe, expect, it, vi } from "vitest";
import { hulcConnectCardLive, hulcConnectCardOpen, hulcFollowUpEnabled } from "./flags";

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
  vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false"); // the gate is on by default; these tests are not about it
    vi.stubEnv("HULC_CONNECT_CARD_LIVE", "");
    expect(hulcFollowUpEnabled()).toBe(true);
    expect(hulcConnectCardLive()).toBe(false);
  });

  it("the card is open only with the flag on AND a Turnstile secret AND an allowed hostname list (fail closed)", () => {
    vi.stubEnv("HULC_CONNECT_CARD_LIVE", "true");
    vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "");
    expect(hulcConnectCardOpen()).toBe(false);
    vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "secret");
    expect(hulcConnectCardOpen()).toBe(false); // no HULC_TURNSTILE_HOSTNAMES: closed, no Host fallback
    vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", "*");
    expect(hulcConnectCardOpen()).toBe(false); // '*' is treated as unset
    vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", "hub.test");
    expect(hulcConnectCardOpen()).toBe(true);
    vi.stubEnv("HULC_CONNECT_CARD_LIVE", "false");
    expect(hulcConnectCardOpen()).toBe(false);
  });
});
