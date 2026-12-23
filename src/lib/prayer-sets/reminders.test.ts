import { describe, expect, it } from "vitest";
import { dueStage, remindersEnabled, rotationReminderBlock, rotationStages, type ReminderRotation } from "./reminders";

const rot = (over: Partial<ReminderRotation> = {}): ReminderRotation => ({
  status: "availability_open",
  gate_enabled: true,
  form_opens_at: "2027-01-01T06:00:00Z",
  // Closes Fri 8 Jan 2027, 23:59 SAST.
  form_closes_at: "2027-01-08T21:59:00Z",
  reminder_days_before: [3, 1],
  ...over,
});
// 08:00 SAST on a given day.
const at = (day: string) => new Date(`${day}T06:00:00Z`);

describe("availability reminder stages", () => {
  it("is off unless PRAYER_SET_REMINDERS_ENABLED is exactly '1'", () => {
    expect(remindersEnabled({} as NodeJS.ProcessEnv)).toBe(false);
    expect(remindersEnabled({ PRAYER_SET_REMINDERS_ENABLED: "true" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(remindersEnabled({ PRAYER_SET_REMINDERS_ENABLED: "1" } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });

  it("sends nothing when the gate is off, the form isn't open or has closed", () => {
    expect(rotationReminderBlock(rot({ gate_enabled: false }), at("2027-01-05"))).toBe("gate_disabled");
    expect(rotationReminderBlock(rot({ status: "draft" }), at("2027-01-05"))).toBe("not_open");
    expect(rotationReminderBlock(rot(), at("2027-01-09"))).toBe("closed");
    expect(dueStage(rot({ gate_enabled: false }), {}, at("2027-01-05"))).toBeNull();
  });

  it("stages are reminder_days_before plus closing day", () => {
    expect(rotationStages(rot())).toEqual([3, 1, 0]);
    expect(rotationStages(rot({ reminder_days_before: [5] }))).toEqual([5, 0]);
  });

  it("walks 3 → 1 → closing day, once each", () => {
    expect(dueStage(rot(), {}, at("2027-01-04"))).toBeNull(); // 4 days left
    expect(dueStage(rot(), {}, at("2027-01-05"))).toEqual({ send: "3", stamp: ["3"] });
    expect(dueStage(rot(), { "3": "x" }, at("2027-01-06"))).toBeNull(); // 2 days left
    expect(dueStage(rot(), { "3": "x" }, at("2027-01-07"))).toEqual({ send: "1", stamp: ["1"] });
    expect(dueStage(rot(), { "3": "x", "1": "y" }, at("2027-01-07"))).toBeNull();
    expect(dueStage(rot(), { "3": "x", "1": "y" }, at("2027-01-08"))).toEqual({ send: "0", stamp: ["0"] });
    expect(dueStage(rot(), { "3": "x", "1": "y", "0": "z" }, at("2027-01-08"))).toBeNull();
  });

  it("catches up with one reminder, stamping the stages it covers", () => {
    expect(dueStage(rot(), {}, at("2027-01-07"))).toEqual({ send: "1", stamp: ["3", "1"] });
  });
});
