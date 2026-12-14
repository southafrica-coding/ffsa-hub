import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryDb, storeRpcs, storeTriggers, type MemoryDb } from "../testing/memory-db";
import { catalogue, IDS } from "../testing/fixtures";
import { thanksPath } from "../signing";
import { EFT_VERIFY_FROM, EFT_VERIFY_NOTIFY_TO, eftAutoSettledEmail } from "../emails";
import { isAwaitingEftVerification, isMissingColumnError } from "../eft-verify-shared";

vi.mock("server-only", () => ({}));

// EFT paid on proof (migration 519), end to end through the real routes on
// the in-memory database. Made-up products, example.org buyers, mocked
// email, storage and Xero: nothing here reaches a real service.
let db: MemoryDb;
let who: { id: string; email: string; email_confirmed_at?: string | null } | null = null;
let grants: string[] = [];
const uploads: string[] = [];

function requestClient() {
  const c = db.client;
  return {
    from: c.from,
    rpc: async (name: string, args: Record<string, unknown>) =>
      name === "has_permission" ? { data: !!who && grants.includes(String(args.required_permission)), error: null } : c.rpc(name, args),
    auth: { getUser: async () => ({ data: { user: who }, error: null }) },
  };
}
function adminClient() {
  return {
    ...db.client,
    storage: {
      from: () => ({
        upload: async (path: string) => (uploads.push(path), { data: { path }, error: null }),
        remove: async () => ({ data: null, error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage.test/${path}?sig=1` }, error: null }),
      }),
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => requestClient() }));
vi.mock("@/lib/store/db", () => ({ storeAdminClient: () => adminClient() }));
vi.mock("@/lib/store/sign-in", () => ({ makeBuyerSignInLink: async () => null }));
const sendTransactional = vi.hoisted(() => vi.fn(async (email: Record<string, unknown>) => ({ ok: true as const, id: `em-${String(email.to)}` })));
vi.mock("@/lib/email/send-transactional", () => ({ sendTransactional }));
const xero = vi.hoisted(() => ({
  createXeroInvoicePayment: vi.fn(async () => ({ ok: true as const, paymentId: "pay-1" })),
  createScheduledInvoice: vi.fn(),
  getXeroInvoiceForEmail: vi.fn(),
  markXeroInvoiceSent: vi.fn(),
  voidInvoice: vi.fn(),
}));
vi.mock("@/services/xero", () => xero);
vi.mock("@/lib/rate-limit", async (orig) => {
  const real = await orig<typeof import("@/lib/rate-limit")>();
  return { ...real, getRateLimiter: () => new real.InMemoryRateLimiter() };
});

const STAFF = { id: "staff-1", email: "media@example.org" };
const VIEWER = { id: "staff-2", email: "viewer@example.org" };
const BUYER = { id: "buyer-1", email: "buyer@example.org", email_confirmed_at: "2026-01-01T00:00:00Z" };
const ORDER = "22222222-2222-4222-8222-222222222222";
const ITEM = "33333333-3333-4333-8333-333333333333";
const GIFT_ITEM = "44444444-4444-4444-8444-444444444444";
const TEE_ITEM = "55555555-5555-4555-8555-555555555555";
const PACK_ITEM = "66666666-6666-4666-8666-666666666666";

function seed(opts: { missingColumns?: string[]; extraItems?: "gift" | "tee"; order?: Record<string, unknown> } = {}) {
  db = createMemoryDb(
    {
      users: [{ id: STAFF.id, is_active: true }, { id: VIEWER.id, is_active: true }],
      user_roles: [{ user_id: STAFF.id, roles: { name: "staff" } }, { user_id: VIEWER.id, roles: { name: "staff" } }],
      store_products: catalogue.products,
      store_variants: catalogue.variants,
    },
    {
      rpc: storeRpcs,
      triggers: storeTriggers,
      unique: { store_entitlements: [["order_item_id", "source"]] },
      ...(opts.missingColumns ? { missingColumns: { store_orders: opts.missingColumns } } : {}),
    }
  );
  const total = 15000 + (opts.extraItems === "gift" ? 15000 : opts.extraItems === "tee" ? 25000 : 0);
  db.table("store_orders").push({
    id: ORDER, reference: "ST-TEST01", buyer_email: BUYER.email, buyer_name: "Example Buyer", buyer_phone: null, buyer_user_id: null,
    status: "pending", payment_method: "eft", subtotal_cents: total, delivery_cents: 0, discount_cents: 0, coupon_id: null, total_cents: total,
    fulfilment_method: opts.extraItems === "tee" ? "collect" : "none", delivery_address: null, provider_payment_id: null, eft_proof_path: null,
    paid_at: null, marked_paid_by: null, created_at: "2026-12-14T08:00:00Z", xero_invoice_id: null, xero_payment_id: null,
    ...opts.order,
  });
  db.table("store_order_items").push({ id: ITEM, order_id: ORDER, product_id: IDS.review, variant_id: null, title: "Example Review", variant_label: null, quantity: 1, unit_price_cents: 15000, purpose: "self", gift_recipient_email: null, gift_message: null });
  if (opts.extraItems === "gift") db.table("store_order_items").push({ id: GIFT_ITEM, order_id: ORDER, product_id: IDS.review, variant_id: null, title: "Example Review", variant_label: null, quantity: 1, unit_price_cents: 15000, purpose: "gift", gift_recipient_email: "friend@example.org", gift_message: null });
  if (opts.extraItems === "tee") db.table("store_order_items").push({ id: TEE_ITEM, order_id: ORDER, product_id: IDS.tee, variant_id: IDS.teeM, title: "Example Tee", variant_label: "M", quantity: 1, unit_price_cents: 25000, purpose: "self", gift_recipient_email: null, gift_message: null });
}

function token() {
  return new URL(`https://hub.test${thanksPath(ORDER)}`).searchParams.get("t")!;
}
function proofRequest() {
  const form = new FormData();
  form.append("t", token());
  form.append("file", new File([new Uint8Array([37, 80, 68, 70])], "proof.pdf", { type: "application/pdf" }));
  return new Request("https://hub.test/x", { method: "POST", headers: { "x-forwarded-for": "8.8.8.8" }, body: form });
}
const params = { params: Promise.resolve({ id: ORDER }) };
const post = () => new Request("https://hub.test/x", { method: "POST" });
const upload = async () => (await import("@/app/api/store/orders/[id]/eft-proof/route")).POST(proofRequest(), params);
const confirm = async () => (await import("@/app/api/store/admin/orders/[id]/eft-verify/confirm/route")).POST(post(), params);
const revoke = async () => (await import("@/app/api/store/admin/orders/[id]/eft-verify/revoke/route")).POST(post(), params);
const markPaid = async () => (await import("@/app/api/store/admin/orders/[id]/mark-paid/route")).POST(post(), params);

const order = () => db.table("store_orders").find((o) => o.id === ORDER)!;
const sentTo = (to: string) => sendTransactional.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((e) => e.to === to);
const sentCategory = (cat: string) => sendTransactional.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((e) => e.category === cat);
const asStaff = () => { who = STAFF; grants = ["store.manage"]; };

beforeEach(() => {
  seed();
  who = null;
  grants = [];
  uploads.length = 0;
  sendTransactional.mockClear();
  sendTransactional.mockImplementation(async (email: Record<string, unknown>) => ({ ok: true as const, id: `em-${String(email.to)}` }));
  Object.values(xero).forEach((f) => f.mockClear());
  vi.stubEnv("STORE_EMAILS_ENABLED", "1");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://hub.test");
  vi.stubEnv("STORE_MEDIA_NOTIFY_EMAIL", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("auto-settle when the buyer uploads EFT proof", () => {
  it("grants access, emails the buyer once and media@ once, and flags the order for verification", async () => {
    const res = await upload();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, settled: true });
    expect(order()).toMatchObject({ status: "paid", marked_paid_by: null });
    expect(order().eft_proof_path).toMatch(/^eft\/2222.*\.pdf$/);
    expect(order().eft_auto_settled_at).toEqual(expect.any(String));
    expect(isAwaitingEftVerification(order() as never)).toBe(true);
    expect(db.table("store_entitlements")).toEqual([expect.objectContaining({ email: BUYER.email, product_id: IDS.review, source: "purchase", order_item_id: ITEM })]);
    expect(sentTo(BUYER.email)).toHaveLength(1);
    expect(sentTo(BUYER.email)[0].category).toBe("store_order_confirmation");
    const media = sentTo(EFT_VERIFY_NOTIFY_TO);
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({ category: "store_eft_to_verify", fromName: "Fire & Fragrance SA", fromEmail: "noreply@ffsahub.com", sourceType: "store_order", sourceId: ORDER });
    const html = String(media[0].html);
    expect(String(media[0].subject)).toBe("Store: ST-TEST01 paid on proof · check the bank · Example Buyer");
    for (const s of ["ST-TEST01", "Example Buyer", BUYER.email, "R", "150", `https://hub.test/api/store/admin/orders/${ORDER}/eft-proof`, "https://hub.test/store/admin/eft-to-verify", `https://hub.test/store/admin/orders/${ORDER}`]) expect(html).toContain(s);
    expect(html).not.toContain("storage.test"); // no signed storage URL in an email
  });

  it("a second upload is refused and grants or emails nothing more", async () => {
    expect((await upload()).status).toBe(200);
    const again = await upload();
    expect(again.status).toBe(409);
    expect(db.table("store_entitlements")).toHaveLength(1);
    expect(sentTo(BUYER.email)).toHaveLength(1);
    expect(sentTo(EFT_VERIFY_NOTIFY_TO)).toHaveLength(1);
  });

  it("concurrent settles (two uploads racing, or a retry) give one grant and one of each email", async () => {
    const { autoSettleEftOnProof } = await import("../fulfil");
    order().eft_proof_path = "eft/x/proof.pdf";
    const outcomes = await Promise.all([autoSettleEftOnProof(adminClient(), ORDER), autoSettleEftOnProof(adminClient(), ORDER), autoSettleEftOnProof(adminClient(), ORDER)]);
    expect(outcomes.sort()).toEqual(["already", "already", "settled"]);
    expect(db.table("store_entitlements")).toHaveLength(1);
    expect(sentTo(BUYER.email)).toHaveLength(1);
    expect(sentTo(EFT_VERIFY_NOTIFY_TO)).toHaveLength(1);
  });

  it("racing Mark paid: whoever wins, the order is settled once", async () => {
    const { autoSettleEftOnProof } = await import("../fulfil");
    order().eft_proof_path = "eft/x/proof.pdf";
    asStaff();
    const [auto, manual] = await Promise.all([autoSettleEftOnProof(adminClient(), ORDER), markPaid()]);
    expect(db.table("store_entitlements")).toHaveLength(1);
    expect(sentTo(BUYER.email)).toHaveLength(1);
    const manualOut = await manual.json();
    expect([auto, manualOut.outcome].sort()).toEqual(["already", "settled"]);
  });

  it("never auto-settles an order without proof, a card order, or one that isn't pending", async () => {
    const { autoSettleEftOnProof } = await import("../fulfil");
    expect(await autoSettleEftOnProof(adminClient(), ORDER)).toBe("already"); // no proof
    order().eft_proof_path = "eft/x/proof.pdf";
    order().payment_method = "payfast";
    expect(await autoSettleEftOnProof(adminClient(), ORDER)).toBe("already");
    expect(order().status).toBe("pending");
    expect(db.table("store_entitlements")).toHaveLength(0);
    expect(sendTransactional).not.toHaveBeenCalled();
  });

  it("before migration 519: the proof is saved and the order stays pending, no grant, no email; Mark paid still works", async () => {
    seed({ missingColumns: ["eft_auto_settled_at", "eft_verified_at", "eft_verified_by", "eft_revoked_at", "eft_revoked_by"] });
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const res = await upload();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, settled: false });
    expect(order()).toMatchObject({ status: "pending" });
    expect(order().eft_proof_path).toBeTruthy();
    expect(db.table("store_entitlements")).toHaveLength(0);
    expect(sendTransactional).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(expect.stringContaining("migration 519"), ORDER);
    asStaff();
    expect((await (await markPaid()).json()).outcome).toBe("settled");
    expect(db.table("store_entitlements")).toHaveLength(1);
  });

  it("a failed media notice is logged and doesn't undo the settle", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    sendTransactional.mockImplementation(async (email: Record<string, unknown>) =>
      email.to === EFT_VERIFY_NOTIFY_TO ? ({ ok: false, error: "resend down", suppressed: false } as never) : ({ ok: true as const, id: "x" } as never)
    );
    const res = await upload();
    expect(await res.json()).toEqual({ ok: true, settled: true });
    expect(order().status).toBe("paid");
    expect(db.table("store_entitlements")).toHaveLength(1);
    expect(sentTo(BUYER.email)).toHaveLength(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("EFT-to-verify notice not sent"), ORDER, "resend down");
  });

  it("a media notice that throws is logged too", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    sendTransactional.mockImplementation(async (email: Record<string, unknown>) => {
      if (email.to === EFT_VERIFY_NOTIFY_TO) throw new Error("boom");
      return { ok: true as const, id: "x" } as never;
    });
    const res = await upload();
    expect(await res.json()).toEqual({ ok: true, settled: true });
    expect(db.table("store_entitlements")).toHaveLength(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("EFT-to-verify notice failed"), ORDER, "boom");
  });

  it("media@ gets only the EFT-to-verify email; other notify addresses still get the paid notice", async () => {
    vi.stubEnv("STORE_MEDIA_NOTIFY_EMAIL", "media@ffsouthafrica.com, ops@example.org");
    await upload();
    expect(sentTo("media@ffsouthafrica.com").map((e) => e.category)).toEqual(["store_eft_to_verify"]);
    expect(sentTo("ops@example.org").map((e) => e.category)).toEqual(["store_media_notice"]);
  });

  it("makes no Xero call at auto-settle, even with invoicing and the EFT account switched on", async () => {
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    vi.stubEnv("STORE_XERO_EFT_ACCOUNT_CODE", "8000");
    order().xero_invoice_id = "inv-1";
    await upload();
    expect(order().status).toBe("paid");
    for (const f of Object.values(xero)) expect(f).not.toHaveBeenCalled();
    expect(order().xero_payment_id).toBeNull();
  });
});

describe("Confirm received", () => {
  it("staff only: 401 signed out, 403 for a buyer or view-only staff", async () => {
    await upload();
    who = null;
    expect((await confirm()).status).toBe(401);
    who = BUYER;
    grants = ["store.manage"];
    expect((await confirm()).status).toBe(403);
    who = VIEWER;
    grants = ["store.view"];
    expect((await confirm()).status).toBe(403);
    expect(order().eft_verified_at ?? null).toBeNull();
  });

  it("marks it verified once; with Xero off it records no payment (as Mark paid today)", async () => {
    await upload();
    asStaff();
    const res = await confirm();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, outcome: "confirmed", xero: "off" });
    expect(order()).toMatchObject({ status: "paid", eft_verified_by: STAFF.id });
    expect(isAwaitingEftVerification(order() as never)).toBe(false);
    expect((await (await confirm()).json()).outcome).toBe("already");
    expect(xero.createXeroInvoicePayment).not.toHaveBeenCalled();
  });

  it("invoicing on but no EFT account code: skipped, Finance reconciles from the bank feed", async () => {
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    order().xero_invoice_id = "inv-1";
    await upload();
    asStaff();
    expect(await (await confirm()).json()).toMatchObject({ outcome: "confirmed", xero: "skipped" });
    expect(xero.createXeroInvoicePayment).not.toHaveBeenCalled();
  });

  it("with STORE_XERO_EFT_ACCOUNT_CODE it records the Xero payment against the checkout invoice, once", async () => {
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    vi.stubEnv("STORE_XERO_EFT_ACCOUNT_CODE", "8000");
    order().xero_invoice_id = "inv-1";
    await upload();
    asStaff();
    expect(await (await confirm()).json()).toMatchObject({ outcome: "confirmed", xero: "recorded" });
    expect(xero.createXeroInvoicePayment).toHaveBeenCalledTimes(1);
    expect(xero.createXeroInvoicePayment).toHaveBeenCalledWith(expect.anything(), "za", expect.objectContaining({ invoiceId: "inv-1", accountCode: "8000", amount: 150, reference: "ST-TEST01 EFT" }));
    expect(order().xero_payment_id).toBe("pay-1");
    await confirm();
    const { recordEftXeroPayment } = await import("../eft-verify");
    expect(await recordEftXeroPayment(adminClient(), ORDER)).toMatchObject({ outcome: "skipped", reason: "payment already recorded" });
    expect(xero.createXeroInvoicePayment).toHaveBeenCalledTimes(1);
  });

  it("a Xero failure keeps the order verified and notes the error", async () => {
    vi.stubEnv("STORE_XERO_INVOICES_ENABLED", "1");
    vi.stubEnv("STORE_XERO_EFT_ACCOUNT_CODE", "8000");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    xero.createXeroInvoicePayment.mockResolvedValueOnce({ ok: false, error: "Xero down" } as never);
    order().xero_invoice_id = "inv-1";
    await upload();
    asStaff();
    expect(await (await confirm()).json()).toMatchObject({ outcome: "confirmed", xero: "error" });
    expect(order().eft_verified_at).toEqual(expect.any(String));
    expect(order().invoice_error).toContain("Xero down");
  });

  it("refuses an order Media marked paid by hand (nothing to verify) and a pending one", async () => {
    asStaff();
    expect((await confirm()).status).toBe(409); // pending
    await markPaid();
    expect((await confirm()).status).toBe(409);
  });

  it("before migration 519 it answers 503 and changes nothing", async () => {
    seed({ missingColumns: ["eft_auto_settled_at", "eft_verified_at", "eft_verified_by", "eft_revoked_at", "eft_revoked_by"] });
    asStaff();
    expect((await confirm()).status).toBe(503);
    expect((await revoke()).status).toBe(503);
  });
});

describe("Revoke", () => {
  it("staff only: 401 signed out, 403 for a buyer or view-only staff", async () => {
    await upload();
    who = null;
    expect((await revoke()).status).toBe(401);
    who = BUYER;
    grants = ["store.manage"];
    expect((await revoke()).status).toBe(403);
    who = VIEWER;
    grants = ["store.view"];
    expect((await revoke()).status).toBe(403);
    expect(order().status).toBe("paid");
    expect(db.table("store_entitlements")).toHaveLength(1);
  });

  it("removes only the buyer's access, keeps a redeemed code, deletes an unused one, and marks the order unpaid; twice is safe", async () => {
    seed({ extraItems: "gift" });
    await upload();
    expect(db.table("store_codes")).toHaveLength(1);
    const gift = db.table("store_codes")[0];
    gift.redeemed_at = "2026-12-14T09:10:00Z";
    gift.redeemed_email = "friend@example.org";
    db.table("store_entitlements").push({ id: "ent-gift", product_id: IDS.review, email: "friend@example.org", user_id: null, source: "code", order_item_id: null, code_id: gift.id, includes_pdf: false, revoked_at: null });
    db.table("store_codes").push({ id: "code-unused", code: "ABCD-EFGH-JKMN", kind: "pack", product_id: IDS.review, order_item_id: GIFT_ITEM, recipient_email: null, includes_pdf: false, redeemed_at: null, redeemed_email: null });
    asStaff();
    const res = await revoke();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: "revoked", removed: { entitlements: 1, codeEntitlements: 0, codes: 1, fulfilment: false } });
    expect(db.table("store_entitlements").filter((e) => e.source === "purchase")).toHaveLength(0);
    const kept = db.table("store_entitlements").find((e) => e.id === "ent-gift");
    expect(kept?.revoked_at ?? null).toBeNull();
    expect(kept?.code_id).toBe(gift.id);
    expect(db.table("store_codes").map((c) => c.id)).toEqual([gift.id]);
    expect(order()).toMatchObject({ status: "pending", paid_at: null, marked_paid_by: null, eft_revoked_by: STAFF.id });
    expect(isAwaitingEftVerification(order() as never)).toBe(false);

    const again = await revoke();
    expect(again.status).toBe(200);
    expect((await again.json()).outcome).toBe("already");
    expect(order().status).toBe("pending");
    // Revoked orders can't be confirmed, and re-uploading proof doesn't re-settle.
    expect((await confirm()).status).toBe(409);
    expect((await upload()).status).toBe(409);
    expect(db.table("store_entitlements").filter((e) => e.source === "purchase")).toHaveLength(0);
    expect(db.table("store_entitlements").find((e) => e.id === "ent-gift")?.revoked_at ?? null).toBeNull();
    expect(db.table("store_codes")).toHaveLength(1);
  });

  it("removes an unpacked fulfilment; if the money turns up later, Mark paid grants again", async () => {
    seed({ extraItems: "tee" });
    await upload();
    expect(db.table("store_fulfilments")).toHaveLength(1);
    asStaff();
    expect((await (await revoke()).json()).removed).toMatchObject({ entitlements: 1, fulfilment: true });
    expect(db.table("store_fulfilments")).toHaveLength(0);
    sendTransactional.mockClear();
    expect((await (await markPaid()).json()).outcome).toBe("settled");
    expect(order()).toMatchObject({ status: "paid", marked_paid_by: STAFF.id });
    expect(db.table("store_entitlements").filter((e) => e.source === "purchase")).toHaveLength(1);
    expect(db.table("store_fulfilments")).toHaveLength(1);
    expect(isAwaitingEftVerification(order() as never)).toBe(false);
    expect(sentCategory("store_eft_to_verify")).toHaveLength(0);
  });

  it("won't revoke once the parcel has gone out", async () => {
    seed({ extraItems: "tee" });
    await upload();
    db.table("store_fulfilments")[0].status = "ready_to_collect";
    asStaff();
    const res = await revoke();
    expect(res.status).toBe(409);
    expect(order().status).toBe("paid");
    expect(order().eft_revoked_at ?? null).toBeNull();
    expect(db.table("store_entitlements")).toHaveLength(1);
  });

  it("a revoke that stopped part-way stays reachable and finishes when pressed again", async () => {
    await upload();
    order().eft_revoked_at = "2026-12-14T09:00:00Z"; // claimed, access not yet removed
    order().eft_revoked_by = STAFF.id;
    expect(order().status).toBe("paid");
    expect(isAwaitingEftVerification(order() as never)).toBe(true);
    asStaff();
    expect((await (await revoke()).json()).outcome).toBe("revoked");
    expect(order().status).toBe("pending");
    expect(db.table("store_entitlements")).toHaveLength(0);
  });

  it("Confirm and Revoke racing: only one of them happens", async () => {
    await upload();
    asStaff();
    const [c, r] = await Promise.all([confirm(), revoke()]);
    const outs = [(await c.json()).outcome, (await r.json()).outcome ?? "refused"];
    const verified = !!order().eft_verified_at;
    const revoked = !!order().eft_revoked_at;
    expect(verified !== revoked).toBe(true);
    expect(outs).toContain(verified ? "confirmed" : "revoked");
  });

  it("mark paid after a revoke does not remint or re-email a redeemed gift", async () => {
    seed({ extraItems: "gift" });
    await upload();
    const gift = db.table("store_codes")[0];
    const original = gift.code;
    gift.redeemed_at = "2026-12-14T09:10:00Z";
    gift.redeemed_email = "friend@example.org";
    asStaff();
    expect((await (await revoke()).json()).outcome).toBe("revoked");
    expect(db.table("store_codes")).toHaveLength(1);
    sendTransactional.mockClear();
    expect((await (await markPaid()).json()).outcome).toBe("settled");
    expect(db.table("store_codes")).toHaveLength(1);
    expect(db.table("store_codes")[0]).toMatchObject({ code: original, redeemed_at: "2026-12-14T09:10:00Z" });
    expect(sentCategory("store_gift")).toHaveLength(0);
  });

  it("mark paid after a revoke remints only the pack codes that were not redeemed", async () => {
    seed();
    db.table("store_order_items").push({
      id: PACK_ITEM, order_id: ORDER, product_id: IDS.review, variant_id: null, title: "Example Review", variant_label: null,
      quantity: 3, unit_price_cents: 15000, purpose: "code_pack", gift_recipient_email: null, gift_message: null,
    });
    await upload();
    const packs = db.table("store_codes").filter((c) => c.kind === "pack");
    expect(packs).toHaveLength(3);
    const redeemed = packs.slice(0, 2).map((c) => c.code);
    for (const c of packs.slice(0, 2)) {
      c.redeemed_at = "2026-12-14T09:10:00Z";
      c.redeemed_email = "reader@example.org";
    }
    asStaff();
    expect((await (await revoke()).json()).outcome).toBe("revoked");
    expect(db.table("store_codes").map((c) => c.code).sort()).toEqual([...redeemed].sort());
    sendTransactional.mockClear();
    expect((await (await markPaid()).json()).outcome).toBe("settled");
    const after = db.table("store_codes").filter((c) => c.kind === "pack");
    expect(after).toHaveLength(3);
    expect(after.filter((c) => c.redeemed_at).map((c) => c.code).sort()).toEqual([...redeemed].sort());
    expect(after.filter((c) => !c.redeemed_at)).toHaveLength(1);
    expect(redeemed).not.toContain(after.find((c) => !c.redeemed_at)?.code);
    expect(sentCategory("store_gift")).toHaveLength(0);
  });

  it("mark paid after a revoke clears the stamp, and a second revoke cannot take the access back", async () => {
    await upload();
    asStaff();
    expect((await (await revoke()).json()).outcome).toBe("revoked");
    expect(order().eft_revoked_at).toEqual(expect.any(String));
    expect(db.table("store_entitlements").filter((e) => e.source === "purchase")).toHaveLength(0);
    expect((await (await markPaid()).json()).outcome).toBe("settled");
    expect(order()).toMatchObject({ status: "paid", marked_paid_by: STAFF.id, eft_revoked_at: null, eft_revoked_by: null });
    expect(db.table("store_entitlements").filter((e) => e.source === "purchase")).toHaveLength(1);
    expect(isAwaitingEftVerification(order() as never)).toBe(false);
    const again = await revoke();
    expect(again.status).toBe(409);
    expect((await again.json()).error).toMatch(/marked paid/i);
    expect(order().status).toBe("paid");
    expect(db.table("store_entitlements").filter((e) => e.source === "purchase")).toHaveLength(1);
  });

  it("refuses an order Media marked paid by hand", async () => {
    asStaff();
    await markPaid();
    expect((await revoke()).status).toBe(409);
    expect(order().status).toBe("paid");
    expect(db.table("store_entitlements")).toHaveLength(1);
  });
});

describe("Mark paid is unchanged", () => {
  it("a normal pending EFT order: settles, plain media notice, nothing to verify", async () => {
    vi.stubEnv("STORE_MEDIA_NOTIFY_EMAIL", "media@ffsouthafrica.com");
    order().eft_proof_path = "eft/x/proof.pdf"; // proof uploaded before 519 shipped
    asStaff();
    const res = await markPaid();
    expect(await res.json()).toMatchObject({ success: true, outcome: "settled" });
    expect(order()).toMatchObject({ status: "paid", marked_paid_by: STAFF.id });
    expect(order().eft_auto_settled_at ?? null).toBeNull();
    expect(sentTo("media@ffsouthafrica.com").map((e) => e.category)).toEqual(["store_media_notice"]);
    expect(sentTo("media@ffsouthafrica.com")[0].fromEmail).toBeUndefined();
    expect((await (await markPaid()).json()).outcome).toBe("already");
    expect(db.table("store_entitlements")).toHaveLength(1);
  });
});

describe("pieces", () => {
  it("eftAutoSettledEmail escapes the buyer's name and carries every field", () => {
    const m = eftAutoSettledEmail(
      { reference: "ST-ABC123", buyer_name: "<b>Jo</b>", buyer_email: "jo@example.org", total_cents: 35000, paid_at: "2026-12-14T09:30:00Z" },
      [{ title: "Example Review", variant_label: null, quantity: 1, unit_price_cents: 35000, purpose: "self", gift_recipient_email: null }],
      { proofUrl: "https://hub.test/p", queueUrl: "https://hub.test/q", orderUrl: "https://hub.test/o" }
    );
    expect(m.html).not.toContain("<b>Jo</b>");
    expect(m.html).toContain("&lt;b&gt;Jo&lt;/b&gt;");
    for (const s of ["ST-ABC123", "jo@example.org", "350", "https://hub.test/p", "https://hub.test/q", "https://hub.test/o"]) expect(m.html).toContain(s);
    expect(m.text).toContain("https://hub.test/p");
    expect(EFT_VERIFY_FROM).toEqual({ name: "Fire & Fragrance SA", email: "noreply@ffsahub.com" });
  });

  it("isMissingColumnError knows Postgres and PostgREST", () => {
    expect(isMissingColumnError({ code: "42703" })).toBe(true);
    expect(isMissingColumnError({ code: "PGRST204", message: "Could not find the 'eft_auto_settled_at' column of 'store_orders' in the schema cache" })).toBe(true);
    expect(isMissingColumnError({ error: "column store_orders.eft_verified_at does not exist" })).toBe(true);
    expect(isMissingColumnError({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isMissingColumnError(null)).toBe(false);
  });
});
