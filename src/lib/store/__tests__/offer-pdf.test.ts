import { describe, expect, it } from "vitest";
import { normaliseProductInput, productIncludesPdf } from "../catalogue";
import { entitlementShape } from "../entitlements";
import { review, bundle, tee } from "../testing/fixtures";

describe("productIncludesPdf", () => {
  it("is true for Print + Digital even when offer_pdf is off", () => {
    expect(productIncludesPdf({ kind: "bundle", offer_pdf: false })).toBe(true);
    expect(productIncludesPdf(bundle)).toBe(true);
  });

  it("is true for a digital product only when offer_pdf is on", () => {
    expect(productIncludesPdf(review)).toBe(false);
    expect(productIncludesPdf({ ...review, offer_pdf: true })).toBe(true);
    expect(productIncludesPdf(tee)).toBe(false);
  });
});

describe("normaliseProductInput offer_pdf", () => {
  const base = { title: "Year-End Review 2026", price_cents: 4000, status: "published" as const };

  it("keeps offer_pdf on a digital product", () => {
    const out = normaliseProductInput({ ...base, kind: "digital", offer_pdf: true });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.row.offer_pdf).toBe(true);
  });

  it("clears offer_pdf on merch and does not store it on a bundle (kind already includes the PDF)", () => {
    const merch = normaliseProductInput({ ...base, title: "Tee", kind: "physical", offer_pdf: true });
    expect(merch.ok).toBe(true);
    if (merch.ok) expect(merch.row.offer_pdf).toBe(false);

    const print = normaliseProductInput({ ...base, kind: "bundle", offer_pdf: true, allow_collect: true });
    expect(print.ok).toBe(true);
    if (print.ok) expect(print.row.offer_pdf).toBe(false);
  });
});

describe("entitlementShape follows offer_pdf", () => {
  const now = new Date("2026-11-30T10:00:00Z");
  it("grants a PDF on a digital year-end review with the flag, and not without it", () => {
    expect(entitlementShape(review, now).includes_pdf).toBe(false);
    expect(entitlementShape({ ...review, offer_pdf: true }, now).includes_pdf).toBe(true);
    expect(entitlementShape(bundle, now).includes_pdf).toBe(true);
  });
});
