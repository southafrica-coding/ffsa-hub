import { describe, expect, it } from "vitest";
import { formatSastTime } from "./time";

describe("formatSastTime", () => {
  it("formats HH:MM in Africa/Johannesburg", () => {
    expect(formatSastTime("2026-11-30T12:05:00.000Z")).toBe("14:05");
    expect(formatSastTime("2026-11-30T22:30:00Z")).toBe("00:30");
    expect(formatSastTime("nope")).toBeNull();
    expect(formatSastTime(null)).toBeNull();
  });
});
