// ============================================================
// Store — orders CSV (GET /api/store/admin/orders/export)
// ============================================================
// One row per order (as before); the existing 12 columns keep their place
// and the new ones are appended, so sheets already mapped to the old
// layout don't shift. Per-line money is one "Line amounts" cell listing
// every line in the same order as "Items":
//   "<title>[ (<variant>)]: <qty> × <unit> = <line total>"  joined by "; "
// Money cells use formatZar ("R 1 250" / "R 89.50"), like the old Total.
// ============================================================

import { formatZar } from "./money";

/** RFC 4180 cell: always quoted, quotes doubled. A value that a spreadsheet
 *  would run as a formula (leading = + - @, or tab / CR) gets a leading '. */
export function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export type ExportRow = {
  reference: string;
  created_at: string;
  paid_at?: string | null;
  status: string;
  payment_method: string;
  buyer_name: string;
  buyer_email: string;
  buyer_phone?: string | null;
  subtotal_cents?: number | null;
  delivery_cents?: number | null;
  total_cents: number;
  discount_cents?: number | null;
  fulfilment_method: string;
  delivery_address: Record<string, string> | null;
  store_order_items?: Array<{
    title: string;
    variant_label: string | null;
    quantity: number;
    purpose: string;
    unit_price_cents?: number | null;
    store_codes?: Array<{ code: string; kind: string }> | null;
  }>;
  store_fulfilments?: Array<{ status: string; tracking?: string | null }> | { status: string; tracking?: string | null } | null;
  coupon?: { code: string } | Array<{ code: string }> | null;
};

export const ORDERS_CSV_HEADER = [
  "Reference", "Created", "Status", "Paid by", "Name", "Email", "Total", "Coupon discount", "Items", "Fulfilment", "Fulfilment status", "Address",
  "Phone", "Paid at", "Subtotal", "Delivery fee", "Line amounts", "Gift codes", "Pack codes", "Coupon code", "Tracking",
] as const;

const zar = (c: number | null | undefined) => (c == null ? "" : formatZar(c).replace(/\u00a0/g, " "));
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

export function orderCsvCells(o: ExportRow): string[] {
  const f = one(o.store_fulfilments);
  const lines = o.store_order_items ?? [];
  const label = (i: (typeof lines)[number]) => `${i.title}${i.variant_label ? ` (${i.variant_label})` : ""}`;
  const items = lines.map((i) => `${i.quantity}× ${label(i)}${i.purpose !== "self" ? ` [${i.purpose}]` : ""}`).join("; ");
  const amounts = lines
    .map((i) => {
      const unit = i.unit_price_cents ?? 0;
      return `${label(i)}: ${i.quantity} × ${zar(unit)} = ${zar(unit * i.quantity)}`;
    })
    .join("; ");
  const codes = (kind: "gift" | "pack") =>
    lines.flatMap((i) => (i.store_codes ?? []).filter((c) => c.kind === kind).map((c) => c.code)).join("; ");
  const a = o.delivery_address;
  return [
    o.reference, o.created_at, o.status, o.payment_method, o.buyer_name, o.buyer_email, zar(o.total_cents), o.discount_cents ? zar(o.discount_cents) : "", items,
    o.fulfilment_method, f?.status ?? "", a ? [a.line1, a.line2, a.suburb, a.city, a.province, a.postal_code].filter(Boolean).join(", ") : "",
    o.buyer_phone ?? "", o.paid_at ?? "", zar(o.subtotal_cents), zar(o.delivery_cents), amounts, codes("gift"), codes("pack"), one(o.coupon)?.code ?? "", f?.tracking ?? "",
  ];
}

export function ordersCsv(rows: ExportRow[]): string {
  return [ORDERS_CSV_HEADER.map(csvCell).join(","), ...rows.map((o) => orderCsvCells(o).map(csvCell).join(","))].join("\r\n");
}
