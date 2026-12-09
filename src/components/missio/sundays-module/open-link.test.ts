import { describe, expect, it } from "vitest";
import { checkOpenSunday } from "@/lib/missio/sunday-feedback/open-link/window";
import {
  currentOpenSunday,
  formatClosesAt,
  openLinkClosesAt,
  openLinkUrl,
  openLinkView,
  whatsappShareUrl,
} from "./open-link";

// 29 Nov 2026 is a Sunday. SAST = UTC+2.
const at = (iso: string) => new Date(iso);

describe("currentOpenSunday", () => {
  it("is the Sunday just gone on a Saturday", () => {
    expect(currentOpenSunday(at("2026-12-05T10:00:00+02:00"))).toBe("2026-11-29");
  });
  it("is today on a Sunday", () => {
    expect(currentOpenSunday(at("2026-11-29T09:30:00+02:00"))).toBe("2026-11-29");
  });
  it("stays on the Sunday just gone on a Monday", () => {
    expect(currentOpenSunday(at("2026-11-30T08:00:00+02:00"))).toBe("2026-11-29");
  });
  it("moves at SAST midnight into Sunday, not UTC midnight", () => {
    expect(currentOpenSunday(at("2026-12-05T23:59:59+02:00"))).toBe("2026-11-29");
    expect(currentOpenSunday(at("2026-12-06T00:00:00+02:00"))).toBe("2026-12-06");
  });
  it("uses the SAST date across the UTC/SAST boundary", () => {
    // 22:30 UTC Saturday is already 00:30 SAST Sunday.
    expect(currentOpenSunday(at("2026-12-05T22:30:00Z"))).toBe("2026-12-06");
    // 21:59 UTC Saturday is still 23:59 SAST Saturday.
    expect(currentOpenSunday(at("2026-12-05T21:59:00Z"))).toBe("2026-11-29");
  });
});

describe("openLinkClosesAt", () => {
  it("is Saturday 23:59:59 SAST after the Sunday", () => {
    expect(openLinkClosesAt("2026-11-29").toISOString()).toBe("2026-12-05T21:59:59.000Z");
    expect(formatClosesAt(openLinkClosesAt("2026-11-29"))).toBe("Saturday 5 December at 23:59 SAST");
  });
  it("crosses a month and a year", () => {
    expect(openLinkClosesAt("2026-12-27").toISOString()).toBe("2027-01-02T21:59:59.000Z");
  });
});

describe("parity with Backend's checkOpenSunday", () => {
  const moments = [
    "2026-11-29T00:00:00+02:00",
    "2026-11-29T09:00:00+02:00",
    "2026-11-30T08:00:00+02:00",
    "2026-12-02T15:00:00+02:00",
    "2026-12-05T23:59:58+02:00",
    "2026-12-05T21:59:00Z",
    "2026-12-05T22:00:00Z",
    "2026-12-06T00:00:00+02:00",
  ];
  it.each(moments)("the card's Sunday is accepted at %s", (iso) => {
    const now = at(iso);
    const sunday = currentOpenSunday(now);
    expect(checkOpenSunday(sunday, now)).toEqual({ ok: true, sunday });
  });
  it("the next Sunday is still future on a Monday, and the old one expires after Saturday", () => {
    expect(checkOpenSunday("2026-12-06", at("2026-11-30T08:00:00+02:00"))).toEqual({ ok: false, reason: "future" });
    expect(checkOpenSunday("2026-11-29", at("2026-12-06T00:00:00+02:00"))).toEqual({ ok: false, reason: "expired" });
    expect(openLinkClosesAt("2026-11-29").getTime()).toBe(Date.parse("2026-12-05T23:59:59+02:00"));
  });
});

describe("links", () => {
  it("builds the open link without a double slash", () => {
    expect(openLinkUrl("https://www.ffsahub.com/", "2026-11-29")).toBe(
      "https://www.ffsahub.com/missio/sunday-feedback/open?sunday=2026-11-29"
    );
  });
  it("encodes the WhatsApp text", () => {
    expect(whatsappShareUrl("How did it go?", "https://x.test/a?sunday=2026-11-29")).toBe(
      "https://wa.me/?text=How%20did%20it%20go%3F%20https%3A%2F%2Fx.test%2Fa%3Fsunday%3D2026-11-29"
    );
  });
  it("puts the view together", () => {
    const view = openLinkView("https://www.ffsahub.com", at("2026-12-02T15:00:00+02:00"));
    expect(view.sunday).toBe("2026-11-29");
    expect(view.sundayLabel).toBe("Sunday 29 November");
    expect(view.closesLabel).toBe("Saturday 5 December at 23:59 SAST");
    expect(decodeURIComponent(view.whatsappUrl.split("text=")[1]!)).toBe(`${view.message} ${view.url}`);
  });
});
