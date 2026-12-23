import { describe, expect, it } from "vitest";
import {
  buildWhatsAppTemplate,
  HULC_OVERDUE_HOURS,
  hulcFollowUpMessage,
  inboxOverdue,
  myPeopleOverdue,
  normalizeSaPhoneE164,
} from "./overdue";

const H = 3_600_000;
const T0 = Date.parse("2026-12-20T08:00:00Z");
const iso = (t: number) => new Date(t).toISOString();

describe("HULC >48h overdue flag", () => {
  it("inbox: not overdue at exactly 48h, overdue just after", () => {
    expect(HULC_OVERDUE_HOURS).toBe(48);
    expect(inboxOverdue({ created_at: iso(T0) }, T0 + 48 * H)).toEqual({ hoursWaiting: 48, isOverdue48h: false });
    expect(inboxOverdue({ created_at: iso(T0) }, T0 + 48 * H + 1)).toEqual({ hoursWaiting: 48, isOverdue48h: true });
    expect(inboxOverdue({ created_at: iso(T0) }, T0 + 73.5 * H)).toEqual({ hoursWaiting: 73, isOverdue48h: true });
    expect(inboxOverdue({ created_at: iso(T0) }, T0 + 2 * H)).toEqual({ hoursWaiting: 2, isOverdue48h: false });
  });

  it("inbox: bad or future dates never flag and never go negative", () => {
    expect(inboxOverdue({ created_at: "not a date" }, T0)).toEqual({ hoursWaiting: 0, isOverdue48h: false });
    expect(inboxOverdue({ created_at: iso(T0 + 5 * H) }, T0)).toEqual({ hoursWaiting: 0, isOverdue48h: false });
  });

  it("my people: clock starts at assignment; only new/assigned can be overdue", () => {
    const base = { created_at: iso(T0 - 100 * H), owner_assigned_at: iso(T0) };
    expect(myPeopleOverdue({ ...base, stage: "assigned" }, T0 + 47 * H)).toEqual({ hoursWaiting: 47, isOverdue48h: false });
    expect(myPeopleOverdue({ ...base, stage: "assigned" }, T0 + 49 * H)).toEqual({ hoursWaiting: 49, isOverdue48h: true });
    expect(myPeopleOverdue({ ...base, stage: "new" }, T0 + 49 * H).isOverdue48h).toBe(true);
    for (const stage of ["contacted", "met_up", "connected", "rooted"]) {
      expect(myPeopleOverdue({ ...base, stage }, T0 + 200 * H)).toEqual({ hoursWaiting: 200, isOverdue48h: false });
    }
  });

  it("my people: falls back to created_at when there is no assignment time", () => {
    expect(myPeopleOverdue({ stage: "assigned", created_at: iso(T0), owner_assigned_at: null }, T0 + 50 * H)).toEqual({ hoursWaiting: 50, isOverdue48h: true });
  });
});

describe("SA WhatsApp template payload", () => {
  it("normalises South African numbers to +27", () => {
    for (const raw of ["082 123 4567", "0821234567", "(082) 123-4567", "27821234567", "+27 82 123 4567", "0027821234567", "27 082 123 4567", "+27 (0)82 123 4567"]) {
      expect(normalizeSaPhoneE164(raw), raw).toBe("+27821234567");
    }
    expect(normalizeSaPhoneE164("+44 7911 123456")).toBe("+447911123456");
    expect(normalizeSaPhoneE164("")).toBeNull();
    expect(normalizeSaPhoneE164(null)).toBeNull();
    expect(normalizeSaPhoneE164("12345")).toBeNull();
  });

  it("builds a warm greeting with first name, sender and campus", () => {
    const msg = hulcFollowUpMessage({ firstName: " Lerato ", senderFirstName: "Thandi", campusName: "Wits" });
    expect(msg.startsWith("Hi Lerato! It's Thandi from HULC Wits.")).toBe(true);
    expect(hulcFollowUpMessage({ firstName: "", senderFirstName: null, campusName: null }).startsWith("Hi there! It's the HULC team.")).toBe(true);
  });

  it("returns message, wa.me url and phoneE164; url null without a visible number", () => {
    const t = buildWhatsAppTemplate({ firstName: "Sipho", senderFirstName: "Jabu", campusName: "UP", phone: "071 555 0101" });
    expect(t.phoneE164).toBe("+27715550101");
    expect(t.url).toBe("https://wa.me/27715550101?text=" + encodeURIComponent(t.message));
    expect(decodeURIComponent(new URL(t.url!).searchParams.get("text")!)).toBe(t.message);
    expect(t.templateVersion).toBeTruthy();
    const none = buildWhatsAppTemplate({ firstName: "Sipho", phone: null });
    expect(none.url).toBeNull();
    expect(none.phoneE164).toBeNull();
    expect(none.message).toContain("Hi Sipho!");
  });
});
