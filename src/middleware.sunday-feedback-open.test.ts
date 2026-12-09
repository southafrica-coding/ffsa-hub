import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakeSupabase } from "@/lib/testing/fake-supabase";

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [] }) });
    fake.client.auth = {
      async getSession() { return { data: { session: null }, error: null }; },
      async getUser() { return { data: { user: null }, error: { message: "no" } }; },
    };
    return fake.client;
  },
}));

import { middleware } from "@/middleware";

const HEADER = "x-missio-public-path";
const req = (path: string, headers: Record<string, string> = {}) => new NextRequest(new URL(path, "https://hub.test"), { headers });
function forwarded(res: Response): string | null {
  const overridden = (res.headers.get("x-middleware-override-headers") ?? "").split(",").map((h) => h.trim());
  return overridden.includes(HEADER) ? res.headers.get(`x-middleware-request-${HEADER}`) : null;
}

describe("middleware: open Sunday feedback link", () => {
  beforeEach(() => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "");
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_ENABLED", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("is public (no login redirect) and gets the public-frame header only while the open flag is on", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
    const res = await middleware(req("/missio/sunday-feedback/open?sunday=2026-11-29", { [HEADER]: "spoofed" }));
    expect(res.headers.get("location")).toBeNull();
    expect(forwarded(res)).toBe("sunday-feedback");
    const api = await middleware(req("/api/missio/sunday-feedback/open"));
    expect(api.headers.get("location")).toBeNull();
    expect(api.status).not.toBe(401);
  });

  it("does not set the header when the open flag is off, even with the WhatsApp flag on", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_ENABLED", "true");
    const res = await middleware(req("/missio/sunday-feedback/open?sunday=2026-11-29", { [HEADER]: "sunday-feedback" }));
    expect(forwarded(res)).toBeNull();
  });

  it("the open flag does not switch on the personal-link form header", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
    const res = await middleware(req(`/missio/sunday-feedback/${"k".repeat(43)}`));
    expect(forwarded(res)).toBeNull();
  });

  it("other /missio pages never get the header", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
    const res = await middleware(req("/missio/people", { [HEADER]: "sunday-feedback" }));
    expect(forwarded(res)).toBeNull();
  });
});
