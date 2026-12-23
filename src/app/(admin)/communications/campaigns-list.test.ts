import { describe, expect, it } from "vitest";
import { campaignWhen, type Campaign } from "./campaigns-list";

function campaign(p: Partial<Campaign>): Campaign {
  return {
    id: "c1",
    name: "Example email",
    subject: "",
    status: "draft",
    scheduled_at: null,
    sent_at: null,
    campaign_labels: null,
    ...p,
  };
}

describe("campaignWhen", () => {
  it("shows a sent time in SAST, labelled, like the scheduled time", () => {
    // 16:00 UTC = 18:00 SAST
    const out = campaignWhen(
      campaign({ status: "sent", sent_at: "2026-12-08T16:00:00Z" })
    );
    expect(out).toMatch(/^Sent /);
    expect(out).toMatch(/18:00/);
    expect(out).toMatch(/ SAST$/);
  });

  it("uses SAST even when the process runs in another timezone", () => {
    const prev = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      const sent = campaignWhen(campaign({ sent_at: "2026-12-08T23:30:00Z" }));
      const scheduled = campaignWhen(
        campaign({ scheduled_at: "2026-12-08T23:30:00Z" })
      );
      // 23:30 UTC = 01:30 SAST next day
      expect(sent).toMatch(/01:30 SAST$/);
      expect(sent.replace(/^Sent /, "")).toBe(scheduled.replace(/^Scheduled /, ""));
    } finally {
      if (prev === undefined) delete process.env.TZ;
      else process.env.TZ = prev;
    }
  });

  it("shows the scheduled time in SAST and a dash when there is no time", () => {
    expect(
      campaignWhen(campaign({ scheduled_at: "2026-12-08T16:00:00Z" }))
    ).toMatch(/^Scheduled .*18:00 SAST$/);
    expect(campaignWhen(campaign({}))).toBe("—");
  });

  it("ignores an unreadable sent time", () => {
    expect(campaignWhen(campaign({ sent_at: "not a date" }))).toBe("—");
  });
});
