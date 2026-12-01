import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SUNDAY_FEEDBACK_CRON_SCHEDULES,
  feedbackSunday,
  inStepWindow,
  inviteExpiresAt,
  isSundayDate,
  sastDateOf,
  sastParts,
  serviceDateLabel,
} from "./schedule";

// SAST = UTC+2. 2026-11-29 is a Sunday.
const at = (iso: string) => new Date(iso);

describe("schedule", () => {
  it("feedbackSunday is the Sunday before today (SAST)", () => {
    expect(feedbackSunday(at("2026-11-30T06:00:00Z"))).toBe("2026-11-29"); // Mon 08:00
    expect(feedbackSunday(at("2026-11-30T16:00:00Z"))).toBe("2026-11-29"); // Mon 18:00
    expect(feedbackSunday(at("2026-12-01T06:00:00Z"))).toBe("2026-11-29"); // Tue 08:00
    expect(feedbackSunday(at("2026-12-02T06:00:00Z"))).toBe("2026-11-29"); // Wed 08:00
    expect(feedbackSunday(at("2026-12-05T21:59:00Z"))).toBe("2026-11-29"); // Sat 23:59
    expect(feedbackSunday(at("2026-12-06T09:00:00Z"))).toBe("2026-11-29"); // Sun: today's isn't over
    expect(feedbackSunday(at("2026-11-29T22:30:00Z"))).toBe("2026-11-29"); // Sun 22:30 UTC = Mon 00:30 SAST
  });

  it("send runs Mon 08:00 – Tue 07:59 SAST only", () => {
    expect(inStepWindow("send", at("2026-11-30T05:59:00Z"))).toBe(false); // Mon 07:59
    expect(inStepWindow("send", at("2026-11-30T06:00:00Z"))).toBe(true); // Mon 08:00
    expect(inStepWindow("send", at("2026-12-01T05:59:00Z"))).toBe(true); // Tue 07:59
    expect(inStepWindow("send", at("2026-12-01T06:00:00Z"))).toBe(false); // Tue 08:00
    expect(inStepWindow("send", at("2026-12-06T06:00:00Z"))).toBe(false); // Sun
  });

  it("remind runs Mon 18:00 – Tue 07:59 SAST only (never after the summary)", () => {
    expect(inStepWindow("remind", at("2026-11-30T06:00:00Z"))).toBe(false); // Mon 08:00
    expect(inStepWindow("remind", at("2026-11-30T15:59:00Z"))).toBe(false); // Mon 17:59
    expect(inStepWindow("remind", at("2026-11-30T16:00:00Z"))).toBe(true); // Mon 18:00
    expect(inStepWindow("remind", at("2026-11-30T21:59:00Z"))).toBe(true); // Mon 23:59
    expect(inStepWindow("remind", at("2026-11-30T22:00:00Z"))).toBe(true); // Tue 00:00
    expect(inStepWindow("remind", at("2026-12-01T05:59:00Z"))).toBe(true); // Tue 07:59
    expect(inStepWindow("remind", at("2026-12-01T06:00:00Z"))).toBe(false); // Tue 08:00
    expect(inStepWindow("remind", at("2026-12-02T16:00:00Z"))).toBe(false); // Wed 18:00 (the old time)
    expect(inStepWindow("remind", at("2026-12-01T16:00:00Z"))).toBe(false); // Tue 18:00 (the old time)
  });

  it("summary runs Tue 08:00 – Sat 23:59 SAST only", () => {
    expect(inStepWindow("summary", at("2026-12-01T05:59:00Z"))).toBe(false); // Tue 07:59
    expect(inStepWindow("summary", at("2026-12-01T06:00:00Z"))).toBe(true); // Tue 08:00
    expect(inStepWindow("summary", at("2026-11-30T16:00:00Z"))).toBe(false); // Mon 18:00
    expect(inStepWindow("summary", at("2026-12-02T06:00:00Z"))).toBe(true);
    expect(inStepWindow("summary", at("2026-12-05T21:59:00Z"))).toBe(true);
    expect(inStepWindow("summary", at("2026-12-05T22:00:00Z"))).toBe(false); // Sun 00:00
  });

  it("the UTC cron expressions match Mon 08:00 / Mon 18:00 / Tue 08:00 SAST, and each fires inside its own window", () => {
    expect(SUNDAY_FEEDBACK_CRON_SCHEDULES).toEqual({ send: "0 6 * * 1", remind: "0 16 * * 1", summary: "0 6 * * 2" });
    // 2026-11-30 is a Monday (UTC); the same weekday and hour in UTC as the cron says.
    const fires = { send: "2026-11-30T06:00:00Z", remind: "2026-11-30T16:00:00Z", summary: "2026-12-01T06:00:00Z" } as const;
    for (const step of ["send", "remind", "summary"] as const) {
      expect(inStepWindow(step, at(fires[step])), step).toBe(true);
      expect(feedbackSunday(at(fires[step])), step).toBe("2026-11-29");
    }
    expect(sastParts(at(fires.send))).toMatchObject({ weekday: 1, hour: 8 });
    expect(sastParts(at(fires.remind))).toMatchObject({ weekday: 1, hour: 18 });
    expect(sastParts(at(fires.summary))).toMatchObject({ weekday: 2, hour: 8 });
  });

  it("the cron schedules are in vercel.json with the same expressions, on the real route paths", () => {
    const json = JSON.parse(readFileSync(path.resolve(__dirname, "../../../../../vercel.json"), "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    for (const step of ["send", "remind", "summary"] as const) {
      const entries = json.crons.filter((c) => c.path === `/api/cron/missio-sunday-feedback-${step}`);
      expect(entries, step).toEqual([{ path: `/api/cron/missio-sunday-feedback-${step}`, schedule: SUNDAY_FEEDBACK_CRON_SCHEDULES[step] }]);
      expect(existsSync(path.resolve(__dirname, `../../../../app/api/cron/missio-sunday-feedback-${step}/route.ts`))).toBe(true);
    }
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
