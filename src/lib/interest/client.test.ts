import { describe, expect, it, vi } from "vitest";
import { createInterestClient, INTEREST_PATHS } from "./client";

function res(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("interest client", () => {
  it("reads a sign-up result and posts JSON to the placeholder path", async () => {
    const f = vi.fn(async () => res(200, { status: "signed_up" }));
    const c = createInterestClient(f);
    const out = await c.submitSignup("send-night", { first_name: "T", last_name: null, email: "t@example.com", phone: null, answers: {}, keep_updated: false, src: null, website: "" });
    expect(out).toEqual({ ok: true, data: { status: "signed_up" } });
    expect(f).toHaveBeenCalledWith(INTEREST_PATHS.publicSignup("send-night"), expect.objectContaining({ method: "POST" }));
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
