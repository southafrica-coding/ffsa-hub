import { createAdminClient } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { badRequest, readJson } from "@/lib/departments/http";
import { isMissingSchemaError, isUuid, optionalUuid, NOT_SET_UP, type Db } from "@/lib/departments/receipts-545";
import {
  BANK_ACCOUNT_TRACKING_SUGGESTIONS,
  DEPARTMENT_TRACKING_SUGGESTIONS,
  trackingByOptionName,
  type MapperTrackingOption,
} from "@/lib/departments/receipt-xero-mapper";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { financeDbError } from "../_lib";

export const dynamic = "force-dynamic";

interface TrackingRow extends MapperTrackingOption {
  id: string;
}
interface DeptRow {
  id: string;
  slug: string;
  name: string;
  is_active?: boolean | null;
}
interface CardRow {
  id: string;
  label: string;
  last4: string | null;
  bank_name: string | null;
  xero_bank_account_code: string | null;
  xero_bank_account_id: string | null;
  department_id: string | null;
  is_active: boolean;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

async function loadAll(admin: Db) {
  const [tracking, depts, cards, accounts] = await Promise.all([
    admin.from("xero_tracking_cache").select("id, tracking_category_id, category_name, option_id, option_name, department_id").order("category_name", { ascending: true }),
    admin.from("staff_ministries").select("id, slug, name, is_active").order("name", { ascending: true }),
    admin.from("base_payment_cards").select("id, label, last4, bank_name, xero_bank_account_code, xero_bank_account_id, department_id, is_active").order("label", { ascending: true }),
    admin.from("xero_account_cache").select("code, name, type, status"),
  ]);
  return {
    error: tracking.error ?? depts.error ?? cards.error ?? accounts.error ?? null,
    tracking: (tracking.data ?? []) as TrackingRow[],
    departments: (depts.data ?? []) as DeptRow[],
    cards: (cards.data ?? []) as CardRow[],
    accounts: (accounts.data ?? []) as Array<{ code: string; name: string; type: string | null; status: string | null }>,
  };
}

function optionDto(t: TrackingRow) {
  return {
    id: t.id,
    trackingCategoryId: t.tracking_category_id,
    trackingCategoryName: t.category_name,
    optionId: t.option_id,
    optionName: t.option_name,
    departmentId: t.department_id ?? null,
  };
}

function buildResponse(d: Awaited<ReturnType<typeof loadAll>>) {
  const deptName = new Map(d.departments.map((x) => [x.id, x.name]));
  const acctName = new Map(d.accounts.map((a) => [a.code, a.name]));
  const trackingOptions = d.tracking.map(optionDto);
  const categories = Array.from(new Set(d.tracking.map((t) => t.category_name))).sort();

  const departments = d.departments
    .filter((x) => x.is_active !== false)
    .map((x) => {
      const mapped = d.tracking.filter((t) => t.department_id === x.id).map(optionDto);
      let suggested: { trackingCategoryName: string; optionName: string; source: string } | null = null;
      if (!mapped.length) {
        const byName = d.tracking.find((t) => norm(t.option_name) === norm(x.name));
        const builtin = DEPARTMENT_TRACKING_SUGGESTIONS.find((s) => norm(s.departmentName) === norm(x.name));
        const builtinHit = builtin ? trackingByOptionName(d.tracking, builtin.trackingOption, builtin.trackingCategory) : null;
        if (byName) suggested = { trackingCategoryName: byName.category_name, optionName: byName.option_name, source: "name_match" };
        else if (builtinHit) suggested = { trackingCategoryName: builtinHit.category_name, optionName: builtinHit.option_name, source: "audit" };
      }
      return { id: x.id, slug: x.slug, name: x.name, mappedTracking: mapped, suggestedTracking: suggested };
    });

  const cards = d.cards.map((c) => {
    const code = c.xero_bank_account_code?.trim() || null;
    const sug = code ? BANK_ACCOUNT_TRACKING_SUGGESTIONS.find((b) => b.bankAccountCode === code) : undefined;
    const sugHit = sug?.trackingOption ? trackingByOptionName(d.tracking, sug.trackingOption, sug.trackingCategory) : null;
    const deptMapped = c.department_id ? d.tracking.filter((t) => t.department_id === c.department_id).map(optionDto) : [];
    return {
      id: c.id,
      label: c.label,
      last4: c.last4,
      bankName: c.bank_name,
      isActive: c.is_active,
      xeroBankAccountCode: code,
      xeroBankAccountId: c.xero_bank_account_id,
      xeroBankAccountName: code ? acctName.get(code) ?? null : null,
      departmentId: c.department_id,
      departmentName: c.department_id ? deptName.get(c.department_id) ?? null : null,
      departmentTracking: deptMapped,
      suggestedTracking: sugHit ? { trackingCategoryName: sugHit.category_name, optionName: sugHit.option_name } : null,
    };
  });

  const suggestedMappings = BANK_ACCOUNT_TRACKING_SUGGESTIONS.map((s) => {
    const hit = s.trackingOption ? trackingByOptionName(d.tracking, s.trackingOption, s.trackingCategory) : null;
    return {
      bankAccountCode: s.bankAccountCode,
      bankAccountName: acctName.get(s.bankAccountCode) ?? s.bankAccountName,
      trackingCategoryName: s.trackingCategory,
      trackingOptionName: s.trackingOption,
      trackingOptionFound: !!hit,
      trackingOptionId: hit?.option_id ?? null,
      cardIds: d.cards.filter((c) => c.xero_bank_account_code?.trim() === s.bankAccountCode).map((c) => c.id),
    };
  });

  return { trackingCategories: categories, trackingOptions, departments, cards, suggestedMappings };
}

/**
 * GET /api/finance/receipts/tracking-mappings — finance readers.
 * Tracking options (Ministries + Schools), department mappings, cards, and audit-based suggestions.
 */
export async function GET() {
  const fin = await openFinance("read");
  if (!isFinanceOpen(fin)) return fin.response;
  const d = await loadAll(createAdminClient() as Db);
  if (d.error) return financeDbError(d.error);
  return NextResponse.json(buildResponse(d));
}

/**
 * PATCH /api/finance/receipts/tracking-mappings — finance staff.
 * {
 *   departmentMappings?: [{ departmentId, options: [{ trackingOptionId: xero_tracking_cache.id } | { trackingCategoryName, optionName }] }]
 *     options lists the tracking options mapped to the department (at most one per category, Ministries and/or Schools);
 *     options: [] clears the department's mappings.
 *   cardMappings?: [{ cardId, departmentId?: uuid | null, xeroBankAccountCode?: string | null }]
 * }
 */
export async function PATCH(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const parsed = await readJson(request);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") return badRequest("Invalid JSON body");
  const b = parsed.value as Record<string, unknown>;
  const deptMaps = b.departmentMappings ?? b.department_mappings;
  const cardMaps = b.cardMappings ?? b.card_mappings;
  if (deptMaps === undefined && cardMaps === undefined) return badRequest("Send departmentMappings and/or cardMappings");
  if (deptMaps !== undefined && !Array.isArray(deptMaps)) return badRequest("departmentMappings must be an array");
  if (cardMaps !== undefined && !Array.isArray(cardMaps)) return badRequest("cardMappings must be an array");

  const admin = createAdminClient() as Db;
  const d = await loadAll(admin);
  if (d.error) return financeDbError(d.error);
  const deptIds = new Set(d.departments.map((x) => x.id));

  // Validate everything before writing anything.
  const deptPlan: Array<{ departmentId: string; optionRowIds: string[] }> = [];
  for (const raw of (deptMaps ?? []) as unknown[]) {
    if (!raw || typeof raw !== "object") return badRequest("Each departmentMappings item must be an object");
    const m = raw as Record<string, unknown>;
    const departmentId = m.departmentId ?? m.department_id;
    if (!isUuid(departmentId) || !deptIds.has(departmentId)) return badRequest("departmentId must be an existing department");
    const options = m.options ?? [];
    if (!Array.isArray(options)) return badRequest("options must be an array");
    if (options.length > 2) return badRequest("A department can map to at most one option per tracking category");
    const rowIds: string[] = [];
    const cats = new Set<string>();
    for (const o of options) {
      if (!o || typeof o !== "object") return badRequest("Each option must be an object");
      const oo = o as Record<string, unknown>;
      const rowId = oo.trackingOptionId ?? oo.tracking_option_id ?? oo.id;
      let row: TrackingRow | undefined;
      if (rowId !== undefined) {
        row = d.tracking.find((t) => t.id === rowId);
      } else {
        const cat = oo.trackingCategoryName ?? oo.tracking_category_name;
        const name = oo.optionName ?? oo.option_name;
        if (typeof cat !== "string" || typeof name !== "string") return badRequest("Each option needs trackingOptionId or trackingCategoryName + optionName");
        row = d.tracking.find((t) => norm(t.category_name) === norm(cat) && norm(t.option_name) === norm(name));
      }
      if (!row) return badRequest("Tracking option not found in the Xero tracking cache");
      if (cats.has(norm(row.category_name))) return badRequest("A department can map to at most one option per tracking category");
      cats.add(norm(row.category_name));
      rowIds.push(row.id);
    }
    deptPlan.push({ departmentId, optionRowIds: rowIds });
  }

  const cardPlan: Array<{ cardId: string; patch: Record<string, unknown> }> = [];
  for (const raw of (cardMaps ?? []) as unknown[]) {
    if (!raw || typeof raw !== "object") return badRequest("Each cardMappings item must be an object");
    const m = raw as Record<string, unknown>;
    const cardId = m.cardId ?? m.card_id;
    if (!isUuid(cardId) || !d.cards.some((c) => c.id === cardId)) return badRequest("cardId must be an existing base card");
    const patch: Record<string, unknown> = {};
    const dep = m.departmentId !== undefined ? m.departmentId : m.department_id;
    if (dep !== undefined) {
      const v = optionalUuid(dep);
      if (!v.ok) return badRequest("departmentId must be a uuid or null");
      if (v.value && !deptIds.has(v.value)) return badRequest("departmentId must be an existing department");
      patch.department_id = v.value;
    }
    const code = m.xeroBankAccountCode !== undefined ? m.xeroBankAccountCode : m.xero_bank_account_code;
    if (code !== undefined) {
      if (code !== null && (typeof code !== "string" || code.trim().length > 50)) return badRequest("xeroBankAccountCode must be a string of 50 characters or fewer, or null");
      patch.xero_bank_account_code = typeof code === "string" ? code.trim() || null : null;
    }
    if (!Object.keys(patch).length) return badRequest("Each cardMappings item needs departmentId and/or xeroBankAccountCode");
    cardPlan.push({ cardId, patch });
  }

  for (const p of deptPlan) {
    // Clear this department's current mappings, then map the chosen options.
    const { error: clearErr } = await admin.from("xero_tracking_cache").update({ department_id: null }).eq("department_id", p.departmentId);
    if (clearErr) return financeDbError(clearErr);
    for (const rowId of p.optionRowIds) {
      const { error } = await admin.from("xero_tracking_cache").update({ department_id: p.departmentId }).eq("id", rowId);
      if (error) return financeDbError(error);
    }
  }
  for (const p of cardPlan) {
    const { error } = await admin.from("base_payment_cards").update(p.patch).eq("id", p.cardId);
    if (error) return financeDbError(error);
  }

  const after = await loadAll(admin);
  if (after.error) return isMissingSchemaError(after.error) ? NextResponse.json({ error: NOT_SET_UP }, { status: 503 }) : financeDbError(after.error);
  return NextResponse.json({ ...buildResponse(after), updated: { departments: deptPlan.length, cards: cardPlan.length } });
}
