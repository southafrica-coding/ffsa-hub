// ============================================================
// Store — admin orders list / export: query contract + filters
// ============================================================
// Shared by GET /api/store/admin/orders (paged list for the admin UI) and
// GET /api/store/admin/orders/export (CSV). Pure: parsing, validation and
// the PostgREST filter strings, so the routes stay thin and this is unit
// tested without a database.
//
// Query params (all optional):
//   q               case-insensitive substring of buyer_name, buyer_email or
//                   reference (ST-XXXXXX). Max 100 chars.
//   from, to        YYYY-MM-DD, inclusive, as SAST (UTC+2, no DST) calendar
//                   days. An order's day is paid_at when it has one, else
//                   created_at. from=D matches instants >= D 00:00 SAST;
//                   to=D matches instants < (D+1) 00:00 SAST.
//   payment_method  comma-separated subset of payfast,eft,stripe,free.
//   status          one of pending,paid,cancelled,refunded; passed through
//                   unvalidated exactly as before (an unknown value matches
//                   nothing).
//   page            1-based, default 1.
//   page_size       default 50, max 100.
// Bad input → 400 { error, code, field }.
// ============================================================

import type { OrderStatus, PaymentMethod } from "./types";

export const PAYMENT_METHODS: readonly PaymentMethod[] = ["payfast", "eft", "stripe", "free"];
export const ORDER_STATUSES: readonly OrderStatus[] = ["pending", "paid", "cancelled", "refunded"];
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
export const MAX_Q_LENGTH = 100;

export type OrdersFilter = {
  q?: string;
  /** UTC ISO instant, inclusive. */
  fromIso?: string;
  /** UTC ISO instant, exclusive. */
  toIso?: string;
  paymentMethods?: PaymentMethod[];
  status?: string;
};

export type OrdersQuery = OrdersFilter & { page: number; pageSize: number };

export type OrdersQueryError = {
  error: string;
  code: "invalid_date" | "invalid_date_range" | "invalid_payment_method" | "invalid_page" | "invalid_page_size";
  field: "from" | "to" | "payment_method" | "page" | "page_size";
};

const SAST_OFFSET = "+02:00";

/** "2026-11-27" → the UTC instant of 00:00 SAST that day. Null when it isn't a real date. */
export function sastDayStart(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T00:00:00${SAST_OFFSET}`);
  if (Number.isNaN(d.getTime())) return null;
  // Reject rollovers like 2026-02-31 (Date would make it 3 March).
  const back = new Date(d.getTime() + 2 * 3_600_000).toISOString().slice(0, 10);
  return back === day ? d : null;
}

function positiveInt(raw: string | null): number | null {
  if (raw == null) return null;
  return /^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
}

export function parseOrdersQuery(params: URLSearchParams): { ok: true; query: OrdersQuery } | ({ ok: false } & OrdersQueryError) {
  const fail = (e: OrdersQueryError) => ({ ok: false as const, ...e });

  const q = (params.get("q") ?? "").trim().slice(0, MAX_Q_LENGTH) || undefined;

  const fromRaw = params.get("from")?.trim() || null;
  const toRaw = params.get("to")?.trim() || null;
  const fromDay = fromRaw ? sastDayStart(fromRaw) : null;
  if (fromRaw && !fromDay) return fail({ error: "Use a date like 2026-11-27 for from", code: "invalid_date", field: "from" });
  const toDay = toRaw ? sastDayStart(toRaw) : null;
  if (toRaw && !toDay) return fail({ error: "Use a date like 2026-11-27 for to", code: "invalid_date", field: "to" });
  if (fromDay && toDay && fromDay > toDay) return fail({ error: "from is after to", code: "invalid_date_range", field: "from" });

  let paymentMethods: PaymentMethod[] | undefined;
  const pmRaw = params.get("payment_method");
  if (pmRaw != null && pmRaw.trim() !== "") {
    const parts = pmRaw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    const bad = parts.find((p) => !(PAYMENT_METHODS as readonly string[]).includes(p));
    if (bad !== undefined || parts.length === 0) {
      return fail({ error: `payment_method must be any of ${PAYMENT_METHODS.join(", ")}`, code: "invalid_payment_method", field: "payment_method" });
    }
    paymentMethods = [...new Set(parts)] as PaymentMethod[];
  }

  const page = positiveInt(params.get("page")) ?? 1;
  if (!Number.isInteger(page) || page < 1) return fail({ error: "page must be a whole number from 1", code: "invalid_page", field: "page" });
  const pageSize = positiveInt(params.get("page_size")) ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    return fail({ error: `page_size must be from 1 to ${MAX_PAGE_SIZE}`, code: "invalid_page_size", field: "page_size" });
  }

  const status = params.get("status") ?? undefined;
  return {
    ok: true,
    query: {
      q,
      fromIso: fromDay?.toISOString(),
      toIso: toDay ? new Date(toDay.getTime() + 86_400_000).toISOString() : undefined,
      paymentMethods,
      status: status || undefined,
      page,
      pageSize,
    },
  };
}

/** A value for a PostgREST logic-tree filter, double-quoted so , ( ) . : can't
 *  break out of it. Inside quotes PostgREST treats \ as an escape. */
export function pgrstQuote(v: string): string {
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Escape LIKE wildcards so the search is a literal substring. PostgREST
 *  turns every `*` in a like pattern into %, so a typed `*` is dropped. */
export function escapeLike(v: string): string {
  return v.replace(/\*/g, "").replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * The one `or=` expression for q + date range, or null when neither is set.
 * Both live in one logic tree (and(or(...),or(...))) so they AND together
 * instead of relying on two `or` params.
 */
export function ordersLogicFilter(f: Pick<OrdersFilter, "q" | "fromIso" | "toIso">): string | null {
  const parts: string[] = [];
  const term = f.q ? escapeLike(f.q) : "";
  if (term) {
    const pat = pgrstQuote(`*${term}*`);
    parts.push(`or(buyer_name.ilike.${pat},buyer_email.ilike.${pat},reference.ilike.${pat})`);
  }
  if (f.fromIso || f.toIso) {
    const range = (col: string) =>
      [f.fromIso ? `${col}.gte.${pgrstQuote(f.fromIso)}` : null, f.toIso ? `${col}.lt.${pgrstQuote(f.toIso)}` : null].filter(Boolean).join(",");
    parts.push(`or(and(${range("paid_at")}),and(paid_at.is.null,${range("created_at")}))`);
  }
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : `and(${parts.join(",")})`;
}

type Builder = {
  eq(c: string, v: unknown): Builder;
  in(c: string, v: unknown[]): Builder;
  or(expr: string): Builder;
};

/** Apply the shared filters to a store_orders query. */
export function applyOrdersFilter<B extends Builder>(query: B, f: OrdersFilter): B {
  let q: Builder = query;
  if (f.status) q = q.eq("status", f.status);
  if (f.paymentMethods?.length) q = q.in("payment_method", f.paymentMethods);
  const logic = ordersLogicFilter(f);
  if (logic) q = q.or(logic);
  return q as B;
}
