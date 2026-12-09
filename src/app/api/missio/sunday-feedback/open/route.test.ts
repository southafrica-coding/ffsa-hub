import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));
const submit = vi.fn();
const limit = vi.fn();
vi.mock("@/lib/missio/sunday-feedback/open-link/submit", () => ({ submitOpenLinkFeedback: (...a: unknown[]) => submit(...a) }));
vi.mock("@/lib/missio/sunday-feedback/open-link/limit", () => ({ openLinkLimit: (...a: unknown[]) => limit(...a) }));

import { OPEN_BODY_MAX_BYTES } from "@/lib/missio/sunday-feedback/open-link/validate";
import { POST } from "./route";

const post = (body: BodyInit | null, headers: Record<string, string> = { "content-type": "application/json" }) =>
  new Request("http://hub.test/api/missio/sunday-feedback/open", { method: "POST", headers, body });
const valid = { sunday: "2026-11-29", teamKind: "host", name: "Sipho", overall: 5, details: "ok" };

describe("POST /api/missio/sunday-feedback/open", () => {
  beforeEach(() => {
    submit.mockReset();
    limit.mockReset().mockResolvedValue(null);
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
  });

  it("flag off: a plain 404 with no body and no code (nothing that fingerprints the route), before the limiter, the body or submit", async () => {
    for (const value of [undefined, "1", "TRUE", "false"]) {
      if (value === undefined) vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "");
      else vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", value);
      const res = await POST(post(JSON.stringify(valid)));
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
      expect(res.headers.get("content-type")).toBeNull();
    }
    expect(limit).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it("stays off when only the WhatsApp flags are on", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "");
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_ENABLED", "true");
    vi.stubEnv("PCO_SUNDAYS_ENABLED", "true");
    expect((await POST(post(JSON.stringify(valid)))).status).toBe(404);
    expect(submit).not.toHaveBeenCalled();
  });

  it("returns the limiter's 429 before reading the body or saving", async () => {
    limit.mockResolvedValueOnce(NextResponse.json({ code: "rate_limited" }, { status: 429, headers: { "Retry-After": "42" } }));
    const res = await POST(post(JSON.stringify(valid)));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(submit).not.toHaveBeenCalled();
  });

  it("refuses a body over 16 KiB with 413, declared or streamed", async () => {
    const big = JSON.stringify({ ...valid, details: "x".repeat(OPEN_BODY_MAX_BYTES) });
    const declared = await POST(post(big, { "content-type": "application/json", "content-length": String(big.length) }));
    expect(declared.status).toBe(413);
    const streamed = await POST(post(big));
    expect(streamed.status).toBe(413);
    expect((await streamed.json()).code).toBe("payload_too_large");
    expect(submit).not.toHaveBeenCalled();
  });

  it("passes only the form fields to submit; extra keys (org, source, ids) are dropped", async () => {
    submit.mockResolvedValueOnce({ ok: true, status: "submitted" });
    const res = await POST(post(JSON.stringify({ ...valid, orgId: "x", source: "invite", invite_id: "y", teamAnswers: { evil: 1 } })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    const arg = submit.mock.calls[0]![0] as { sunday: string; draft: Record<string, unknown> };
    expect(arg.sunday).toBe("2026-11-29");
    expect(Object.keys(arg.draft).sort()).toEqual(["details", "name", "overall", "teamKind", "website"]);
  });

  it("maps submit errors by code, with our own copy", async () => {
    submit.mockResolvedValueOnce({ ok: false, status: 400, code: "invalid_input", fieldErrors: { name: "Please add your name." } });
    const res = await POST(post(JSON.stringify({})));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_input", error: "A few things to fix before sending.", fieldErrors: { name: "Please add your name." } });
    submit.mockResolvedValueOnce({ ok: false, status: 503, code: "unavailable" });
    expect((await POST(post("not json"))).status).toBe(503);
  });
});
