import { describe, expect, it } from "vitest";
import {
  SUNDAY_FEEDBACK_CRON_SCHEDULES,
  feedbackSunday,
  inStepWindow,
  inviteExpiresAt,
  isSundayDate,
  sastDateOf,
  serviceDateLabel,
} from "./schedule";

// SAST = UTC+2. 2026-11-29 is a Sunday.
const at = (iso: string) => new Date(iso);

describe("schedule", () => {
  it("feedbackSunday is the Sunday before today (SAST)", () => {
    expect(feedbackSunday(at("2026-11-30T06:00:00Z"))).toBe("2026-11-29"); // Mon 08:00
    expect(feedbackSunday(at("2026-12-01T16:00:00Z"))).toBe("2026-11-29"); // Tue 18:00
    expect(feedbackSunday(at("2026-12-02T06:00:00Z"))).toBe("2026-11-29"); // Wed 08:00
    expect(feedbackSunday(at("2026-12-05T21:59:00Z"))).toBe("2026-11-29"); // Sat 23:59
    expect(feedbackSunday(at("2026-12-06T09:00:00Z"))).toBe("2026-11-29"); // Sun: today's isn't over
    expect(feedbackSunday(at("2026-11-29T22:30:00Z"))).toBe("2026-11-29"); // Sun 22:30 UTC = Mon 00:30 SAST
  });

  it("send runs Mon 08:00 – Tue 17:59 SAST only", () => {
    expect(inStepWindow("send", at("2026-11-30T05:59:00Z"))).toBe(false); // Mon 07:59
    expect(inStepWindow("send", at("2026-11-30T06:00:00Z"))).toBe(true); // Mon 08:00
    expect(inStepWindow("send", at("2026-12-01T15:59:00Z"))).toBe(true); // Tue 17:59
    expect(inStepWindow("send", at("2026-12-01T16:00:00Z"))).toBe(false); // Tue 18:00
    expect(inStepWindow("send", at("2026-12-06T06:00:00Z"))).toBe(false); // Sun
  });

  it("remind runs Tue 18:00 – Wed 23:59 SAST only", () => {
    expect(inStepWindow("remind", at("2026-12-01T15:59:00Z"))).toBe(false);
    expect(inStepWindow("remind", at("2026-12-01T16:00:00Z"))).toBe(true);
    expect(inStepWindow("remind", at("2026-12-02T21:59:00Z"))).toBe(true);
    expect(inStepWindow("remind", at("2026-12-02T22:00:00Z"))).toBe(false); // Thu 00:00
    expect(inStepWindow("remind", at("2026-11-30T06:00:00Z"))).toBe(false);
  });

  it("summary runs Wed 08:00 – Sat 23:59 SAST only", () => {
    expect(inStepWindow("summary", at("2026-12-02T05:59:00Z"))).toBe(false);
    expect(inStepWindow("summary", at("2026-12-02T06:00:00Z"))).toBe(true);
    expect(inStepWindow("summary", at("2026-12-05T21:59:00Z"))).toBe(true);
    expect(inStepWindow("summary", at("2026-12-05T22:00:00Z"))).toBe(false); // Sun 00:00
  });

  it("the UTC cron expressions match 08:00 / 18:00 / 08:00 SAST", () => {
    expect(SUNDAY_FEEDBACK_CRON_SCHEDULES).toEqual({ send: "0 6 * * 1", remind: "0 16 * * 2", summary: "0 6 * * 3" });
  });

  it("links expire Saturday 23:59:59 SAST after the service", () => {
    expect(inviteExpiresAt("2026-11-29")).toBe("2026-12-05T21:59:59.000Z");
  });

  it("dates", () => {
    expect(sastDateOf("2026-11-29T07:30:00Z")).toBe("2026-11-29");
    expect(sastDateOf("2026-11-28T22:30:00Z")).toBe("2026-11-29");
    expect(sastDateOf(null)).toBeNull();
    expect(sastDateOf("nope")).toBeNull();
    expect(serviceDateLabel("2026-11-29")).toBe("Sunday 29 November");
    expect(isSundayDate("2026-11-29")).toBe(true);
    expect(isSundayDate("2026-11-30")).toBe(false);
    expect(isSundayDate("2026-02-30")).toBe(false);
    expect(isSundayDate("29-11-2026")).toBe(false);
  });
});
