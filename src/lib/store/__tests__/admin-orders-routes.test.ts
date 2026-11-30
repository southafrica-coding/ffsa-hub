import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// A recording PostgREST builder: every call is logged, awaiting it gives `result`.
type Call = [string, ...unknown[]];
let calls: Call[][] = [];
let results: Array<{ data: unknown; error: unknown; count?: number | null }> = [];
function fakeClient() {
  return {
    from(table: string) {
      const log: Call[] = [["from", table]];
      calls.push(log);
      const res = results.shift() ?? { data: [], error: null, count: 0 };
      const b: Record<string, unknown> = {};
      for (const m of ["select", "order", "limit", "range", "eq", "in", "or"]) b[m] = (...a: unknown[]) => (log.push([m, ...a]), b);
      b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(res).then(ok, bad);
      return b;
    },
  };
}

let guardOk = true;
vi.mock("@/app/api/store/admin/_guard", () => ({
  requireStoreStaff: async (need: string) =>
    guardOk
      ? { ok: true, supabase: fakeClient(), userId: "staff-1", need }
      : { ok: false, response: new Response(JSON.stringify({ error: "You need Store access for this" }), { status: 403 }) },
}));

beforeEach(() => {
  calls = [];
  results = [];
  guardOk = true;
});

const req = (qs: string) => new Request(`https://hub.test/api/store/admin/orders?${qs}`);

describe("GET /api/store/admin/orders", () => {
  it("keeps the staff guard", async () => {
    const { GET } = await import("@/app/api/store/admin/orders/route");
    guardOk = false;
    expect((await GET(req(""))).status).toBe(403);
  });

  it("returns the page with page, page_size, total, has_more", async () => {
    const { GET } = await import("@/app/api/store/admin/orders/route");
    results = [{ data: [{ id: "o1" }, { id: "o2" }], error: null, count: 7 }];
    const res = await GET(req("page=2&page_size=2&payment_method=eft,payfast&status=paid&q=ST-7K&from=2026-11-01&to=2026-11-30"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orders: [{ id: "o1" }, { id: "o2" }], page: 2, page_size: 2, total: 7, has_more: true });
    const log = calls[0];
    expect(log.find((c) => c[0] === "select")?.[2]).toEqual({ count: "exact" });
    expect(log.find((c) => c[0] === "range")).toEqual(["range", 2, 3]);
    expect(log.find((c) => c[0] === "in")).toEqual(["in", "payment_method", ["eft", "payfast"]]);
    expect(log.find((c) => c[0] === "eq")).toEqual(["eq", "status", "paid"]);
    expect(String(log.find((c) => c[0] === "or")?.[1])).toContain('paid_at.gte."2026-10-31T22:00:00.000Z"');
  });

  it("has_more is false on the last page", async () => {
    const { GET } = await import("@/app/api/store/admin/orders/route");
    results = [{ data: [{ id: "o1" }], error: null, count: 51 }];
    expect(await (await GET(req("page=2"))).json()).toMatchObject({ page: 2, page_size: 50, total: 51, has_more: false });
  });

  it("past the last page is an empty page, not an error", async () => {
    const { GET } = await import("@/app/api/store/admin/orders/route");
    results = [{ data: null, error: { code: "PGRST103", message: "Requested range not satisfiable" }, count: null }, { data: null, error: null, count: 3 }];
    const res = await GET(req("page=9"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orders: [], page: 9, page_size: 50, total: 3, has_more: false });
  });

  it.each([
    ["from=nope", "invalid_date", "from"],
    ["to=2026-11-31", "invalid_date", "to"],
    ["from=2026-12-01&to=2026-11-01", "invalid_date_range", "from"],
    ["payment_method=cash", "invalid_payment_method", "payment_method"],
    ["page=0", "invalid_page", "page"],
    ["page_size=500", "invalid_page_size", "page_size"],
  ])("400 for %s", async (qs, code, field) => {
    const { GET } = await import("@/app/api/store/admin/orders/route");
    const res = await GET(req(qs));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ code, field });
    expect(typeof body.error).toBe("string");
    expect(calls).toHaveLength(0);
  });

  it("500s without leaking the database error", async () => {
    const { GET } = await import("@/app/api/store/admin/orders/route");
    results = [{ data: null, error: { code: "42P01", message: "secret detail" }, count: null }];
    const res = await GET(req(""));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret detail");
  });
});

describe("GET /api/store/admin/orders/export", () => {
  it("takes the same filters and returns CSV with the new columns", async () => {
    const { GET } = await import("@/app/api/store/admin/orders/export/route");
    results = [{ data: [], error: null }];
    const res = await GET(req("q=thandi&payment_method=eft&status=paid&from=2026-11-01"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect((await res.text()).split("\r\n")[0]).toContain('"Phone","Paid at","Subtotal","Delivery fee","Line amounts","Gift codes","Pack codes","Coupon code","Tracking"');
    const log = calls[0];
    expect(String(log.find((c) => c[0] === "select")?.[1])).toContain("coupon:store_coupons!store_orders_coupon_id_fkey(code)");
    expect(log.find((c) => c[0] === "limit")).toEqual(["limit", 5000]);
    expect(log.find((c) => c[0] === "in")).toEqual(["in", "payment_method", ["eft"]]);
    expect(String(log.find((c) => c[0] === "or")?.[1])).toContain('buyer_name.ilike."*thandi*"');
    expect(log.some((c) => c[0] === "range")).toBe(false);
  });

  it("400s on bad filters with the same shape", async () => {
    const { GET } = await import("@/app/api/store/admin/orders/export/route");
    const res = await GET(req("payment_method=bitcoin"));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_payment_method", field: "payment_method" });
  });

  it("keeps the staff guard", async () => {
    const { GET } = await import("@/app/api/store/admin/orders/export/route");
    guardOk = false;
    expect((await GET(req(""))).status).toBe(403);
  });
});
