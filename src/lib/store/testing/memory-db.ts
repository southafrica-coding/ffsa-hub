// ============================================================
// Test-only: a tiny in-memory stand-in for the Supabase query builder,
// enough of PostgREST for the Store services (eq / neq / in / lt / gt / is / or /
// order / limit / single / maybeSingle, insert / update / delete / upsert,
// rpc). Seeds and fixtures live in tests only — never in a migration.
// ============================================================

import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export type MemoryDb = ReturnType<typeof createMemoryDb>;

export function createMemoryDb(
  seed: Record<string, Row[]> = {},
  opts: {
    rpc?: Record<string, (args: Record<string, unknown>, db: Record<string, Row[]>) => unknown>;
    unique?: Record<string, string[][]>;
    /** Tables that aren't there (PostgREST PGRST205), e.g. an unapplied migration. */
    missingTables?: string[];
    /** Columns that aren't there yet (Postgres 42703), e.g. an unapplied migration. */
    missingColumns?: Record<string, string[]>;
    /** Row triggers, run after each matching row is written (see storeTriggers). */
    triggers?: {
      afterUpdate?: Record<string, (before: Row, after: Row, db: Record<string, Row[]>) => void>;
      afterDelete?: Record<string, (row: Row, db: Record<string, Row[]>) => void>;
    };
  } = {}
) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) tables[k] = v.map((r) => ({ ...r }));
  const t = (name: string) => (tables[name] ??= []);
  const log: Array<{ table: string; action: string }> = [];

  function parseOr(expr: string): Filter {
    const parts = expr.split(",").map((p) => {
      const [col, op, ...rest] = p.split(".");
      const val = rest.join(".");
      return (r: Row) => (op === "eq" ? String(r[col]) === val : op === "is" ? r[col] === null : false);
    });
    return (r) => parts.some((f) => f(r));
  }

  function builder(table: string) {
    let action: "select" | "insert" | "update" | "delete" | "upsert" = "select";
    let payload: Row | Row[] | null = null;
    let upsertOn: string[] | null = null;
    const filters: Filter[] = [];
    const touched: string[] = [];
    let single: "one" | "maybe" | null = null;
    let returning = false;
    let order: { col: string; asc: boolean } | null = null;
    let limit: number | null = null;
    let head = false;
    let count = false;

    const b = {
      select(cols?: string, o?: { head?: boolean; count?: string }) {
        if (action !== "select") returning = true;
        if (cols && cols !== "*" && !cols.includes("(")) touched.push(...cols.split(",").map((c) => c.trim()));
        head = !!o?.head;
        count = !!o?.count;
        return b;
      },
      insert(rows: Row | Row[]) { action = "insert"; payload = rows; return b; },
      update(patch: Row) { action = "update"; payload = patch; touched.push(...Object.keys(patch)); return b; },
      delete() { action = "delete"; return b; },
      upsert(rows: Row | Row[], o?: { onConflict?: string }) { action = "upsert"; payload = rows; upsertOn = o?.onConflict?.split(",") ?? ["id"]; return b; },
      eq(c: string, v: unknown) { touched.push(c); filters.push((r) => r[c] === v); return b; },
      neq(c: string, v: unknown) { filters.push((r) => r[c] !== v); return b; },
      in(c: string, v: unknown[]) { filters.push((r) => v.includes(r[c])); return b; },
      lt(c: string, v: number) { filters.push((r) => ((r[c] as number) ?? 0) < v); return b; },
      gt(c: string, v: number) { filters.push((r) => ((r[c] as number) ?? 0) > v); return b; },
      is(c: string, v: unknown) { touched.push(c); filters.push((r) => (r[c] ?? null) === v); return b; },
      not(c: string, op: string, v: unknown) {
        touched.push(c);
        if (op !== "is") throw new Error(`memory-db: not(${op}) isn't supported`);
        filters.push((r) => (r[c] ?? null) !== v);
        return b;
      },
      or(expr: string) { filters.push(parseOr(expr)); return b; },
      order(col: string, o?: { ascending?: boolean }) { order ??= { col, asc: o?.ascending !== false }; return b; },
      limit(n: number) { limit = n; return b; },
      single() { single = "one"; return b; },
      maybeSingle() { single = "maybe"; return b; },
      then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) {
        return Promise.resolve().then(run).then(ok, bad);
      },
    };

    function checkUnique(row: Row, except?: Row) {
      for (const cols of opts.unique?.[table] ?? []) {
        const clash = t(table).find((r) => r !== except && cols.every((c) => r[c] != null && r[c] === row[c]));
        if (clash) return { code: "23505", message: `duplicate key value violates unique constraint (${cols.join(",")})` };
      }
      return null;
    }

    function run() {
      log.push({ table, action });
      if (opts.missingTables?.includes(table)) {
        return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` } };
      }
      const gone = touched.find((c) => opts.missingColumns?.[table]?.includes(c));
      if (gone) return { data: null, error: { code: "42703", message: `column ${table}.${gone} does not exist` } };
      const match = (r: Row) => filters.every((f) => f(r));
      let out: Row[] = [];
      if (action === "select") {
        out = t(table).filter(match);
      } else if (action === "insert") {
        const rows = (Array.isArray(payload) ? payload : [payload!]).map((r) => ({ id: randomUUID(), created_at: new Date().toISOString(), ...r }));
        for (const r of rows) {
          const err = checkUnique(r);
          if (err) return { data: null, error: err };
          t(table).push(r);
        }
        out = rows;
      } else if (action === "update") {
        out = t(table).filter(match);
        const after = opts.triggers?.afterUpdate?.[table];
        for (const r of out) {
          const before = { ...r };
          Object.assign(r, payload);
          after?.(before, r, tables);
        }
      } else if (action === "delete") {
        out = t(table).filter(match);
        tables[table] = t(table).filter((r) => !match(r));
        const after = opts.triggers?.afterDelete?.[table];
        for (const r of out) after?.(r, tables);
      } else {
        const rows = Array.isArray(payload) ? payload : [payload!];
        for (const r of rows) {
          const existing = t(table).find((x) => upsertOn!.every((c) => x[c] === r[c]));
          if (existing) Object.assign(existing, r);
          else t(table).push({ ...r });
        }
        out = rows;
      }
      if (order) {
        const { col, asc } = order;
        out = [...out].sort((a, b) => (String(a[col] ?? "") < String(b[col] ?? "") ? (asc ? -1 : 1) : String(a[col] ?? "") > String(b[col] ?? "") ? (asc ? 1 : -1) : 0));
      }
      if (limit != null) out = out.slice(0, limit);
      const n = out.length;
      if (head) return { data: null, error: null, count: n };
      if (action !== "select" && !returning) return { data: null, error: null, count: count ? n : null };
      const copy = out.map((r) => ({ ...r }));
      if (single === "one") return copy.length === 1 ? { data: copy[0], error: null } : { data: null, error: { message: "JSON object requested, multiple (or no) rows returned" } };
      if (single === "maybe") return { data: copy[0] ?? null, error: null };
      return { data: copy, error: null, count: count ? n : null };
    }
    return b;
  }

  const client = {
    from: (table: string) => builder(table),
    rpc: async (name: string, args: Record<string, unknown>) => {
      const fn = opts.rpc?.[name];
      if (!fn) return { data: null, error: { message: `no rpc ${name}` } };
      return { data: fn(args, tables), error: null };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, tables, log, table: t };
}

/** The Store RPCs, as migration 412 defines them. */
export const storeRpcs = {
  store_take_stock: (args: Record<string, unknown>, db: Record<string, Row[]>) => {
    const v = (db.store_variants ?? []).find((r) => r.id === args.p_variant_id);
    if (!v) return false;
    if (v.stock === null || v.stock === undefined) return true;
    if ((v.stock as number) < (args.p_quantity as number)) return false;
    v.stock = (v.stock as number) - (args.p_quantity as number);
    return true;
  },
  store_register_device: (args: Record<string, unknown>, db: Record<string, Row[]>) => {
    const rows = (db.store_devices ??= []);
    const mine = rows.filter((r) => r.user_id === args.p_user_id && !r.removed_at);
    const same = mine.find((r) => r.device_hash === args.p_device_hash);
    if (same) {
      same.last_seen_at = new Date().toISOString();
      return "ok";
    }
    if (mine.length >= ((args.p_limit as number) ?? 3)) return "limit";
    rows.push({ id: randomUUID(), user_id: args.p_user_id, device_hash: args.p_device_hash, label: args.p_label, created_at: new Date().toISOString(), last_seen_at: new Date().toISOString(), removed_at: null });
    return "ok";
  },
  // One UPDATE ... WHERE used < limit per candidate, oldest first: synchronous
  // here, so overlapping requests in a test can't both take the last slot.
  store_take_pdf_download: (args: Record<string, unknown>, db: Record<string, Row[]>) => {
    const ids = (args.p_entitlement_ids as string[]) ?? [];
    const limit = (args.p_limit as number) ?? 3;
    const used = (r: Row) => (r.pdf_downloads_used as number | undefined) ?? 0;
    const candidates = (db.store_entitlements ?? [])
      .filter((r) => ids.includes(r.id as string) && r.includes_pdf === true && !r.revoked_at && used(r) < limit)
      .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || String(a.id).localeCompare(String(b.id)));
    const row = candidates[0];
    if (!row) return null;
    row.pdf_downloads_used = used(row) + 1;
    return row.id;
  },
  store_return_pdf_download: (args: Record<string, unknown>, db: Record<string, Row[]>) => {
    const row = (db.store_entitlements ?? []).find((r) => r.id === args.p_entitlement_id && ((r.pdf_downloads_used as number) ?? 0) > 0);
    if (!row) return false;
    row.pdf_downloads_used = (row.pdf_downloads_used as number) - 1;
    return true;
  },
  // Only ever sets removed_at, only on the user's own active row.
  store_remove_device: (args: Record<string, unknown>, db: Record<string, Row[]>) => {
    const row = (db.store_devices ?? []).find((r) => r.id === args.p_device_id && r.user_id === args.p_user_id && !r.removed_at);
    if (!row) return false;
    row.removed_at = new Date().toISOString();
    return true;
  },
  // 413: the same checks, order and arithmetic as public.store_apply_coupon.
  // Synchronous, so overlapping requests in a test can't both take the last use.
  store_apply_coupon: (args: Record<string, unknown>, db: Record<string, Row[]>) => {
    const code = String(args.p_code ?? "").trim().toUpperCase();
    if (code.length < 3 || code.length > 40 || !/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(code)) return { outcome: "malformed" };
    const order = (db.store_orders ?? []).find((o) => o.id === args.p_order_id);
    if (!order || order.status !== "pending" || order.coupon_id) return { outcome: "order" };
    const c = (db.store_coupons ?? []).find((r) => r.code === code);
    if (!c) return { outcome: "unknown" };
    if (!c.active) return { outcome: "inactive" };
    if (c.expires_at && new Date(String(c.expires_at)).getTime() <= Date.now()) return { outcome: "expired" };
    const used = (c.used_count as number) ?? 0;
    if (c.max_uses != null && used >= (c.max_uses as number)) return { outcome: "used_up" };
    const items = (db.store_order_items ?? []).filter((i) => i.order_id === order.id && (!c.product_id || i.product_id === c.product_id));
    if (c.product_id && items.length === 0) return { outcome: "wrong_product" };
    const eligible = Math.min(items.reduce((s, i) => s + (i.unit_price_cents as number) * (i.quantity as number), 0), order.subtotal_cents as number);
    const discount = c.percent_off != null ? Math.floor((eligible * (c.percent_off as number)) / 100) : Math.min(c.amount_off_cents as number, eligible);
    if (args.p_expected_discount_cents != null && discount !== args.p_expected_discount_cents) return { outcome: "changed", discount_cents: discount };
    c.used_count = used + 1;
    (db.store_coupon_redemptions ??= []).push({ id: randomUUID(), coupon_id: c.id, order_id: order.id, amount_cents: discount, created_at: new Date().toISOString() });
    const total = (order.subtotal_cents as number) + ((order.delivery_cents as number) ?? 0) - discount;
    Object.assign(order, { coupon_id: c.id, discount_cents: discount, total_cents: total });
    return { outcome: "ok", coupon_id: c.id, discount_cents: discount, total_cents: total };
  },
};

/** 413's release triggers: cancelling or deleting an order removes its
 *  redemption, and removing a redemption gives the use back. Deleting an
 *  order also drops its items (ON DELETE CASCADE). */
export const storeTriggers = {
  afterUpdate: {
    store_orders: (before: Row, after: Row, db: Record<string, Row[]>) => {
      if (after.status === "cancelled" && before.status !== "cancelled" && after.coupon_id) releaseRedemption(after.id, db);
    },
  },
  afterDelete: {
    store_orders: (row: Row, db: Record<string, Row[]>) => {
      releaseRedemption(row.id, db);
      db.store_order_items = (db.store_order_items ?? []).filter((i) => i.order_id !== row.id);
    },
  },
};

function releaseRedemption(orderId: unknown, db: Record<string, Row[]>) {
  const gone = (db.store_coupon_redemptions ?? []).filter((r) => r.order_id === orderId);
  db.store_coupon_redemptions = (db.store_coupon_redemptions ?? []).filter((r) => r.order_id !== orderId);
  for (const r of gone) {
    const c = (db.store_coupons ?? []).find((x) => x.id === r.coupon_id);
    if (c && ((c.used_count as number) ?? 0) > 0) c.used_count = (c.used_count as number) - 1;
  }
}
