import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  freeCountForKit,
  getEquipmentSettings,
  getProductBySlug as getEquipmentProductBySlug,
  listCategories,
  listProductPhotos,
  listProducts,
  listRelatedIds,
} from "@/services/equipment";
import {
  getProduct,
  getProductBySlug as getStoreProductBySlug,
  getProductsByIds,
  listPublishedProducts,
  listVariants,
} from "@/services/store";
import { loadStore } from "@/lib/equipment/storefront";

// Migration 457 removes anon's grants on every public table, view and
// sequence except the ones the signed-out storefronts read through the
// visitor's own (anon-key) client: the Hub Store (/store, /api/store/*) and
// equipment hire (/hire, /api/public/hire-request). Every other public page
// and public API uses the service-role client. If a storefront read starts
// touching a new table, it must be added to 457's keep-list on purpose (or
// moved to the service-role client), or the page breaks for visitors.

const ROOT = path.resolve(__dirname, "../../..");
const MIGRATION = readFileSync(path.join(ROOT, "supabase/migrations/457_revoke_anon_table_grants.sql"), "utf8");
const ROLLBACK = readFileSync(path.join(ROOT, "supabase/rollbacks/457_revoke_anon_table_grants.sql"), "utf8");

function arrayLiteral(name: string): string[] {
  const m = new RegExp(`${name} text\\[\\] := ARRAY\\[([\\s\\S]*?)\\];`).exec(MIGRATION);
  expect(m, name).not.toBeNull();
  return [...m![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
}

const KEEP_SELECT = arrayLiteral("keep_select");
const KEEP_COLUMNS = arrayLiteral("keep_columns");
const KEEP = new Set([...KEEP_SELECT, ...KEEP_COLUMNS]);

/** A fake Supabase client that records every table (and embedded table) a query names. */
function recordingClient(rows: Record<string, unknown[]> = {}) {
  const tables = new Set<string>();
  const rpcs = new Set<string>();
  return {
    tables,
    rpcs,
    rpc: async (fn: string) => {
      rpcs.add(fn);
      return { data: [], error: null };
    },
    from(table: string) {
      tables.add(table);
      const result = { data: rows[table] ?? [], error: null };
      const q: Record<string, unknown> = {
        select(cols: string) {
          for (const m of cols.matchAll(/:?([a-z_]+)(?:![a-z_]+)?\(/g)) tables.add(m[1]);
          return q;
        },
        eq: () => q,
        order: () => q,
        in: () => q,
        neq: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: (rows[table] ?? [])[0] ?? null, error: null }),
        single: async () => ({ data: (rows[table] ?? [])[0] ?? null, error: null }),
        then: (resolve: (v: typeof result) => unknown) => Promise.resolve(result).then(resolve),
      };
      return q;
    },
  };
}

const PRODUCT = {
  id: "p1",
  slug: "test-speaker",
  name: "Test speaker",
  brand: null,
  model: null,
  store_category_id: null,
  is_kit: true,
  is_listed: true,
  can_leave_building: true,
  price_day_cents: 10000,
  price_weekend_cents: null,
  price_week_cents: null,
  deposit_cents: 0,
  internal_day_cents: 0,
};

describe("migration 457 keep-list", () => {
  it("is exactly the storefront tables", () => {
    expect([...KEEP_SELECT].sort()).toEqual(
      [
        "equipment_categories",
        "equipment_kit_parts",
        "equipment_product_photos",
        "equipment_related",
        "equipment_settings",
        "store_products",
        "store_variants",
      ].sort()
    );
    expect(KEEP_COLUMNS).toEqual(["equipment_products"]);
  });

  it("never keeps users, contacts or any token table", () => {
    for (const t of ["users", "contacts", "xero_tokens", "slack_user_tokens", "google_calendar_tokens", "user_labels", "user_label_assignments"]) {
      expect(KEEP.has(t), t).toBe(false);
    }
  });

  it("covers every table the hire storefront reads as anon", async () => {
    const sb = recordingClient({ equipment_products: [PRODUCT] });
    await loadStore(sb as never, { from: "2026-12-01", to: "2026-12-02" }, { withFreeFrom: true });
    await listProducts(sb as never, { listedOnly: true });
    await getEquipmentProductBySlug(sb as never, "test-speaker");
    await listCategories(sb as never, { visibleOnly: true });
    await getEquipmentSettings(sb as never);
    await listProductPhotos(sb as never, ["p1"]);
    await freeCountForKit(sb as never, "p1", "2026-12-01", "2026-12-02");
    await listRelatedIds(sb as never, "p1");
    expect(sb.tables.size).toBeGreaterThan(4);
    for (const t of sb.tables) expect(KEEP.has(t), `${t} is read by the hire storefront`).toBe(true);
  });

  it("covers every table the Hub Store reads as anon", async () => {
    const sb = recordingClient();
    await listPublishedProducts(sb as never);
    await getStoreProductBySlug(sb as never, "test-book");
    await getProduct(sb as never, "p1");
    await getProductsByIds(sb as never, ["p1"]);
    await listVariants(sb as never, ["p1"]);
    expect(sb.tables.size).toBeGreaterThan(0);
    for (const t of sb.tables) expect(KEEP.has(t), `${t} is read by the Hub Store`).toBe(true);
  });
});

describe("rollback 457", () => {
  const entries = [...ROLLBACK.matchAll(/^\s+\('([a-z0-9_]+)', '([rvS])', '(\{[^']+\})'\)/gm)];

  it("restores all 251 objects anon could reach on prod (237 tables, 6 views, 8 sequences)", () => {
    expect(entries).toHaveLength(251);
    expect(entries.filter((e) => e[2] === "r")).toHaveLength(237);
    expect(entries.filter((e) => e[2] === "v")).toHaveLength(6);
    expect(entries.filter((e) => e[2] === "S")).toHaveLength(8);
    for (const e of entries) expect(e[3], e[1]).toMatch(/[{,]anon=/);
  });
});
