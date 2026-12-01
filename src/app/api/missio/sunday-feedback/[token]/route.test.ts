import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));
const submit = vi.fn();
const enabled = vi.fn();
const limit = vi.fn();

vi.mock("@/lib/missio/sunday-feedback/submit", () => ({
  submitSundayFeedback: (...args: unknown[]) => submit(...args),
}));
vi.mock("@/lib/missio/sunday-feedback/flags", () => ({
  missioSundayFeedbackEnabled: (...args: unknown[]) => enabled(...args),
}));
vi.mock("@/lib/missio/availability/limit", () => ({
  serveAvailabilityLimit: (...args: unknown[]) => limit(...args),
}));

import { hashSundayFeedbackToken } from "@/lib/missio/sunday-feedback/hash";
import { SUBMIT_BODY_MAX_BYTES } from "@/lib/missio/sunday-feedback/validate";
import { POST } from "./route";

const TOKEN = "T".repeat(43);
const ctx = (token = TOKEN) => ({ params: Promise.resolve({ token }) });
const post = (body: BodyInit | null, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request(`http://hub.test/api/missio/sunday-feedback/${TOKEN}`, { method: "POST", headers, body });

describe("POST /api/missio/sunday-feedback/[token]", () => {
  beforeEach(() => {
    submit.mockReset();
    enabled.mockReset().mockReturnValue(true);
    limit.mockReset().mockResolvedValue(null);
  });

  it("404s when the flag is off, before the limiter or submit", async () => {
    enabled.mockReturnValue(false);
    const res = await POST(post("{}"), ctx());
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.code).toBe("flag_off");
    expect(body.error).not.toMatch(/supabase|stack|error:/i);
    expect(submit).not.toHaveBeenCalled();
    expect(limit).not.toHaveBeenCalled();
  });

  it("maps submit field errors and success without leaking server text", async () => {
    submit.mockResolvedValueOnce({ ok: false, status: 400, code: "invalid_input", fieldErrors: { rating: "Choose a score." } });
    const res = await POST(post(JSON.stringify({ rating: null })), ctx());
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input", fieldErrors: { rating: "Choose a score." } });

    submit.mockResolvedValueOnce({ ok: true, status: "submitted" });
    const ok = await POST(post(JSON.stringify({ rating: 4, wentWell: "Good", improve: "Timing" })), ctx());
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect(ok.headers.get("cache-control")).toBe("no-store");
  });

  it("passes only the form fields on; org, invite and team ids in the body are dropped", async () => {
    submit.mockResolvedValueOnce({ ok: true, status: "submitted" });
    await POST(
      post(JSON.stringify({ rating: 5, wentWell: "a", improve: "b", org_id: "x", inviteId: "y", hub_team_id: "z", pcoPersonId: "1" })),
      ctx(),
    );
    const draft = submit.mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(draft).sort()).toEqual(["improve", "issues", "personName", "personNote", "rating", "teamAnswers", "wentWell"]);
  });

  it("rate-limits per token hash (never the raw token) and returns 429", async () => {
    limit.mockResolvedValueOnce(
      NextResponse.json({ error: "x", code: "rate_limited" }, { status: 429, headers: { "Retry-After": "42" } }),
    );
    const res = await POST(post(JSON.stringify({ rating: 4 })), ctx());
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect((await res.json()).code).toBe("rate_limited");
    expect(limit).toHaveBeenCalledWith(expect.any(Request), "write", hashSundayFeedbackToken(TOKEN));
    expect(JSON.stringify(limit.mock.calls[0].slice(1))).not.toContain(TOKEN);
    expect(submit).not.toHaveBeenCalled();
  });

  it("a malformed token is limited per IP only (no token key)", async () => {
    submit.mockResolvedValueOnce({ ok: false, status: 404, code: "invalid_token" });
    const res = await POST(post("{}"), ctx("bad"));
    expect(res.status).toBe(404);
    expect(limit).toHaveBeenCalledWith(expect.any(Request), "write", undefined);
  });

  it("413s a body over the cap (by Content-Length) without parsing or submitting", async () => {
    const big = JSON.stringify({ wentWell: "x".repeat(SUBMIT_BODY_MAX_BYTES) });
    const res = await POST(post(big), ctx());
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe("payload_too_large");
    expect(submit).not.toHaveBeenCalled();
  });

  it("413s a streamed body that passes the cap without a Content-Length", async () => {
    const chunk = new TextEncoder().encode("x".repeat(8 * 1024));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent > SUBMIT_BODY_MAX_BYTES + chunk.length) return controller.close();
        sent += chunk.length;
        controller.enqueue(chunk);
      },
    });
    const req = new Request(`http://hub.test/api/missio/sunday-feedback/${TOKEN}`, {
      method: "POST",
      body: stream,
      // @ts-expect-error Node's fetch needs duplex for a stream body
      duplex: "half",
    });
    expect(req.headers.get("content-length")).toBeNull();
    const res = await POST(req, ctx());
    expect(res.status).toBe(413);
    expect(submit).not.toHaveBeenCalled();
    expect(sent).toBeLessThanOrEqual(SUBMIT_BODY_MAX_BYTES + 2 * chunk.length);
  });

  it("accepts a body exactly at the cap", async () => {
    submit.mockResolvedValueOnce({ ok: false, status: 400, code: "invalid_input", fieldErrors: {} });
    const prefix = '{"wentWell":"';
    const suffix = '"}';
    const exact = prefix + "x".repeat(SUBMIT_BODY_MAX_BYTES - prefix.length - suffix.length) + suffix;
    expect(new TextEncoder().encode(exact).length).toBe(SUBMIT_BODY_MAX_BYTES);
    const res = await POST(post(exact), ctx());
    expect(res.status).toBe(400);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("treats unparseable JSON as an empty form", async () => {
    submit.mockResolvedValueOnce({ ok: false, status: 400, code: "invalid_input", fieldErrors: { rating: "Choose a score." } });
    const res = await POST(post("{not json"), ctx());
    expect(res.status).toBe(400);
    expect(submit.mock.calls[0][1]).toMatchObject({ rating: null, wentWell: "" });
  });
});
