import { describe, expect, it } from "vitest";
import { applyOrdersFilter, escapeLike, ordersLogicFilter, parseOrdersQuery, pgrstQuote, sastDayStart } from "../admin-orders";

const parse = (qs: string) => parseOrdersQuery(new URLSearchParams(qs));

describe("parseOrdersQuery", () => {
  it("defaults to page 1, page_size 50, no filters", () => {
    expect(parse("")).toEqual({ ok: true, query: { q: undefined, fromIso: undefined, toIso: undefined, paymentMethods: undefined, status: undefined, page: 1, pageSize: 50 } });
  });

  it("turns from/to into inclusive SAST day bounds (to is exclusive next midnight)", () => {
    const r = parse("from=2026-11-01&to=2026-11-30");
    expect(r.ok && r.query.fromIso).toBe("2026-10-31T22:00:00.000Z");
    expect(r.ok && r.query.toIso).toBe("2026-11-30T22:00:00.000Z");
  });

  it("allows from == to (one SAST day)", () => {
    const r = parse("from=2026-11-27&to=2026-11-27");
    expect(r.ok && [r.query.fromIso, r.query.toIso]).toEqual(["2026-11-26T22:00:00.000Z", "2026-11-27T22:00:00.000Z"]);
  });

  it.each([
    ["from=2026-13-01", "from"],
    ["from=2026-02-31", "from"],
    ["to=27/11/2026", "to"],
    ["to=2026-11-27T00:00", "to"],
  ])("rejects %s as invalid_date on %s", (qs, field) => {
    expect(parse(qs)).toMatchObject({ ok: false, code: "invalid_date", field });
  });

  it("rejects from after to", () => {
    expect(parse("from=2026-11-28&to=2026-11-27")).toMatchObject({ ok: false, code: "invalid_date_range", field: "from" });
  });

  it("parses payment_method as a comma list against the enum", () => {
    const r = parse("payment_method=EFT, payfast,eft");
    expect(r.ok && r.query.paymentMethods).toEqual(["eft", "payfast"]);
    expect(parse("payment_method=eft,cash")).toMatchObject({ ok: false, code: "invalid_payment_method", field: "payment_method" });
    expect(parse("payment_method=,")).toMatchObject({ ok: false, code: "invalid_payment_method" });
  });

  it.each(["page=0", "page=-1", "page=1.5", "page=abc"])("rejects %s", (qs) => {
    expect(parse(qs)).toMatchObject({ ok: false, code: "invalid_page", field: "page" });
  });

  it.each(["page_size=0", "page_size=101", "page_size=x"])("rejects %s", (qs) => {
    expect(parse(qs)).toMatchObject({ ok: false, code: "invalid_page_size", field: "page_size" });
  });

  it("accepts page_size up to 100 and passes status through", () => {
    expect(parse("page=3&page_size=100&status=paid")).toMatchObject({ ok: true, query: { page: 3, pageSize: 100, status: "paid" } });
  });

  it("trims q and caps it at 100 chars", () => {
    const r = parse(`q=${encodeURIComponent("  st-7k3  ")}`);
    expect(r.ok && r.query.q).toBe("st-7k3");
    const long = parse(`q=${"a".repeat(300)}`);
    expect(long.ok && long.query.q?.length).toBe(100);
  });
});

describe("sastDayStart", () => {
  it("is 22:00 UTC the day before", () => {
    expect(sastDayStart("2026-01-01")?.toISOString()).toBe("2025-12-31T22:00:00.000Z");
    expect(sastDayStart("2026-02-29")).toBeNull();
  });
});

describe("search escaping", () => {
  it("escapes LIKE wildcards and drops PostgREST's * alias", () => {
    expect(escapeLike("50%_off*\\")).toBe("50\\%\\_off\\\\");
  });

  it("quotes values so commas, parens and quotes can't break the logic tree", () => {
    expect(pgrstQuote('a,b)"c\\')).toBe('"a,b)\\"c\\\\"');
  });

  it("keeps a hostile q inside one quoted ilike value per column", () => {
    const expr = ordersLogicFilter({ q: 'x),status.eq.paid,or(id.eq."1' })!;
    // Every ilike value is a single quoted string; nothing outside quotes but our own structure.
    const outside = expr.replace(/"(?:[^"\\]|\\.)*"/g, "Q");
    expect(outside).toBe("or(buyer_name.ilike.Q,buyer_email.ilike.Q,reference.ilike.Q)");
  });

  it("searches name, email and reference case-insensitively", () => {
    expect(ordersLogicFilter({ q: "ST-7K3Q9P" })).toBe(
      'or(buyer_name.ilike."*ST-7K3Q9P*",buyer_email.ilike."*ST-7K3Q9P*",reference.ilike."*ST-7K3Q9P*")'
    );
  });

  it("a q that is only * searches nothing extra", () => {
    expect(ordersLogicFilter({ q: "***" })).toBeNull();
  });
});

describe("date filter", () => {
  it("uses paid_at, falling back to created_at when unpaid", () => {
    expect(ordersLogicFilter({ fromIso: "F", toIso: "T" })).toBe(
      'or(and(paid_at.gte."F",paid_at.lt."T"),and(paid_at.is.null,created_at.gte."F",created_at.lt."T"))'
    );
    expect(ordersLogicFilter({ fromIso: "F" })).toBe('or(and(paid_at.gte."F"),and(paid_at.is.null,created_at.gte."F"))');
  });

  it("ANDs q and dates in one tree", () => {
    expect(ordersLogicFilter({ q: "a", toIso: "T" })).toBe(
      'and(or(buyer_name.ilike."*a*",buyer_email.ilike."*a*",reference.ilike."*a*"),or(and(paid_at.lt."T"),and(paid_at.is.null,created_at.lt."T")))'
    );
  });
});

describe("applyOrdersFilter", () => {
  it("applies status, methods and the logic tree", () => {
    const calls: unknown[][] = [];
    const b = {
      eq: (...a: unknown[]) => (calls.push(["eq", ...a]), b),
      in: (...a: unknown[]) => (calls.push(["in", ...a]), b),
      or: (...a: unknown[]) => (calls.push(["or", ...a]), b),
    };
    applyOrdersFilter(b, { status: "paid", paymentMethods: ["eft"], q: "x" });
    expect(calls.map((c) => c[0])).toEqual(["eq", "in", "or"]);
    expect(calls[1]).toEqual(["in", "payment_method", ["eft"]]);
    calls.length = 0;
    applyOrdersFilter(b, {});
    expect(calls).toEqual([]);
  });
});
