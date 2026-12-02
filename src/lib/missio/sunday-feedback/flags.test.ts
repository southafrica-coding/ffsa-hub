import { afterEach, describe, expect, it, vi } from "vitest";
import { isPcoSundaysEnabled } from "@/lib/missio/serve-join/flags";
import {
  isMissioSundayFeedbackEnabled,
  missioSundayFeedbackEnabled,
  sundayFeedbackActive,
} from "./flags";

const BOTH_ON = { MISSIO_SUNDAY_FEEDBACK_ENABLED: "true", PCO_SUNDAYS_ENABLED: "true" };
const OFF_VALUES = [undefined, "", "1", "TRUE", " true", "true ", "yes", "on", "false"] as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Sunday feedback flags", () => {
  it("ships off when env is unset", () => {
    delete process.env.MISSIO_SUNDAY_FEEDBACK_ENABLED;
    delete process.env.PCO_SUNDAYS_ENABLED;
    expect(isMissioSundayFeedbackEnabled()).toBe(false);
    expect(isPcoSundaysEnabled()).toBe(false);
    expect(sundayFeedbackActive()).toBe(false);
    expect(missioSundayFeedbackEnabled()).toBe(false);
    expect(missioSundayFeedbackEnabled({})).toBe(false);
  });

  it("the feedback env is on only for the exact string 'true'", () => {
    expect(isMissioSundayFeedbackEnabled({ MISSIO_SUNDAY_FEEDBACK_ENABLED: "true" })).toBe(true);
    for (const value of OFF_VALUES) {
      expect(isMissioSundayFeedbackEnabled({ MISSIO_SUNDAY_FEEDBACK_ENABLED: value }), String(value)).toBe(false);
    }
  });

  it("needs both env flags set to 'true' — one alone is not enough", () => {
    expect(missioSundayFeedbackEnabled({ MISSIO_SUNDAY_FEEDBACK_ENABLED: "true" })).toBe(false);
    expect(missioSundayFeedbackEnabled({ PCO_SUNDAYS_ENABLED: "true" })).toBe(false);
    expect(missioSundayFeedbackEnabled(BOTH_ON)).toBe(true);
    expect(missioSundayFeedbackEnabled({ ...BOTH_ON, MISSIO_SUNDAY_FEEDBACK_ENABLED: "TRUE" })).toBe(false);
    expect(missioSundayFeedbackEnabled({ ...BOTH_ON, PCO_SUNDAYS_ENABLED: "1" })).toBe(false);
  });

  it("test overrides still work, and can ignore a missing env", () => {
    expect(sundayFeedbackActive({ feedbackEnabled: true, pcoSundaysEnabled: true }, {})).toBe(true);
    expect(sundayFeedbackActive({ feedbackEnabled: true, pcoSundaysEnabled: false }, BOTH_ON)).toBe(false);
    expect(sundayFeedbackActive({ feedbackEnabled: false, pcoSundaysEnabled: true }, BOTH_ON)).toBe(false);
    expect(missioSundayFeedbackEnabled(undefined, { feedbackEnabled: true, pcoSundaysEnabled: true })).toBe(true);
  });

  it("reads process.env at call time, not at import time", () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_ENABLED", "true");
    vi.stubEnv("PCO_SUNDAYS_ENABLED", "true");
    expect(sundayFeedbackActive()).toBe(true);
    vi.unstubAllEnvs();
    delete process.env.MISSIO_SUNDAY_FEEDBACK_ENABLED;
    delete process.env.PCO_SUNDAYS_ENABLED;
    expect(sundayFeedbackActive()).toBe(false);
  });
});
