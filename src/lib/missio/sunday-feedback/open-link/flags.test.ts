import { afterEach, describe, expect, it, vi } from "vitest";
import { isMissioSundayFeedbackEnabled, sundayFeedbackActive } from "../flags";
import { isOpenLinkEnabled } from "./flags";

afterEach(() => vi.unstubAllEnvs());

describe("isOpenLinkEnabled", () => {
  it("is off when unset", () => {
    delete process.env.MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED;
    expect(isOpenLinkEnabled()).toBe(false);
    expect(isOpenLinkEnabled({})).toBe(false);
  });

  it("is on only for the exact string 'true'", () => {
    expect(isOpenLinkEnabled({ MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: "true" })).toBe(true);
    for (const value of [undefined, "", "1", "TRUE", "True", " true", "true ", "yes", "on", "false"]) {
      expect(isOpenLinkEnabled({ MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: value }), String(value)).toBe(false);
    }
  });

  it("reads the runtime env on every call, not a build-time constant", () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
    expect(isOpenLinkEnabled()).toBe(true);
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "false");
    expect(isOpenLinkEnabled()).toBe(false);
  });

  it("is independent of the WhatsApp / PCO flags, both ways", () => {
    const openOnly = { MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: "true" };
    expect(isOpenLinkEnabled(openOnly)).toBe(true);
    expect(isMissioSundayFeedbackEnabled(openOnly)).toBe(false);
    expect(sundayFeedbackActive({}, openOnly)).toBe(false);

    const whatsappOnly = { MISSIO_SUNDAY_FEEDBACK_ENABLED: "true", PCO_SUNDAYS_ENABLED: "true" };
    expect(sundayFeedbackActive({}, whatsappOnly)).toBe(true);
    expect(isOpenLinkEnabled(whatsappOnly)).toBe(false);
  });
});
