import { describe, expect, it, vi } from "vitest";
import { createInterestClient, INTEREST_PATHS } from "./client";

function res(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("interest client", () => {
  it("posts the contract's InterestSubmitRequest to the public route with ?src=", async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => res(201, { ok: true, status: "signed_up", signedUpAt: "2026-12-10T08:00:00Z", keepUpdated: false }));
    const c = createInterestClient(f);
    const body = { firstName: "Thandi", lastName: null, email: "t@example.com", phone: null, answers: {}, keepUpdated: false, src: "whatsapp", website: "" };
    const out = await c.submitSignup("send-night", body);
    expect(out).toEqual({ ok: true, data: { status: "signed_up", signedUpAt: "2026-12-10T08:00:00Z" } });
    expect(f.mock.calls[0][0]).toBe("/api/public/interest/send-night?src=whatsapp");
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual(body);
  });
  it("reads already_signed_up (200) with the first sign-up date", async () => {
    const c = createInterestClient(async () => res(200, { ok: true, status: "already_signed_up", signedUpAt: "2026-12-01T08:00:00Z", keepUpdated: true }));
    const out = await c.submitSignup("send-night", { firstName: "T" });
    expect(out).toEqual({ ok: true, data: { status: "already_signed_up", signedUpAt: "2026-12-01T08:00:00Z" } });
  });
  it("uses the admin routes from contracts.ts", async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => res(200, { page: { id: "p1" } }));
    const c = createInterestClient(f);
    await c.closePage("p1");
    await c.reopenPage("p1");
    await c.reopenPage("p1", null);
    await c.updatePage("p1", { title: "x" });
    expect(f.mock.calls.map((x) => [x[0], x[1]?.method, x[1]?.body ?? null])).toEqual([
      ["/api/communications/interest-pages/p1/close", "POST", null],
      ["/api/communications/interest-pages/p1/reopen", "POST", null],
      ["/api/communications/interest-pages/p1/reopen", "POST", JSON.stringify({ closesAt: null })],
      ["/api/communications/interest-pages/p1", "PATCH", JSON.stringify({ title: "x" })],
    ]);
    expect(INTEREST_PATHS.export("p1")).toBe("/api/communications/interest-pages/p1/export");
  });
  it("pages sign-ups by offset and stops at total", async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => res(200, { signups: [{ id: "a" }, { id: "b" }], total: 3 }));
    const c = createInterestClient(f);
    const first = await c.listSignups("p1", { limit: 2 });
    expect(f.mock.calls[0][0]).toBe("/api/communications/interest-pages/p1/signups?limit=2&offset=0");
    expect(first.ok && first.data.nextOffset).toBe(2);
    const second = await c.listSignups("p1", { limit: 2, offset: 2 });
    expect(second.ok && second.data.nextOffset).toBe(null);
  });
  it("turns a missing route into 'unavailable'", async () => {
    const c = createInterestClient(async () => new Response("<html>404</html>", { status: 404 }));
    const out = await c.listPages();
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.kind).toBe("unavailable");
  });
  it("turns a thrown fetch into 'network'", async () => {
    const c = createInterestClient(async () => { throw new TypeError("Failed to fetch"); });
    const out = await c.getPage("p1");
    expect(!out.ok && out.error.kind).toBe("network");
  });
  it("treats an unreadable 2xx as a server error, not data", async () => {
    const c = createInterestClient(async () => res(200, { unexpected: true }));
    const out = await c.listSignups("p1");
    expect(!out.ok && out.error.kind).toBe("server");
  });
  it("uses the existing campaigns route for Message these people", async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => res(200, { campaign: { id: "c9" } }));
    const out = await createInterestClient(f).createCampaign({ name: "x", labelIds: ["l1"], sendingIdentityId: "i1" });
    expect(out).toEqual({ ok: true, data: { id: "c9" } });
    expect(f.mock.calls[0][0]).toBe("/api/campaigns");
    expect(JSON.parse(String((f.mock.calls[0][1] as RequestInit).body))).toEqual({ name: "x", labelIds: ["l1"], sendingIdentityId: "i1" });
  });
});
