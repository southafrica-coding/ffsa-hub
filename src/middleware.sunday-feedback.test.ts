import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakeSupabase, filterValue } from "@/lib/testing/fake-supabase";

// x-missio-public-path makes the Missio layout drop its access frame. Only
// middleware may set it, and only on the Sunday feedback form page while
// the feature is on. A client-sent copy must never reach the app.

let feedbackOn = false;
vi.mock("@/lib/missio/sunday-feedback/flags", () => ({ missioSundayFeedbackEnabled: () => feedbackOn }));

let signedIn = true;
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => {
    const fake = createFakeSupabase({
      resolve: (q) => (q.table === "users" ? { data: { is_active: filterValue(q, "eq", "id") === "u1" } } : { data: [] }),
    });
    fake.client.auth = {
      async getSession() {
        return { data: { session: signedIn ? { access_token: "jwt" } : null }, error: null };
      },
      async getUser() {
        return signedIn ? { data: { user: { id: "u1" } }, error: null } : { data: { user: null }, error: { message: "no" } };
      },
    };
    return fake.client;
  },
}));

import { middleware } from "@/middleware";

const HEADER = "x-missio-public-path";
const TOKEN = "k".repeat(43);
const req = (path: string, headers: Record<string, string> = {}) => new NextRequest(new URL(path, "https://hub.test"), { headers });

/** What the app would see for the header after middleware (Next's request-override headers). */
function forwarded(res: Response): string | null {
  const overridden = (res.headers.get("x-middleware-override-headers") ?? "").split(",").map((h) => h.trim());
  if (!overridden.includes(HEADER)) return null;
  return res.headers.get(`x-middleware-request-${HEADER}`);
}

function overridesHeaders(res: Response): boolean {
  return res.headers.has("x-middleware-override-headers");
}

describe("middleware: x-missio-public-path", () => {
  beforeEach(() => {
    feedbackOn = false;
    signedIn = true;
  });

  it("strips a spoofed header on other /missio pages (signed in)", async () => {
    for (const path of ["/missio", "/missio/people", "/missio/sundays", "/missio/sunday-feedback-x/abc"]) {
      const res = await middleware(req(path, { [HEADER]: "sunday-feedback" }));
      expect(res.headers.get("location")).toBeNull();
      expect(overridesHeaders(res)).toBe(true);
      expect(forwarded(res)).toBeNull();
    }
  });

  it("strips it on other /missio pages with the feature on too", async () => {
    feedbackOn = true;
    const res = await middleware(req("/missio/people", { [HEADER]: "sunday-feedback" }));
    expect(forwarded(res)).toBeNull();
  });

  it("strips it on the token path while the feature is off", async () => {
    const res = await middleware(req(`/missio/sunday-feedback/${TOKEN}`, { [HEADER]: "sunday-feedback" }));
    expect(res.headers.get("location")).toBeNull();
    expect(forwarded(res)).toBeNull();
  });

  it("strips it on the public submit API and on deeper paths under the form", async () => {
    feedbackOn = true;
    for (const path of [`/api/missio/sunday-feedback/${TOKEN}`, `/missio/sunday-feedback/${TOKEN}/extra`, "/missio/sunday-feedback"]) {
      const res = await middleware(req(path, { [HEADER]: "sunday-feedback" }));
      expect(forwarded(res)).toBeNull();
    }
  });

  it("sets it only on the form page while the feature is on, whatever the client sent", async () => {
    feedbackOn = true;
    for (const sent of [{}, { [HEADER]: "something-else" }] as Array<Record<string, string>>) {
      const res = await middleware(req(`/missio/sunday-feedback/${TOKEN}`, sent));
      expect(forwarded(res)).toBe("sunday-feedback");
    }
  });

  it("the form page and submit API stay public (no login redirect)", async () => {
    signedIn = false;
    for (const path of [`/missio/sunday-feedback/${TOKEN}`, `/api/missio/sunday-feedback/${TOKEN}`]) {
      const res = await middleware(req(path));
      expect(res.headers.get("location")).toBeNull();
      expect(res.status).not.toBe(401);
    }
    const other = await middleware(req("/missio/people"));
    expect(new URL(other.headers.get("location")!).pathname).toBe("/login");
  });
});
