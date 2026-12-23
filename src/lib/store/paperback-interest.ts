// ============================================================
// Store — printed paperback "express interest"
// ============================================================
// People can say they'd like the printed paperback of a digital edition.
// It is NOT an order: no checkout, no charge. Staff email the payment
// window later, by hand, once copies can be bought and the price is set.
//
// This is the ONE module that knows the storage shape. The table it uses,
// public.store_paperback_interests, is PROPOSED and has no migration yet
// (see docs/store-paperback-interest.md). Until it exists every read and
// write answers { kind: "unavailable" } and the screens say so calmly.
//
// Pure helpers (validation, CSV) are testable without a database; the two
// data functions take a Supabase-like client so tests pass a fake.
// Never returns server error text: only kinds the UI maps to its own copy.
// ============================================================

import { csvCell } from "./orders-csv";

/** Products that offer a paperback. Config, not a database flag (no migration). */
export const PAPERBACK_PRODUCTS: Record<string, { expected: string; indicativeCents: number }> = {
  yearendreview2026: { expected: "February 2027", indicativeCents: 5000 },
};

export function paperbackOffer(slug: string) {
  return PAPERBACK_PRODUCTS[slug] ?? null;
}

export const PAPERBACK_TABLE = "store_paperback_interests";
export const PAPERBACK_LIMITS = { nameMax: 120, emailMax: 254, sourceMax: 64, listMax: 2000 } as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/g;

export type PaperbackInput = { name: string; email: string; src?: string | null };
export type PaperbackClean = { name: string; email: string; source: string | null };
export type PaperbackFieldErrors = { name?: string; email?: string };

/** Trim, lowercase the email, and report per-field problems in our own words. */
export function cleanPaperbackInput(input: PaperbackInput): { ok: true; value: PaperbackClean } | { ok: false; fields: PaperbackFieldErrors } {
  const name = String(input.name ?? "").replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim();
  const email = String(input.email ?? "").trim().toLowerCase();
  const fields: PaperbackFieldErrors = {};
  if (!name) fields.name = "Please add your name.";
  else if (name.length > PAPERBACK_LIMITS.nameMax) fields.name = "That name is a bit long. Please shorten it.";
  if (!email) fields.email = "Please add your email address.";
  else if (email.length > PAPERBACK_LIMITS.emailMax || !EMAIL_RE.test(email)) fields.email = "Please check your email address. It should look like name@example.com.";
  if (fields.name || fields.email) return { ok: false, fields };
  const src = (input.src ?? "").replace(CONTROL_RE, "").trim().slice(0, PAPERBACK_LIMITS.sourceMax).trim();
  return { ok: true, value: { name, email, source: src || null } };
}

// ── Errors: kinds only, never server text ───────────────────

export type PaperbackErrorKind = "invalid" | "rate_limited" | "preview" | "unavailable" | "server";

type DbError = { code?: string; message?: string } | null | undefined;

/** The table (or its schema cache entry) isn't there yet: migration not applied. */
export function isMissingTable(e: DbError): boolean {
  if (!e) return false;
  return e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST200" || /does not exist|schema cache/i.test(e.message ?? "");
}
const isDuplicate = (e: DbError) => e?.code === "23505";

// ── Submit (service-role client, called by the server action) ──

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

// "saved" covers new sign-ups and repeat emails alike, so the response never
// reveals whether an email is already on the list.
export type SubmitResult =
  | { status: "saved" }
  | { status: "error"; kind: Exclude<PaperbackErrorKind, "invalid">; }
  | { status: "error"; kind: "invalid"; fields: PaperbackFieldErrors };

/** Insert one interest. A repeat email for the same product is treated as success, same as a new one. */
export async function insertPaperbackInterest(admin: Client, productId: string, v: PaperbackClean): Promise<SubmitResult> {
  try {
    const { error } = await admin.from(PAPERBACK_TABLE).insert({ product_id: productId, name: v.name, email: v.email, source: v.source });
    if (!error) return { status: "saved" };
    if (isDuplicate(error)) return { status: "saved" };
    if (isMissingTable(error)) return { status: "error", kind: "unavailable" };
    return { status: "error", kind: "server" };
  } catch {
    return { status: "error", kind: "server" };
  }
}

// ── Staff list (the signed-in staff member's client, so RLS decides) ──

export type PaperbackRow = {
  id: string;
  name: string;
  email: string;
  source: string | null;
  created_at: string;
  product_title: string;
};

export type ListResult = { ok: true; rows: PaperbackRow[]; total: number } | { ok: false; kind: "unavailable" | "server" };

export async function listPaperbackInterests(supabase: Client): Promise<ListResult> {
  try {
    const { data, error, count } = await supabase
      .from(PAPERBACK_TABLE)
      .select("id, name, email, source, created_at, store_products(title)", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(0, PAPERBACK_LIMITS.listMax - 1);
    if (error) return { ok: false, kind: isMissingTable(error) ? "unavailable" : "server" };
    const rows = ((data ?? []) as Array<Record<string, unknown>>).map((r) => {
      const p = Array.isArray(r.store_products) ? r.store_products[0] : r.store_products;
      return {
        id: String(r.id),
        name: String(r.name ?? ""),
        email: String(r.email ?? ""),
        source: (r.source as string | null) ?? null,
        created_at: String(r.created_at ?? ""),
        product_title: (p as { title?: string } | null | undefined)?.title ?? "",
      };
    });
    return { ok: true, rows, total: typeof count === "number" ? count : rows.length };
  } catch {
    return { ok: false, kind: "server" };
  }
}

// ── Display + CSV ───────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "3 Dec 2026, 10:00 SAST" (SAST is always UTC+2). Same on every runtime. */
export function formatSast(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + 2 * 3600_000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} SAST`;
}

export const PAPERBACK_CSV_HEADER = ["Name", "Email", "Product", "Signed up (SAST)", "Source"] as const;

export function paperbackCsv(rows: PaperbackRow[]): string {
  const lines = [PAPERBACK_CSV_HEADER.map(csvCell).join(",")];
  for (const r of rows) lines.push([r.name, r.email, r.product_title, formatSast(r.created_at), r.source ?? ""].map(csvCell).join(","));
  return lines.join("\r\n") + "\r\n";
}

/** Plain copy for each failure. Never includes anything the server said. */
export function paperbackErrorCopy(kind: PaperbackErrorKind): string {
  switch (kind) {
    case "rate_limited":
      return "That was a lot of tries in a short time. Please wait a few minutes and try again.";
    case "preview":
      return "Sign-ups are turned off on this preview. Nothing was saved.";
    case "unavailable":
      return "The paperback list isn't open yet. Please check back soon.";
    case "invalid":
      return "Please check the highlighted fields.";
    default:
      return "Something went wrong on our side. Your details weren't saved. Please try again.";
  }
}
