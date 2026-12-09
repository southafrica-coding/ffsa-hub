import { describe, expect, it } from "vitest";
import { channelsLine, remindErrorMessage, remindHint, skippedLine, weekErrorMessage } from "./copy";
import { REMIND_ERROR_CODES } from "./remind-client";
import { applyRemindResult, initialRemindState, remindDisabled, remindLabel } from "./remind-state";

// 12:00 SAST on Mon 30 Nov 2026.
const NOW = new Date("2026-11-30T10:00:00.000Z");
const LATER = "2026-11-30T16:00:00.000Z"; // 18:00 SAST
const EARLIER = "2026-11-30T08:15:00.000Z"; // 10:15 SAST

describe("remind state", () => {
  it("starts idle, or reminded / cooldown from the GET's lastRemindedAt + nextAllowedAt", () => {
    expect(initialRemindState({ lastRemindedAt: null, nextAllowedAt: null }, NOW)).toEqual({ kind: "idle", lastRemindedAt: null });
    expect(initialRemindState({ lastRemindedAt: EARLIER, nextAllowedAt: LATER }, NOW)).toEqual({
      kind: "reminded",
      remindedAt: EARLIER,
      nextAllowedAt: LATER,
      channels: [],
      skipped: [],
    });
    expect(initialRemindState({ lastRemindedAt: null, nextAllowedAt: LATER }, NOW).kind).toBe("cooldown");
    // Cooldown over: idle again, with the last time kept for the hint.
    expect(initialRemindState({ lastRemindedAt: "2026-11-29T08:00:00Z", nextAllowedAt: EARLIER }, NOW)).toEqual({
      kind: "idle",
      lastRemindedAt: "2026-11-29T08:00:00Z",
    });
  });

  it("after a send: disabled, 'Reminded at HH:MM' (SAST), and the next time and channels in the hint", () => {
    const state = applyRemindResult({ ok: true, team: "worship", remindedAt: EARLIER, nextAllowedAt: LATER, channels: ["email", "notification"], skipped: [] });
    expect(remindDisabled(state, NOW)).toBe(true);
    expect(remindLabel(state, NOW)).toBe("Reminded at 10:15");
    expect(remindHint(state, NOW)).toBe("Sent by email · notification. You can remind again at 18:00.");
    // After the cooldown the button comes back.
    const after = new Date("2026-11-30T16:01:00.000Z");
    expect(remindDisabled(state, after)).toBe(false);
    expect(remindLabel(state, after)).toBe("Remind again");
  });

  it("maps each failure to a state", () => {
    expect(applyRemindResult({ ok: false, code: "not_enabled", nextAllowedAt: null })).toEqual({ kind: "unavailable", code: "not_enabled" });
    expect(applyRemindResult({ ok: false, code: "not_deployed", nextAllowedAt: null })).toEqual({ kind: "unavailable", code: "not_deployed" });
    expect(applyRemindResult({ ok: false, code: "cooldown", nextAllowedAt: LATER })).toEqual({ kind: "cooldown", lastRemindedAt: null, nextAllowedAt: LATER });
    expect(applyRemindResult({ ok: false, code: "already_submitted", nextAllowedAt: null })).toEqual({ kind: "answered" });
    expect(applyRemindResult({ ok: false, code: "no_lead", nextAllowedAt: null })).toEqual({ kind: "error", code: "no_lead" });
  });

  it("keeps the button on after an error so the pastor can try again, and off while sending", () => {
    expect(remindDisabled({ kind: "error", code: "server_error" }, NOW)).toBe(false);
    expect(remindDisabled({ kind: "sending" }, NOW)).toBe(true);
    expect(remindLabel({ kind: "sending" }, NOW)).toBe("Sending…");
    expect(remindDisabled({ kind: "unavailable", code: "not_deployed" }, NOW)).toBe(true);
    expect(remindDisabled({ kind: "cooldown", lastRemindedAt: null, nextAllowedAt: null }, NOW)).toBe(true);
  });
});

describe("copy", () => {
  it("has our own line for every server code, with no server text", () => {
    for (const code of REMIND_ERROR_CODES) {
      const line = remindErrorMessage(code, LATER);
      expect(line.length).toBeGreaterThan(5);
      expect(line).not.toContain(code);
    }
    expect(remindErrorMessage("not_enabled")).toBe("Reminders aren’t on yet.");
    expect(remindErrorMessage("not_deployed")).toBe("Reminders aren’t available yet.");
    expect(remindErrorMessage("no_lead")).toBe("No team lead with email or a Hub account.");
    expect(remindErrorMessage("cooldown", LATER)).toBe("You can remind again at 18:00.");
    expect(remindErrorMessage("channel_unavailable")).toBe("Couldn’t reach this team’s lead.");
    expect(weekErrorMessage("not_deployed")).toBe("This Sunday’s team feedback isn’t available yet.");
  });

  it("names channels plainly", () => {
    expect(channelsLine([])).toBeNull();
    expect(channelsLine(["notification"])).toBe("Sent by notification");
    expect(skippedLine([])).toBeNull();
    expect(skippedLine(["email_failed", "no_hub_account"])).toBe("Email couldn’t be sent. They don’t have a Hub account.");
  });

  it("adds a quiet line when a channel reached nobody", () => {
    const state = applyRemindResult({ ok: true, team: "host", remindedAt: EARLIER, nextAllowedAt: LATER, channels: ["email"], skipped: ["no_hub_account"] });
    expect(remindHint(state, NOW)).toBe("Sent by email. They don’t have a Hub account. You can remind again at 18:00.");
  });
});
