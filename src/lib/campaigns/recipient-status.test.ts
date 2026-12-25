import { describe, expect, it } from "vitest";
import { countTerminalStatuses, recipientTerminalStatus } from "./recipient-status";

describe("recipient terminal status (migration 502 rule)", () => {
  it("a transient bounce followed by delivery is delivered, not bounced", () => {
    expect(recipientTerminalStatus({ sent_at: "t", bounced_at: "2026-08-06T10:00:00Z", delivered_at: "2026-08-06T10:05:00Z" })).toBe("delivered");
  });
  it("a bounce after delivery is bounced, not delivered", () => {
    expect(recipientTerminalStatus({ sent_at: "t", delivered_at: "2026-08-06T10:00:00Z", bounced_at: "2026-08-06T11:00:00Z" })).toBe("bounced");
  });
  it("a tie goes to the bounce", () => {
    expect(recipientTerminalStatus({ delivered_at: "2026-08-06T10:00:00Z", bounced_at: "2026-08-06T10:00:00Z" })).toBe("bounced");
  });
  it("a complaint wins", () => {
    expect(recipientTerminalStatus({ delivered_at: "2026-08-06T10:00:00Z", complained_at: "2026-08-06T12:00:00Z" })).toBe("complained");
  });
  it("delivered and bounced never overlap across transitions", () => {
    const rows = [
      { sent_at: "s", bounced_at: "2026-08-06T10:00:00Z", delivered_at: "2026-08-06T10:05:00Z" },
      { sent_at: "s", delivered_at: "2026-08-06T10:00:00Z", bounced_at: "2026-08-06T11:00:00Z" },
      { sent_at: "s", delivered_at: "2026-08-06T10:00:00Z" },
      { sent_at: "s", bounced_at: "2026-08-06T10:00:00Z" },
      { sent_at: "s" },
      {},
    ];
    const c = countTerminalStatuses(rows);
    expect(c).toEqual({ complained: 0, bounced: 2, delivered: 2, sent: 1, queued: 1 });
    expect(c.delivered + c.bounced + c.complained + c.sent + c.queued).toBe(rows.length);
  });
});
