import { describe, expect, it } from "vitest";
import { PCO_SUNDAYS_ENABLED } from "@/lib/missio/serve-join/flags";
import { MISSIO_SUNDAY_FEEDBACK_ENABLED, missioSundayFeedbackEnabled, sundayFeedbackActive } from "./flags";

describe("Sunday feedback flags", () => {
  it("ships hard-off, and PCO Sundays is off too", () => {
    expect(MISSIO_SUNDAY_FEEDBACK_ENABLED).toBe(false);
    expect(PCO_SUNDAYS_ENABLED).toBe(false);
    expect(sundayFeedbackActive()).toBe(false);
  });

  it("ignores env: no env value can switch it on", () => {
    expect(missioSundayFeedbackEnabled({})).toBe(false);
    expect(missioSundayFeedbackEnabled({ MISSIO_SUNDAY_FEEDBACK_ENABLED: "1" })).toBe(false);
    expect(missioSundayFeedbackEnabled({ MISSIO_SUNDAY_FEEDBACK_ENABLED: "true" })).toBe(false);
    expect(missioSundayFeedbackEnabled()).toBe(false);
  });

  it("needs both the feedback flag and PCO_SUNDAYS_ENABLED", () => {
    expect(sundayFeedbackActive({ feedbackEnabled: true, pcoSundaysEnabled: true })).toBe(true);
    expect(sundayFeedbackActive({ feedbackEnabled: true, pcoSundaysEnabled: false })).toBe(false);
    expect(sundayFeedbackActive({ feedbackEnabled: false, pcoSundaysEnabled: true })).toBe(false);
    expect(sundayFeedbackActive({ feedbackEnabled: true })).toBe(false);
    expect(missioSundayFeedbackEnabled(undefined, { feedbackEnabled: true, pcoSundaysEnabled: true })).toBe(true);
  });
});
