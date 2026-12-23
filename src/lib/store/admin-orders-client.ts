// ============================================================
// Store admin orders list — typed client, URL state, and error copy
// ============================================================
// Hub Backend owns GET /api/store/admin/orders (feat/store-orders-email-export,
// not yet on main). This module is the only place the UI names the query
// params. Never render the server's `error` text; map by `code` or, for
// 401/403, by status. `field` names the param to highlight.
// ============================================================

import type { FulfilmentMethod, FulfilmentStatus, OrderStatus, PaymentMethod, StoreOrder, StoreOrderItem } from "@/lib/store/types";

/** Confirmed: GET /api/store/admin/orders on Backend's feat/store-orders-email-export. */
export const ADMIN_ORDERS_LIST_PATH = "/api/store/admin/orders";
export const ADMIN_ORDERS_EXPORT_PATH = "/api/store/admin/orders/export";

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
export const MAX_Q_LENGTH = 100;

/** Confirmed payment_method and status values on the list contract. */
export const PAYMENT_METHODS = ["payfast", "eft", "stripe", "free"] as const satisfies readonly PaymentMethod[];
export const ORDER_STATUSES = ["pending", "paid", "cancelled", "refunded"] as const satisfies readonly OrderStatus[];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  payfast: "PayFast",
  eft: "EFT",
  stripe: "Stripe",
  free: "Free",
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "Pending",
  paid: "Paid",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

const PAYMENT_METHOD_SET = new Set<string>(PAYMENT_METHODS);
const ORDER_STATUS_SET = new Set<string>(ORDER_STATUSES);

export const ADMIN_ORDERS_ERROR_CODES = [
  "invalid_date",
  "invalid_date_range",
  "invalid_payment_method",
  "invalid_page",
  "invalid_page_size",
] as const;

export type AdminOrdersErrorCode = (typeof ADMIN_ORDERS_ERROR_CODES)[number];

export type AdminOrdersQuery = {
  q: string;
  from: string;
  to: string;
  payment_method: PaymentMethod[];
  status: OrderStatus | "";
  page: number;
  page_size: number;
};

/** One row on the list, same shape as listOrders: StoreOrder * plus these relations. */
export type AdminOrderItem = Pick<StoreOrderItem, "id" | "title" | "variant_label" | "quantity" | "purpose" | "unit_price_cents">;
export type AdminOrderFulfilment = { status: FulfilmentStatus; method: FulfilmentMethod | null };

export type AdminOrderListItem = Pick<
  StoreOrder,
  "id" | "reference" | "buyer_name" | "buyer_email" | "created_at" | "paid_at" | "status" | "payment_method" | "total_cents"
> &
  Partial<Pick<StoreOrder, "eft_proof_path" | "eft_auto_settled_at" | "eft_verified_at" | "eft_revoked_at" | "marked_paid_by">> & {
  store_order_items: AdminOrderItem[];
  store_fulfilments: AdminOrderFulfilment[] | AdminOrderFulfilment | null;
};

export type AdminOrdersListResponse = {
  orders: AdminOrderListItem[];
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
};

export type AdminOrdersFieldError = { code: AdminOrdersErrorCode; field: string };

export function emptyAdminOrdersQuery(): AdminOrdersQuery {
  return { q: "", from: "", to: "", payment_method: [], status: "", page: 1, page_size: DEFAULT_PAGE_SIZE };
}

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Calendar date YYYY-MM-DD that really exists, or empty. */
function readDate(value: string | null): string {
  const v = value?.trim() ?? "";
  return v;
}

function readPage(value: string | null, fallback: number): number {
  if (value == null || value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return n;
}

function readPageSize(value: string | null): number {
  if (value == null || value.trim() === "") return DEFAULT_PAGE_SIZE;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_SIZE) return DEFAULT_PAGE_SIZE;
  return n;
}

function readPaymentMethods(value: string | null): PaymentMethod[] {
  if (!value || !value.trim()) return [];
  const seen = new Set<PaymentMethod>();
  const out: PaymentMethod[] = [];
  for (const part of value.split(",")) {
    const key = part.trim();
    if (!PAYMENT_METHOD_SET.has(key)) continue;
    const method = key as PaymentMethod;
    if (seen.has(method)) continue;
    seen.add(method);
    out.push(method);
  }
  return out;
}

function readStatus(value: string | null): OrderStatus | "" {
  const v = value?.trim() ?? "";
  return ORDER_STATUS_SET.has(v) ? (v as OrderStatus) : "";
}

export function capQ(value: string): string {
  return value.trim().slice(0, MAX_Q_LENGTH);
}

/**
 * Read list filters from the page URL. `view=eft` (the existing "Show me"
 * shortcut) maps to status=pending and payment_method=eft when those
 * params aren't already set. Unknown method/status/page values are dropped
 * so we don't send invalid_payment_method / invalid_page on a typo'd link.
 */
export function parseAdminOrdersSearchParams(params: URLSearchParams): AdminOrdersQuery {
  const query = emptyAdminOrdersQuery();
  query.q = capQ(params.get("q") ?? "");
  query.from = readDate(params.get("from"));
  query.to = readDate(params.get("to"));
  query.payment_method = readPaymentMethods(params.get("payment_method"));
  query.status = readStatus(params.get("status"));
  query.page = readPage(params.get("page"), 1);
  query.page_size = readPageSize(params.get("page_size"));

  if (params.get("view") === "eft") {
    if (!query.status) query.status = "pending";
    if (query.payment_method.length === 0) query.payment_method = ["eft"];
  }
  return query;
}

export function adminOrdersFiltersActive(query: AdminOrdersQuery): boolean {
  return Boolean(query.q || query.from || query.to || query.payment_method.length || query.status);
}

/** Write only the list params. Defaults are omitted so the URL stays shareable and short. */
export function serializeAdminOrdersSearchParams(query: AdminOrdersQuery, current?: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const key of ["q", "from", "to", "payment_method", "status", "page", "page_size", "view"]) {
    next.delete(key);
  }
  const q = capQ(query.q);
  if (q) next.set("q", q);
  if (query.from) next.set("from", query.from);
  if (query.to) next.set("to", query.to);
  if (query.payment_method.length) next.set("payment_method", query.payment_method.join(","));
  if (query.status) next.set("status", query.status);
  if (query.page > 1) next.set("page", String(query.page));
  if (query.page_size !== DEFAULT_PAGE_SIZE) next.set("page_size", String(query.page_size));
  return next;
}

/**
 * Client-side checks so invalid_date / invalid_date_range are rare.
 * `field` is the param the UI should highlight, same as the API.
 */
export function validateAdminOrdersQuery(query: AdminOrdersQuery): AdminOrdersFieldError | null {
  if (query.from && !isIsoDate(query.from)) return { code: "invalid_date", field: "from" };
  if (query.to && !isIsoDate(query.to)) return { code: "invalid_date", field: "to" };
  if (query.from && query.to && query.from > query.to) return { code: "invalid_date_range", field: "from" };
  if (!Number.isInteger(query.page) || query.page < 1) return { code: "invalid_page", field: "page" };
  if (!Number.isInteger(query.page_size) || query.page_size < 1 || query.page_size > MAX_PAGE_SIZE) {
    return { code: "invalid_page_size", field: "page_size" };
  }
  if (query.payment_method.some((m) => !PAYMENT_METHOD_SET.has(m))) {
    return { code: "invalid_payment_method", field: "payment_method" };
  }
  return null;
}

/** Query string sent to the list API. page and page_size are always explicit. */
export function buildAdminOrdersListSearch(query: AdminOrdersQuery): string {
  const p = new URLSearchParams();
  const q = capQ(query.q);
  if (q) p.set("q", q);
  if (query.from) p.set("from", query.from);
  if (query.to) p.set("to", query.to);
  if (query.payment_method.length) p.set("payment_method", query.payment_method.join(","));
  if (query.status) p.set("status", query.status);
  p.set("page", String(query.page));
  p.set("page_size", String(query.page_size));
  return p.toString();
}

export function buildAdminOrdersListUrl(query: AdminOrdersQuery): string {
  return `${ADMIN_ORDERS_LIST_PATH}?${buildAdminOrdersListSearch(query)}`;
}

/** Same filters as the list, without page or page_size. Export is Backend's route. */
export function buildAdminOrdersExportSearch(query: AdminOrdersQuery): string {
  const p = new URLSearchParams();
  const q = capQ(query.q);
  if (q) p.set("q", q);
  if (query.from) p.set("from", query.from);
  if (query.to) p.set("to", query.to);
  if (query.payment_method.length) p.set("payment_method", query.payment_method.join(","));
  if (query.status) p.set("status", query.status);
  return p.toString();
}

export function buildAdminOrdersExportUrl(query: AdminOrdersQuery): string {
  const search = buildAdminOrdersExportSearch(query);
  return search ? `${ADMIN_ORDERS_EXPORT_PATH}?${search}` : ADMIN_ORDERS_EXPORT_PATH;
}

const ERROR_COPY: Record<AdminOrdersErrorCode, string> = {
  invalid_date: "That date isn’t valid.",
  invalid_date_range: "The start date needs to be on or before the end date.",
  invalid_payment_method: "That payment method isn’t recognised.",
  invalid_page: "That page isn’t valid.",
  invalid_page_size: "That page size isn’t valid.",
};

const GENERIC_LOAD_ERROR = "The orders didn’t load. Try again.";

export function adminOrdersErrorCopy(code: string | null | undefined): string {
  if (code && code in ERROR_COPY) return ERROR_COPY[code as AdminOrdersErrorCode];
  if (code === "unauthenticated") return "Sign in to see the orders.";
  if (code === "forbidden") return "You don’t have access to these orders.";
  if (code === "db_error") return GENERIC_LOAD_ERROR;
  return GENERIC_LOAD_ERROR;
}

export class AdminOrdersApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | null;

  constructor(status: number, code: string, field: string | null) {
    super(adminOrdersErrorCopy(code));
    this.name = "AdminOrdersApiError";
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function codeFor(body: Record<string, unknown> | null, status: number): string {
  if (body && typeof body.code === "string" && body.code.trim()) return body.code.trim();
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 400) return "invalid_input";
  if (status === 500) return "db_error";
  return "server_error";
}

function fieldFor(body: Record<string, unknown> | null): string | null {
  if (body && typeof body.field === "string" && body.field.trim()) return body.field.trim();
  return null;
}

function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === "string" && PAYMENT_METHOD_SET.has(value);
}

function isOrderStatus(value: unknown): value is OrderStatus {
  return typeof value === "string" && ORDER_STATUS_SET.has(value);
}

function isFulfilmentStatus(value: unknown): value is FulfilmentStatus {
  return (
    value === "preorder" ||
    value === "to_pack" ||
    value === "ready_to_collect" ||
    value === "shipped" ||
    value === "collected" ||
    value === "delivered"
  );
}

function isItemPurpose(value: unknown): value is AdminOrderItem["purpose"] {
  return value === "self" || value === "gift" || value === "code_pack";
}

function isFulfilmentMethod(value: unknown): value is FulfilmentMethod {
  return value === "none" || value === "delivery" || value === "collect";
}

function itemsOf(value: unknown): AdminOrderItem[] {
  if (!Array.isArray(value)) return [];
  const items: AdminOrderItem[] = [];
  for (const row of value) {
    const rec = asRecord(row);
    if (!rec || typeof rec.title !== "string" || typeof rec.quantity !== "number") continue;
    items.push({
      id: typeof rec.id === "string" ? rec.id : "",
      title: rec.title,
      variant_label: typeof rec.variant_label === "string" ? rec.variant_label : null,
      quantity: rec.quantity,
      purpose: isItemPurpose(rec.purpose) ? rec.purpose : "self",
      unit_price_cents: typeof rec.unit_price_cents === "number" ? rec.unit_price_cents : 0,
    });
  }
  return items;
}

function fulfilmentsOf(value: unknown): AdminOrderListItem["store_fulfilments"] {
  if (value == null) return null;
  const one = (row: unknown): AdminOrderFulfilment | null => {
    const rec = asRecord(row);
    if (!rec || !isFulfilmentStatus(rec.status)) return null;
    return { status: rec.status, method: isFulfilmentMethod(rec.method) ? rec.method : null };
  };
  if (Array.isArray(value)) return value.map(one).filter((row): row is AdminOrderFulfilment => !!row);
  return one(value);
}

export function parseAdminOrderListItem(value: unknown): AdminOrderListItem | null {
  const row = asRecord(value);
  if (!row) return null;
  if (typeof row.id !== "string" || typeof row.reference !== "string") return null;
  if (typeof row.buyer_name !== "string" || typeof row.created_at !== "string") return null;
  if (typeof row.total_cents !== "number" || !isOrderStatus(row.status) || !isPaymentMethod(row.payment_method)) return null;
  return {
    id: row.id,
    reference: row.reference,
    buyer_name: row.buyer_name,
    buyer_email: typeof row.buyer_email === "string" ? row.buyer_email : "",
    created_at: row.created_at,
    paid_at: typeof row.paid_at === "string" ? row.paid_at : null,
    status: row.status,
    payment_method: row.payment_method,
    total_cents: row.total_cents,
    store_order_items: itemsOf(row.store_order_items),
    store_fulfilments: fulfilmentsOf(row.store_fulfilments),
  };
}

function parseListResponse(value: unknown): AdminOrdersListResponse | null {
  const body = asRecord(value);
  if (!body || !Array.isArray(body.orders)) return null;
  if (typeof body.page !== "number" || !Number.isInteger(body.page) || body.page < 1) return null;
  if (typeof body.page_size !== "number" || !Number.isInteger(body.page_size) || body.page_size < 1) return null;
  if (typeof body.total !== "number" || !Number.isInteger(body.total) || body.total < 0) return null;
  if (typeof body.has_more !== "boolean") return null;
  const orders: AdminOrderListItem[] = [];
  for (const row of body.orders) {
    const item = parseAdminOrderListItem(row);
    if (!item) return null;
    orders.push(item);
  }
  return { orders, page: body.page, page_size: body.page_size, total: body.total, has_more: body.has_more };
}

export function fulfilmentOf(order: Pick<AdminOrderListItem, "store_fulfilments">) {
  const f = order.store_fulfilments;
  return (Array.isArray(f) ? f[0] : f) ?? null;
}

export function createAdminOrdersClient(fetchImpl: typeof fetch = fetch) {
  return {
    async list(query: AdminOrdersQuery): Promise<AdminOrdersListResponse> {
      const local = validateAdminOrdersQuery(query);
      if (local) throw new AdminOrdersApiError(400, local.code, local.field);

      let response: Response;
      try {
        response = await fetchImpl(buildAdminOrdersListUrl(query), {
          method: "GET",
          credentials: "same-origin",
          headers: { Accept: "application/json" },
        });
      } catch {
        throw new AdminOrdersApiError(0, "server_error", null);
      }

      const text = await response.text();
      let json: unknown = null;
      if (text) {
        try {
          json = JSON.parse(text) as unknown;
        } catch {
          json = null;
        }
      }
      const body = asRecord(json);

      if (!response.ok) {
        throw new AdminOrdersApiError(response.status, codeFor(body, response.status), fieldFor(body));
      }
      const parsed = parseListResponse(json);
      if (!parsed) throw new AdminOrdersApiError(500, "server_error", null);
      return parsed;
    },
  };
}

export type AdminOrdersClient = ReturnType<typeof createAdminOrdersClient>;
