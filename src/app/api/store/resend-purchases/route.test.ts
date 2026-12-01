import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

const createUser = vi.hoisted(() => vi.fn(async () => ({ data: { user: { id: "auth-1" } }, error: null })));
const generateLink = vi.hoisted(() =>
  vi.fn(async () => ({ data: { properties: { hashed_token: "token-abc" } }, error: null }))
);
const sendStoreEmail = vi.hoisted(() => vi.fn(async (_email: { html: string; text?: string; subject: string; to: string; category: string }) => ({ ok: true as const })));
const listPaidOrdersByEmail = vi.hoisted(() => vi.fn());
const listEntitlementsFor = vi.hoisted(() => vi.fn());
const limiterNow = vi.hoisted(() => ({ now: () => Date.UTC(2026, 10, 30, 10) }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ auth: { admin: { createUser, generateLink } } }),
}));
vi.mock("@/lib/store/db", () => ({ storeAdminClient: () => ({}) }));
vi.mock("@/services/store", () => ({ listPaidOrdersByEmail, listEntitlementsFor }));
vi.mock("@/lib/store/emails", async (orig) => {
  const real = await orig<typeof import("@/lib/store/emails")>();
  return { ...real, sendStoreEmail };
});
vi.mock("@/lib/rate-limit", async (orig) => {
  const real = await orig<typeof import("@/lib/rate-limit")>();
  const limiter = new real.InMemoryRateLimiter(() => limiterNow.now());
  return { ...real, getRateLimiter: () => limiter };
});

import { POST } from "./route";
import { makeBuyerSignInLink } from "@/lib/store/sign-in";

const PRODUCT_ID = "3f00ea86-a269-4bd5-ae9d-fec6f91a01a6";
const EMAIL = "buyer@example.org";

function request(email: string) {
  return new Request("https://hub.test/api/store/resend-purchases", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "7.7.7.7" },
    body: JSON.stringify({ email }),
  });
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hub.test");
  createUser.mockClear();
  generateLink.mockClear();
  sendStoreEmail.mockClear();
  listPaidOrdersByEmail.mockReset();
  listEntitlementsFor.mockReset();
  limiterNow.now = () => Date.UTC(2026, 10, 30, 10);
  listPaidOrdersByEmail.mockResolvedValue({
    data: [
      {
        reference: "ST-YEREVW",
        store_order_items: [
          { title: "Year-End Review 2026", variant_label: null, quantity: 1, purpose: "self", product_id: PRODUCT_ID },
        ],
      },
    ],
  });
  listEntitlementsFor.mockResolvedValue({
    data: [
      {
        product_id: PRODUCT_ID,
        includes_pdf: true,
        starts_at: "2026-11-01T00:00:00Z",
        expires_at: null,
        revoked_at: null,
      },
    ],
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("POST /api/store/resend-purchases", () => {
  it("passes the library deep link through makeBuyerSignInLink (the route does not drop next)", async () => {
    // The real route wrapper and the real makeBuyerSignInLink run. We only
    // stub the Supabase auth admin, the order/entitlement reads, and the sender.
    const expected = await makeBuyerSignInLink(EMAIL, `/store/library/${PRODUCT_ID}`);
    generateLink.mockClear();
    createUser.mockClear();

    const res = await POST(request(EMAIL));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });

    expect(generateLink).toHaveBeenCalledTimes(1);
    expect(sendStoreEmail).toHaveBeenCalledTimes(1);
    const mail = sendStoreEmail.mock.calls[0][0];
    expect(expected).toContain("token_hash=token-abc");
    expect(expected).toContain(`next=${encodeURIComponent(`/store/library/${PRODUCT_ID}`)}`);
    // HTML encodes & in the query string; the text part keeps the raw URL.
    expect(mail.html).toContain(expected!.replaceAll("&", "&amp;"));
    expect(mail.html).toContain("Open your year-end review");
    expect(mail.text).toContain(expected!);
  });

  it("makeBuyerSignInLink itself puts next on the confirm URL", async () => {
    const url = await makeBuyerSignInLink(EMAIL, "/store/library/prod-review");
    expect(url).toBe(
      "https://hub.test/store/auth/confirm?token_hash=token-abc&type=magiclink&next=%2Fstore%2Flibrary%2Fprod-review"
    );
  });
});
