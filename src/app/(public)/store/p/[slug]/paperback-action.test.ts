import { beforeEach, describe, expect, it, vi } from "vitest";

const hit = vi.fn(async () => ({ allowed: true, remaining: 5, resetAt: new Date() }));
const insert = vi.fn(async () => ({ error: null as unknown }));
const maybeSingle = vi.fn(async () => ({ data: { id: "p1", status: "published" } as unknown, error: null }));
const previewOff = vi.fn(() => false);

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }) }));
vi.mock("@/lib/rate-limit", () => ({ getRateLimiter: () => ({ hit }) }));
vi.mock("@/lib/preview-writes", () => ({ previewWritesDisabled: () => previewOff() }));
vi.mock("@/lib/store/db", () => ({
  storeAdminClient: () => ({
    from: (t: string) => (t === "store_products" ? { select: () => ({ eq: () => ({ maybeSingle }) }) } : { insert }),
  }),
}));

import { submitPaperbackInterest } from "./paperback-action";

const ok = { slug: "yearendreview2026", name: "Thandi Example", email: "thandi.example@example.com" };

beforeEach(() => {
  vi.clearAllMocks();
  previewOff.mockReturnValue(false);
  hit.mockResolvedValue({ allowed: true, remaining: 5, resetAt: new Date() });
  maybeSingle.mockResolvedValue({ data: { id: "p1", status: "published" }, error: null });
  insert.mockResolvedValue({ error: null });
});

describe("submitPaperbackInterest", () => {
  it("saves for the Year-End Review", async () => {
    expect(await submitPaperbackInterest(ok)).toEqual({ status: "saved" });
    expect(insert).toHaveBeenCalledWith({ product_id: "p1", name: "Thandi Example", email: "thandi.example@example.com", source: null });
  });
  it("ignores slugs that don't offer a paperback, without touching the database", async () => {
    expect(await submitPaperbackInterest({ ...ok, slug: "other-book" })).toEqual({ status: "error", kind: "unavailable" });
    expect(insert).not.toHaveBeenCalled();
  });
  it("looks saved but stores nothing when the honeypot is filled", async () => {
    expect(await submitPaperbackInterest({ ...ok, website: "http://spam" })).toEqual({ status: "saved" });
    expect(insert).not.toHaveBeenCalled();
  });
  it("returns field errors for bad input", async () => {
    const r = await submitPaperbackInterest({ ...ok, email: "nope" });
    expect(r).toMatchObject({ status: "error", kind: "invalid" });
    expect(insert).not.toHaveBeenCalled();
  });
  it("writes nothing on a preview deployment", async () => {
    previewOff.mockReturnValue(true);
    expect(await submitPaperbackInterest(ok)).toEqual({ status: "error", kind: "preview" });
    expect(insert).not.toHaveBeenCalled();
  });
  it("rate limits per IP", async () => {
    hit.mockResolvedValue({ allowed: false, remaining: 0, resetAt: new Date() });
    expect(await submitPaperbackInterest(ok)).toEqual({ status: "error", kind: "rate_limited" });
    expect(hit).toHaveBeenCalledWith("store-paperback:203.0.113.9", { limit: 6, windowSeconds: 600 });
    expect(insert).not.toHaveBeenCalled();
  });
  it("refuses an unpublished or missing product", async () => {
    maybeSingle.mockResolvedValue({ data: { id: "p1", status: "draft" }, error: null });
    expect(await submitPaperbackInterest(ok)).toEqual({ status: "error", kind: "unavailable" });
  });
  it("returns the same success for a duplicate as for a new sign-up, and a missing table 'unavailable'", async () => {
    insert.mockResolvedValue({ error: { code: "23505" } });
    const dup = await submitPaperbackInterest(ok);
    insert.mockResolvedValue({ error: null });
    const fresh = await submitPaperbackInterest(ok);
    expect(dup).toEqual({ status: "saved" });
    expect(dup).toEqual(fresh);
    insert.mockResolvedValue({ error: { code: "42P01" } });
    expect(await submitPaperbackInterest(ok)).toEqual({ status: "error", kind: "unavailable" });
  });
});
