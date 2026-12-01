import { describe, expect, it } from "vitest";
import {
  ADMIN_ORDERS_EXPORT_PATH,
  ADMIN_ORDERS_LIST_PATH,
  AdminOrdersApiError,
  adminOrdersErrorCopy,
  adminOrdersFiltersActive,
  buildAdminOrdersExportUrl,
  buildAdminOrdersListSearch,
  buildAdminOrdersListUrl,
  capQ,
  createAdminOrdersClient,
  DEFAULT_PAGE_SIZE,
  emptyAdminOrdersQuery,
  isIsoDate,
  MAX_Q_LENGTH,
  parseAdminOrdersSearchParams,
  serializeAdminOrdersSearchParams,
  validateAdminOrdersQuery,
  type AdminOrderListItem,
  type AdminOrdersQuery,
} from "@/lib/store/admin-orders-client";

const fixtureOrder: AdminOrderListItem = {
  id: "ord-1",
  reference: "ST-104221",
  buyer_name: "Jordan Hale",
  buyer_email: "jordan.hale@example.com",
  created_at: "2026-11-20T08:15:00.000Z",
  paid_at: "2026-11-20T08:16:00.000Z",
  status: "paid",
  payment_method: "payfast",
  total_cents: 18000,
  store_order_items: [{ id: "item-1", title: "Year End Review 2026", variant_label: null, quantity: 1, purpose: "self", unit_price_cents: 18000 }],
  store_fulfilments: [{ status: "to_pack", method: "delivery" }],
};

function query(overrides: Partial<AdminOrdersQuery> = {}): AdminOrdersQuery {
  return { ...emptyAdminOrdersQuery(), ...overrides };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

const okBody = {
  orders: [fixtureOrder],
  page: 1,
  page_size: 50,
  total: 1,
  has_more: false,
};

describe("admin orders URL state", () => {
  it("reads empty params as page 1, page_size 50, and no filters", () => {
    expect(parseAdminOrdersSearchParams(new URLSearchParams())).toEqual(emptyAdminOrdersQuery());
    expect(adminOrdersFiltersActive(emptyAdminOrdersQuery())).toBe(false);
  });

  it("round-trips q, from, to, payment_method, status, page and page_size under those exact names", () => {
    const q = query({
      q: "ST-104221",
      from: "2026-11-01",
      to: "2026-11-27",
      payment_method: ["eft", "payfast"],
      status: "pending",
      page: 3,
      page_size: 50,
    });
    const params = serializeAdminOrdersSearchParams(q);
    expect([...params.keys()].sort()).toEqual(["from", "page", "payment_method", "q", "status", "to"]);
    expect(params.get("q")).toBe("ST-104221");
    expect(params.get("from")).toBe("2026-11-01");
    expect(params.get("to")).toBe("2026-11-27");
    expect(params.get("payment_method")).toBe("eft,payfast");
    expect(params.get("status")).toBe("pending");
    expect(params.get("page")).toBe("3");
    expect(params.get("page_size")).toBeNull();
    expect(parseAdminOrdersSearchParams(params)).toEqual(q);
  });

  it("omits default page and page_size, and keeps a non-default page_size under that name", () => {
    const params = serializeAdminOrdersSearchParams(query({ page_size: 100, q: "hale" }));
    expect(params.get("q")).toBe("hale");
    expect(params.get("page")).toBeNull();
    expect(params.get("page_size")).toBe("100");
    expect(parseAdminOrdersSearchParams(params).page_size).toBe(100);
    expect(parseAdminOrdersSearchParams(params).page).toBe(1);
  });

  it("parses a comma-separated payment_method, trims blanks, drops unknowns and duplicates", () => {
    const parsed = parseAdminOrdersSearchParams(new URLSearchParams("payment_method=eft,+payfast,nope,eft,"));
    expect(parsed.payment_method).toEqual(["eft", "payfast"]);
  });

  it("drops unknown status and non-positive page or page_size rather than sending them on", () => {
    const parsed = parseAdminOrdersSearchParams(
      new URLSearchParams("status=shipped&page=0&page_size=500&page_size=200"),
    );
    // URLSearchParams last-write-wins for get(); 200 is still over the max of 100.
    expect(parsed.status).toBe("");
    expect(parsed.page).toBe(1);
    expect(parsed.page_size).toBe(DEFAULT_PAGE_SIZE);
  });

  it("maps the existing view=eft shortcut onto status=pending and payment_method=eft when those are unset", () => {
    const mapped = parseAdminOrdersSearchParams(new URLSearchParams("view=eft"));
    expect(mapped.status).toBe("pending");
    expect(mapped.payment_method).toEqual(["eft"]);
    const kept = parseAdminOrdersSearchParams(new URLSearchParams("view=eft&status=paid&payment_method=stripe"));
    expect(kept.status).toBe("paid");
    expect(kept.payment_method).toEqual(["stripe"]);
  });

  it("clears view when writing filters so a shareable URL carries the real param names", () => {
    const current = new URLSearchParams("view=eft&other=keep");
    const params = serializeAdminOrdersSearchParams(query({ status: "pending", payment_method: ["eft"] }), current);
    expect(params.get("view")).toBeNull();
    expect(params.get("other")).toBe("keep");
    expect(params.get("status")).toBe("pending");
    expect(params.get("payment_method")).toBe("eft");
  });
});

describe("admin orders client-side validation", () => {
  it("accepts real YYYY-MM-DD dates and an inclusive from <= to range", () => {
    expect(isIsoDate("2026-11-27")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("27/11/2026")).toBe(false);
    expect(validateAdminOrdersQuery(query({ from: "2026-11-01", to: "2026-11-01" }))).toBeNull();
    expect(validateAdminOrdersQuery(query({ from: "2026-11-01", to: "2026-11-27" }))).toBeNull();
  });

  it("flags an invalid calendar date on that field", () => {
    expect(validateAdminOrdersQuery(query({ from: "2026-13-01" }))).toEqual({ code: "invalid_date", field: "from" });
    expect(validateAdminOrdersQuery(query({ to: "2026-02-29" }))).toEqual({ code: "invalid_date", field: "to" });
  });

  it("flags from > to as invalid_date_range on from", () => {
    expect(validateAdminOrdersQuery(query({ from: "2026-11-27", to: "2026-11-01" }))).toEqual({
      code: "invalid_date_range",
      field: "from",
    });
  });

  it("caps q at 100 characters in the URL and the request", () => {
    const long = "x".repeat(140);
    expect(capQ(long)).toHaveLength(MAX_Q_LENGTH);
    const parsed = parseAdminOrdersSearchParams(new URLSearchParams(`q=${long}`));
    expect(parsed.q).toHaveLength(MAX_Q_LENGTH);
    const params = serializeAdminOrdersSearchParams(query({ q: long }));
    expect(params.get("q")).toHaveLength(MAX_Q_LENGTH);
    const sent = new URLSearchParams(buildAdminOrdersListSearch(query({ q: long })));
    expect(sent.get("q")).toHaveLength(MAX_Q_LENGTH);
  });
});

describe("admin orders list client", () => {
  it("sends q, from, to, payment_method, status, page and page_size as those exact names", async () => {
    const { fetchImpl, calls } = mockFetch(() => json(okBody));
    const client = createAdminOrdersClient(fetchImpl);
    await client.list(
      query({
        q: "Jordan Hale",
        from: "2026-11-01",
        to: "2026-11-27",
        payment_method: ["eft", "free"],
        status: "paid",
        page: 2,
        page_size: 50,
      }),
    );
    const url = new URL(calls[0].url, "https://hub.example");
    expect(url.pathname).toBe(ADMIN_ORDERS_LIST_PATH);
    expect(url.searchParams.get("q")).toBe("Jordan Hale");
    expect(url.searchParams.get("from")).toBe("2026-11-01");
    expect(url.searchParams.get("to")).toBe("2026-11-27");
    expect(url.searchParams.get("payment_method")).toBe("eft,free");
    expect(url.searchParams.get("status")).toBe("paid");
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("page_size")).toBe("50");
    expect(calls[0].init?.method).toBe("GET");
    expect(calls[0].init?.credentials).toBe("same-origin");
  });

  it("omits empty filters but always sends page and page_size", () => {
    const search = buildAdminOrdersListSearch(query());
    const params = new URLSearchParams(search);
    expect([...params.keys()].sort()).toEqual(["page", "page_size"]);
    expect(params.get("page")).toBe("1");
    expect(params.get("page_size")).toBe("50");
    expect(buildAdminOrdersListUrl(query()).startsWith(`${ADMIN_ORDERS_LIST_PATH}?`)).toBe(true);
  });

  it("returns orders plus page, page_size, total and has_more, ignoring extra fields", async () => {
    const { fetchImpl } = mockFetch(() =>
      json({
        orders: [{ ...fixtureOrder, server_only: "hide me" }],
        page: 2,
        page_size: 50,
        total: 83,
        has_more: true,
        debug: true,
      }),
    );
    const result = await createAdminOrdersClient(fetchImpl).list(query({ page: 2 }));
    expect(result).toEqual({
      orders: [expect.objectContaining({ id: "ord-1", reference: "ST-104221", buyer_name: "Jordan Hale" })],
      page: 2,
      page_size: 50,
      total: 83,
      has_more: true,
    });
    expect(result.orders[0]).not.toHaveProperty("server_only");
  });

  it("maps a 400 {error, code, field} by code only and never exposes the server error text", async () => {
    const { fetchImpl } = mockFetch(() =>
      json({ error: "from is after to, leaked internals xyz", code: "invalid_date_range", field: "from" }, 400),
    );
    const caught = await createAdminOrdersClient(fetchImpl)
      .list(query({ from: "2026-11-01", to: "2026-11-27" }))
      .then(
        () => null,
        (err: unknown) => err,
      );
    expect(caught).toBeInstanceOf(AdminOrdersApiError);
    const err = caught as AdminOrdersApiError;
    expect(err.code).toBe("invalid_date_range");
    expect(err.field).toBe("from");
    expect(err.status).toBe(400);
    expect(err.message).toBe(adminOrdersErrorCopy("invalid_date_range"));
    expect(err.message).not.toMatch(/leaked|xyz|after to/i);
    expect(JSON.stringify(err)).not.toMatch(/leaked internals/i);
  });

  it("maps each known validation code to fixed copy", () => {
    expect(adminOrdersErrorCopy("invalid_date")).toBe("That date isn’t valid.");
    expect(adminOrdersErrorCopy("invalid_date_range")).toBe("The start date needs to be on or before the end date.");
    expect(adminOrdersErrorCopy("invalid_payment_method")).toBe("That payment method isn’t recognised.");
    expect(adminOrdersErrorCopy("invalid_page")).toBe("That page isn’t valid.");
    expect(adminOrdersErrorCopy("invalid_page_size")).toBe("That page size isn’t valid.");
    expect(adminOrdersErrorCopy("nope")).toBe("The orders didn’t load. Try again.");
    expect(adminOrdersErrorCopy(undefined)).toBe("The orders didn’t load. Try again.");
  });

  it("does not call the API when the dates are already invalid locally", async () => {
    const { fetchImpl, calls } = mockFetch(() => json(okBody));
    const caught = await createAdminOrdersClient(fetchImpl)
      .list(query({ from: "2026-11-27", to: "2026-11-01" }))
      .then(
        () => null,
        (err: unknown) => err,
      );
    expect(calls).toHaveLength(0);
    expect(caught).toBeInstanceOf(AdminOrdersApiError);
    expect((caught as AdminOrdersApiError).code).toBe("invalid_date_range");
    expect((caught as AdminOrdersApiError).field).toBe("from");
  });

  it("uses generic copy for a 500, a broken body, or a network failure, never the server text", async () => {
    const serverLeak = await createAdminOrdersClient(() =>
      Promise.resolve(json({ error: "relation store_orders does not exist", code: "42P01" }, 500)),
    )
      .list(query())
      .then(
        () => null,
        (err: unknown) => err as AdminOrdersApiError,
      );
    expect(serverLeak?.message).toBe("The orders didn’t load. Try again.");
    expect(serverLeak?.message).not.toMatch(/relation|42P01/i);

    const badShape = await createAdminOrdersClient(() => Promise.resolve(json({ orders: [] }, 200)))
      .list(query())
      .then(
        () => null,
        (err: unknown) => err as AdminOrdersApiError,
      );
    expect(badShape?.code).toBe("server_error");
    expect(badShape?.message).toBe("The orders didn’t load. Try again.");

    const network = await createAdminOrdersClient(() => Promise.reject(new Error("ECONNRESET leaked")))
      .list(query())
      .then(
        () => null,
        (err: unknown) => err as AdminOrdersApiError,
      );
    expect(network?.message).toBe("The orders didn’t load. Try again.");
    expect(network?.message).not.toMatch(/ECONNRESET/i);
  });

  it("maps a 500 to db_error and a 401/403 by status, never the server error text", async () => {
    const db = await createAdminOrdersClient(() =>
      Promise.resolve(json({ error: "relation store_orders does not exist", code: "db_error" }, 500)),
    )
      .list(query())
      .then(() => null, (err: unknown) => err as AdminOrdersApiError);
    expect(db?.code).toBe("db_error");
    expect(db?.message).toBe("The orders didn’t load. Try again.");
    expect(db?.message).not.toMatch(/relation|store_orders/i);

    const unauth = await createAdminOrdersClient(() =>
      Promise.resolve(json({ error: "Not authenticated" }, 401)),
    )
      .list(query())
      .then(() => null, (err: unknown) => err as AdminOrdersApiError);
    expect(unauth?.code).toBe("unauthenticated");
    expect(unauth?.message).toBe("Sign in to see the orders.");
    expect(unauth?.message).not.toMatch(/Not authenticated/);

    const forbidden = await createAdminOrdersClient(() =>
      Promise.resolve(json({ error: "You need Store access for this" }, 403)),
    )
      .list(query())
      .then(() => null, (err: unknown) => err as AdminOrdersApiError);
    expect(forbidden?.code).toBe("forbidden");
    expect(forbidden?.message).toBe("You don’t have access to these orders.");
    expect(forbidden?.message).not.toMatch(/Store access/);
  });

  it("builds the existing export URL with the same filters and without page or page_size", () => {
    expect(buildAdminOrdersExportUrl(query())).toBe(ADMIN_ORDERS_EXPORT_PATH);
    const url = new URL(
      buildAdminOrdersExportUrl(
        query({ q: "Hale", from: "2026-11-01", to: "2026-11-27", payment_method: ["eft"], status: "paid", page: 3, page_size: 50 }),
      ),
      "https://hub.example",
    );
    expect(url.pathname).toBe(ADMIN_ORDERS_EXPORT_PATH);
    expect(url.searchParams.get("q")).toBe("Hale");
    expect(url.searchParams.get("from")).toBe("2026-11-01");
    expect(url.searchParams.get("to")).toBe("2026-11-27");
    expect(url.searchParams.get("payment_method")).toBe("eft");
    expect(url.searchParams.get("status")).toBe("paid");
    expect(url.searchParams.get("page")).toBeNull();
    expect(url.searchParams.get("page_size")).toBeNull();
  });
});
