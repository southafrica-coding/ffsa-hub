import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDb, storeRpcs, type MemoryDb } from "../testing/memory-db";
import { catalogue, IDS } from "../testing/fixtures";
import { emailPdfPath } from "../signing";
import { PDF_DOWNLOADS_USED_UP } from "../entitlements";

vi.mock("server-only", () => ({}));

// Email PDF links: no sign-in. A valid HMAC counts one of the 3 slots
// and redirects the same way as the signed-in library route.

let db: MemoryDb;
let storageMode: "ok" | "fail" = "ok";
let signs = 0;

const storage = {
  from: () => ({
    createSignedUrl: async () => {
      await new Promise((r) => setTimeout(r, 1));
      if (storageMode === "fail") return { data: null, error: { message: "not found" } };
      signs++;
      return { data: { signedUrl: `https://storage.test/pdf/clean/asset-1.pdf?token=${signs}` }, error: null };
    },
    download: async () => ({ data: null, error: { message: "missing" } }),
    upload: async () => ({ data: null, error: { message: "nope" } }),
  }),
};

vi.mock("@/lib/store/db", () => ({ storeAdminClient: () => ({ ...db.client, storage }) }));

const BUYER = { id: "buyer-1", email: "reader@example.org" };
const KEY = "local-test-secret-0123456789";
// Links are minted at the current time (not a fixed date) so the "valid link"
// tests stay valid: the link lives 7 days, so a hard-coded date makes them
// return 410 once that week has passed. The expiry test mints its own link
// 8 days in the past.
const T0 = Date.now();

const ent = (id: string, created_at: string, extra: Record<string, unknown> = {}) => ({
  id,
  product_id: IDS.bundle,
  email: BUYER.email,
  user_id: BUYER.id,
  source: "purchase",
  order_item_id: null,
  code_id: null,
  includes_pdf: true,
  pdf_downloads_used: 0,
  starts_at: "2026-01-01T00:00:00Z",
  expires_at: null,
  revoked_at: null,
  created_at,
  ...extra,
});

function seed(entitlements: Record<string, unknown>[]) {
  db = createMemoryDb(
    {
      store_products: catalogue.products,
      store_variants: catalogue.variants,
      store_assets: [{ id: "asset-1", product_id: IDS.bundle, is_active: true, status: "ready" }],
      store_asset_pages: [{ id: "p1", asset_id: "asset-1", page_no: 1, width: 600, height: 800, path: "pages/asset-1/1.webp" }],
      store_entitlements: entitlements,
    },
    { rpc: storeRpcs }
  );
}

async function hit(url: string) {
  const { GET } = await import("@/app/(public)/store/pdf/route");
  return GET(new Request(url));
}

function validUrl(over: { email?: string; productId?: string; now?: number } = {}) {
  return `https://hub.test${emailPdfPath({ productId: over.productId ?? IDS.bundle, email: over.email ?? BUYER.email }, { now: over.now ?? T0, key: KEY })}`;
}

const used = (id: string) => db.table("store_entitlements").find((r) => r.id === id)!.pdf_downloads_used;

beforeEach(() => {
  storageMode = "ok";
  signs = 0;
  vi.stubEnv("STORE_SIGNING_SECRET", KEY);
});

describe("email PDF download link /store/pdf", () => {
  it("a valid signed link does not need sign-in, takes one slot, and redirects", async () => {
    seed([ent("ent-1", "2026-02-01T00:00:00Z")]);
    const res = await hit(validUrl());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/^https:\/\/storage\.test\/pdf\/clean\/asset-1\.pdf\?token=/);
    expect(used("ent-1")).toBe(1);
    expect(signs).toBe(1);
  });

  it("the 4th landing is a friendly page with a sign-in link, and does not increment or issue a URL", async () => {
    seed([ent("ent-1", "2026-02-01T00:00:00Z", { pdf_downloads_used: 3 })]);
    const res = await hit(validUrl());
    expect(res.status).toBe(403);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    const html = await res.text();
    expect(html).toContain("You've used all 3 downloads");
    expect(html).toContain(PDF_DOWNLOADS_USED_UP.split(" You can")[0] === "You've used all 3 downloads for this purchase." ? "You've used all 3" : "You've used all 3");
    expect(html).toContain("Sign in to My Library");
    expect(html).toContain('href="/store/library"');
    expect(used("ent-1")).toBe(3);
    expect(signs).toBe(0);
  });

  it("an expired link shows a friendly page and does not take a slot", async () => {
    seed([ent("ent-1", "2026-02-01T00:00:00Z")]);
    const url = emailPdfPath({ productId: IDS.bundle, email: BUYER.email }, { now: T0, key: KEY });
    // verifyEmailPdfQuery uses Date.now() in the route, so we can't pass now.
    // Build a link that already expired relative to Date.now() by using a past `now`.
    const expired = `https://hub.test${emailPdfPath({ productId: IDS.bundle, email: BUYER.email }, { now: Date.now() - (8 * 24 * 60 * 60 * 1000), key: KEY })}`;
    void url;
    const res = await hit(expired);
    expect(res.status).toBe(410);
    const html = await res.text();
    expect(html).toContain("This download link has expired");
    expect(html).toContain("7 days");
    expect(html).toContain("Sign in to My Library");
    expect(used("ent-1")).toBe(0);
    expect(signs).toBe(0);
  });

  it("a forged or malformed link shows a friendly page and does not take a slot", async () => {
    seed([ent("ent-1", "2026-02-01T00:00:00Z")]);
    const q = new URL(validUrl());
    q.searchParams.set("v", "someone@example.org");
    const forged = await hit(q.toString());
    expect(forged.status).toBe(403);
    expect(await forged.text()).toContain("This download link isn't valid");
    expect(used("ent-1")).toBe(0);

    const malformed = await hit("https://hub.test/store/pdf?p=nope");
    expect(malformed.status).toBe(403);
    const malformedHtml = await malformed.text();
    expect(malformedHtml).toContain("This download link isn't valid");
    expect(malformedHtml).toContain("Sign in to My Library");
    expect(signs).toBe(0);
  });

  it("a valid signature for an email with no entitlement looks the same as a forged link", async () => {
    seed([ent("ent-1", "2026-02-01T00:00:00Z")]);
    const res = await hit(validUrl({ email: "other@example.org" }));
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("This download link isn't valid");
    expect(used("ent-1")).toBe(0);
    expect(signs).toBe(0);
  });

  it("a PDF that can't be prepared gives the download back and explains it on the page", async () => {
    seed([ent("ent-1", "2026-02-01T00:00:00Z", { pdf_downloads_used: 2 })]);
    storageMode = "fail";
    const res = await hit(validUrl());
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("We couldn't prepare the PDF");
    expect(used("ent-1")).toBe(2);
    storageMode = "ok";
    expect((await hit(validUrl())).status).toBe(303);
    expect(used("ent-1")).toBe(3);
  });
});
