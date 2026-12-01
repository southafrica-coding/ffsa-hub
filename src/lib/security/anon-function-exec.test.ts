import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  freeByDay,
  freeCount,
  freeCountForKit,
  freeFrom,
  getProductBySlug as getEquipmentProductBySlug,
  hasEquipmentAccess,
  listedAvailability,
  listProducts,
} from "@/services/equipment";
import {
  getProduct,
  getProductBySlug as getStoreProductBySlug,
  getProductsByIds,
  listPublishedProducts,
  listVariants,
} from "@/services/store";
import { loadStore } from "@/lib/equipment/storefront";
import { readCalendarByToken } from "@/lib/missio/calendar/data";

// Migration 459 revokes anon's EXECUTE on every public function except the
// ones a signed-out visitor's own (anon-key) client still calls: the
// equipment-hire storefront rpcs, has_equipment_access / store_can_view
// (also used by the storefront tables' RLS), and the public Missio calendar
// feed. If a signed-out path starts calling another rpc, add it to 459's
// keep-list on purpose (or move the call to the service-role client), or
// the page breaks for visitors with 42501.

const ROOT = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const MIGRATION = read("supabase/migrations/459_revoke_anon_helper_execute.sql");
const ROLLBACK = read("supabase/rollbacks/459_revoke_anon_helper_execute.sql");
const M458 = read("supabase/migrations/458_tighten_open_rls.sql");

const keepMatch = /keep_anon text\[\] := ARRAY\[([\s\S]*?)\];/.exec(MIGRATION);
const KEEP_SIGNATURES = [...(keepMatch?.[1] ?? "").matchAll(/'public\.([a-z_]+\([a-z_,]*\))'/g)].map((m) => m[1]);
const KEEP_NAMES = new Set(KEEP_SIGNATURES.map((s) => s.slice(0, s.indexOf("("))));

function functionBody(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const open = sql.indexOf("AS $$", start);
  const close = sql.indexOf("$$;", open + 5);
  return sql.slice(start, close + 3);
}

/** A fake Supabase client that records every rpc and table a query names. */
function recordingClient(rows: Record<string, unknown[]> = {}) {
  const tables = new Set<string>();
  const rpcs = new Set<string>();
  return {
    tables,
    rpcs,
    rpc: async (fn: string) => {
      rpcs.add(fn);
      return { data: fn === "has_equipment_access" ? false : [], error: null };
    },
    from(table: string) {
      tables.add(table);
      const result = { data: rows[table] ?? [], error: null };
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        order: () => q,
        in: () => q,
        neq: () => q,
        is: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: (rows[table] ?? [])[0] ?? null, error: null }),
        single: async () => ({ data: (rows[table] ?? [])[0] ?? null, error: null }),
        then: (resolve: (v: typeof result) => unknown) => Promise.resolve(result).then(resolve),
      };
      return q;
    },
  };
}

const KIT = {
  id: "p1",
  slug: "test-kit",
  name: "Test kit",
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

describe("migration 459 keep-list", () => {
  it("is exactly the seven functions signed-out visitors call", () => {
    expect([...KEEP_SIGNATURES].sort()).toEqual(
      [
        "equipment_free_by_day(uuid,date,date)",
        "equipment_free_count(uuid,date,date,uuid)",
        "equipment_free_from(uuid,date,integer,integer)",
        "equipment_listed_availability(date,date)",
        "has_equipment_access()",
        "missio_calendar_feed(text)",
        "store_can_view()",
      ].sort()
    );
  });

  it("never keeps the older role and permission helpers", () => {
    for (const f of [
      "is_admin",
      "has_role",
      "has_any_role",
      "has_permission",
      "has_permission_for",
      "has_event_permission",
      "permitted_event_ids",
      "has_org_role",
      "is_program_staff",
      "is_program_leader",
      "has_schools_access",
      "has_program_view_access",
      "is_active_hub_user",
      "get_my_contact_id",
      "rate_limit_hit",
      "claim_password_reset_slot",
    ]) {
      expect(KEEP_NAMES.has(f), f).toBe(false);
    }
  });

  it("covers every rpc the hire storefront makes as anon", async () => {
    const sb = recordingClient({ equipment_products: [KIT], equipment_kit_parts: [{ part_id: "p2", quantity: 1 }] });
    await loadStore(sb as never, { from: "2026-12-01", to: "2026-12-02" }, { withFreeFrom: true });
    await listProducts(sb as never, { listedOnly: true });
    await getEquipmentProductBySlug(sb as never, "test-kit");
    await hasEquipmentAccess(sb as never);
    await freeCount(sb as never, "p1", "2026-12-01", "2026-12-02");
    await freeByDay(sb as never, "p1", "2026-12-01", "2026-12-31");
    await listedAvailability(sb as never, "2026-12-01", "2026-12-02");
    await freeFrom(sb as never, "p1", "2026-12-03", 1);
    await freeCountForKit(sb as never, "p1", "2026-12-01", "2026-12-02");
    expect(sb.rpcs.size).toBeGreaterThanOrEqual(5);
    for (const fn of sb.rpcs) expect(KEEP_NAMES.has(fn), `${fn} is called by the hire storefront`).toBe(true);
  });

  it("the Hub Store makes no rpc as anon (its RLS needs store_can_view, which is kept)", async () => {
    const sb = recordingClient();
    await listPublishedProducts(sb as never);
    await getStoreProductBySlug(sb as never, "test-book");
    await getProduct(sb as never, "p1");
    await getProductsByIds(sb as never, ["p1"]);
    await listVariants(sb as never, ["p1"]);
    expect([...sb.rpcs]).toEqual([]);
    expect(KEEP_NAMES.has("store_can_view")).toBe(true);
  });

  it("covers the public Missio calendar feed", async () => {
    const sb = recordingClient();
    await readCalendarByToken(sb as never, "A".repeat(43));
    expect([...sb.rpcs]).toEqual(["missio_calendar_feed"]);
    for (const fn of sb.rpcs) expect(KEEP_NAMES.has(fn), fn).toBe(true);
  });

  it("aborts if anon keeps anything else or a policy anon is evaluated under loses a helper", () => {
    expect(MIGRATION).toMatch(/RAISE EXCEPTION '459: anon can still execute: %'/);
    expect(MIGRATION).toMatch(/RAISE EXCEPTION '459: policies anon is evaluated under call functions anon cannot execute: %'/);
    expect(MIGRATION).toMatch(/RAISE EXCEPTION '459: these roles lost EXECUTE: %'/);
    expect(MIGRATION).toMatch(/REVOKE ALL ON ROUTINE %s FROM PUBLIC, anon/);
  });
});

describe("459 has_program_view_access", () => {
  const body459 = functionBody(MIGRATION, "has_program_view_access");
  const body458 = functionBody(M458, "has_program_view_access");

  it("is the 458 body plus visas.manage and visas.follow_up in both key lists", () => {
    const stripped = body459.replace(/,\n\s+'visas\.manage',\n\s+'visas\.follow_up'/g, "");
    expect(stripped).toBe(body458);
    expect(body459.match(/'visas\.manage'/g)).toHaveLength(2);
    expect(body459.match(/'visas\.follow_up'/g)).toHaveLength(2);
  });

  it("keeps SECURITY DEFINER, search_path '' and the active-user check", () => {
    expect(body459).toMatch(/SECURITY DEFINER\nSET search_path = ''/);
    expect(body459).toMatch(/SELECT public\.is_active_hub_user\(\)\n\s+AND \(/);
    expect(body459).not.toMatch(/WHERE up\.user_id = auth\.uid\(\)/);
  });

  it("counts the visas keys the Training gate counts (module 'schools', migration 361)", () => {
    const m361 = read("supabase/migrations/361_visa_rls.sql");
    for (const key of ["visas.manage", "visas.follow_up"]) {
      expect(m361).toMatch(new RegExp(`\\('schools', '${key.replace(".", "\\.")}'`));
    }
  });

  it("the rollback restores the 458 body verbatim", () => {
    expect(functionBody(ROLLBACK, "has_program_view_access")).toBe(body458);
  });
});
