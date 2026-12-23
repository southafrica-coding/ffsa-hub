import { describe, expect, it } from "vitest";
import { buildPreflight, isMissingColumnError, sastDayRange, trackingConfirmedOffFromEnv, type PreflightInput } from "./preflight";

const NOW = new Date("2026-12-23T10:00:00Z");

function input(over: Partial<PreflightInput> = {}, campaign: Partial<PreflightInput["campaign"]> = {}): PreflightInput {
  return {
    campaign: {
      id: "c1",
      status: "draft",
      subject: "Hello",
      sending_identity_id: "i1",
      daily_send_cap: null,
      labelCount: 1,
      pickedCount: 0,
      identity: {
        from_email: "news@ffsahub.com",
        from_name: "FFSA",
        reply_to: "hello@ffsahub.com",
        is_active: true,
        domain: { domain: "ffsahub.com", spf_ok: true, dkim_ok: true, dmarc_ok: true, last_checked_at: "2026-12-22T00:00:00Z" },
      },
      ...campaign,
    },
    audienceIncluded: 100,
    audienceCandidates: 100,
    alreadySent: 0,
    sentToday: 0,
    dailyCapColumnPresent: true,
    trackingConfirmedOff: true,
    unsubscribeSecretConfigured: true,
    now: NOW,
    ...over,
  };
}

const check = (r: ReturnType<typeof buildPreflight>, id: string) => r.checks.find((c) => c.id === id)!;

describe("campaign preflight", () => {
  it("all green: pass and canSend", () => {
    const r = buildPreflight(input());
    expect(r.status).toBe("pass");
    expect(r.canSend).toBe(true);
    expect(r.checks.map((c) => c.id)).toEqual(["sender", "audience_consent", "unsubscribe", "daily_send_cap", "sending_domain", "resend_tracking"]);
  });

  it("sender: missing sender or bad reply-to fails; missing reply-to warns", () => {
    expect(check(buildPreflight(input({}, { identity: null, sending_identity_id: null })), "sender").status).toBe("fail");
    const bad = input();
    bad.campaign.identity!.reply_to = "not-an-email";
    expect(check(buildPreflight(bad), "sender").status).toBe("fail");
    const none = input();
    none.campaign.identity!.reply_to = null;
    const r = buildPreflight(none);
    expect(check(r, "sender").status).toBe("warn");
    expect(r.canSend).toBe(true);
  });

  it("audience & consent: empty audience fails, exclusions warn", () => {
    expect(check(buildPreflight(input({ audienceIncluded: 0, audienceCandidates: 5 })), "audience_consent").status).toBe("fail");
    expect(buildPreflight(input({ audienceIncluded: 0 }, { labelCount: 0 })).canSend).toBe(false);
    const r = buildPreflight(input({ audienceIncluded: 80, audienceCandidates: 100 }));
    expect(check(r, "audience_consent").status).toBe("warn");
    expect(r.audience).toEqual({ included: 80, excludedByConsent: 20, candidates: 100 });
  });

  it("unsubscribe: fails when links cannot be signed", () => {
    expect(check(buildPreflight(input({ unsubscribeSecretConfigured: false })), "unsubscribe").status).toBe("fail");
    expect(check(buildPreflight(input()), "unsubscribe").details).toMatchObject({ footerLink: true, listUnsubscribeHeader: true });
  });

  it("daily cap: missing column (521 not merged) is treated as no cap", () => {
    const r = buildPreflight(input({ dailyCapColumnPresent: false }));
    expect(check(r, "daily_send_cap")).toMatchObject({ status: "pass", details: { capConfigured: false } });
    expect(isMissingColumnError({ code: "42703" })).toBe(true);
    expect(isMissingColumnError({ message: "column campaigns.daily_send_cap does not exist" })).toBe(false);
  });

  it("daily cap: headroom and pacing", () => {
    expect(check(buildPreflight(input({}, { daily_send_cap: 500 })), "daily_send_cap").status).toBe("pass");
    const paced = check(buildPreflight(input({ audienceIncluded: 1500 }, { daily_send_cap: 500 })), "daily_send_cap");
    expect(paced).toMatchObject({ status: "warn", details: { daysToFinish: 3 } });
    expect(check(buildPreflight(input({ sentToday: 500 }, { daily_send_cap: 500 })), "daily_send_cap").status).toBe("warn");
    expect(check(buildPreflight(input({}, { daily_send_cap: 200000 })), "daily_send_cap").status).toBe("fail");
  });

  it("domain: DKIM missing fails, SPF/DMARC missing or unchecked warns, unlinked warns", () => {
    const dkim = input();
    dkim.campaign.identity!.domain!.dkim_ok = false;
    expect(check(buildPreflight(dkim), "sending_domain").status).toBe("fail");
    const spf = input();
    spf.campaign.identity!.domain!.spf_ok = false;
    expect(check(buildPreflight(spf), "sending_domain").status).toBe("warn");
    const unchecked = input();
    unchecked.campaign.identity!.domain!.last_checked_at = null;
    expect(check(buildPreflight(unchecked), "sending_domain").status).toBe("warn");
    const unlinked = input();
    unlinked.campaign.identity!.domain = null;
    expect(check(buildPreflight(unlinked), "sending_domain").status).toBe("warn");
  });

  it("Resend open/click tracking is reported OFF and never enabled", () => {
    const confirmed = buildPreflight(input({ trackingConfirmedOff: true }));
    expect(check(confirmed, "resend_tracking").status).toBe("pass");
    expect(confirmed.tracking).toMatchObject({ openTracking: false, clickTracking: false, confirmedOff: true });
    const unconfirmed = buildPreflight(input({ trackingConfirmedOff: false }));
    expect(check(unconfirmed, "resend_tracking").status).toBe("warn");
    expect(unconfirmed.tracking).toMatchObject({ openTracking: false, clickTracking: false });
    expect(trackingConfirmedOffFromEnv({})).toBe(false);
    expect(trackingConfirmedOffFromEnv({ COMMS_RESEND_TRACKING_CONFIRMED_OFF: "true" })).toBe(true);
  });

  it("sent campaigns and missing subject fail", () => {
    expect(buildPreflight(input({}, { status: "sent" })).canSend).toBe(false);
    expect(buildPreflight(input({}, { subject: " " })).canSend).toBe(false);
  });

  it("Johannesburg day range", () => {
    const { start, end } = sastDayRange(new Date("2026-12-23T23:30:00Z"));
    expect(start.toISOString()).toBe("2026-12-23T22:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-24T22:00:00.000Z");
  });
});
