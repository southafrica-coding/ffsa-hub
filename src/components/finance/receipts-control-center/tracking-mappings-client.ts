// Client helpers for GET/PATCH /api/finance/receipts/tracking-mappings (PR #915 contract).
// Kept in the UI folder so src/lib/finance stays untouched.

export const TRACKING_MAPPINGS_URL = "/api/finance/receipts/tracking-mappings";

export interface TrackingMappingOption {
  id: string;
  trackingCategoryId: string;
  trackingCategoryName: string;
  optionId: string;
  optionName: string;
  departmentId: string | null;
}

export interface DepartmentTrackingSuggestion {
  trackingCategoryName: string;
  optionName: string;
  source: "name_match" | "audit";
}

export interface MappingDepartment {
  id: string;
  slug: string;
  name: string;
  mappedTracking: TrackingMappingOption[];
  suggestedTracking: DepartmentTrackingSuggestion | null;
}

export interface MappingCard {
  id: string;
  label: string;
  last4: string | null;
  bankName: string | null;
  isActive: boolean;
  xeroBankAccountCode: string | null;
  xeroBankAccountId: string | null;
  xeroBankAccountName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  departmentTracking: TrackingMappingOption[];
  suggestedTracking: { trackingCategoryName: string; optionName: string } | null;
}

export interface SuggestedCardMapping {
  bankAccountCode: string;
  bankAccountName: string;
  trackingCategoryName: string;
  trackingOptionName: string;
  trackingOptionFound: boolean;
  trackingOptionId: string | null;
  cardIds: string[];
}

export interface TrackingMappingsResponse {
  trackingCategories: string[];
  trackingOptions: TrackingMappingOption[];
  departments: MappingDepartment[];
  cards: MappingCard[];
  suggestedMappings: SuggestedCardMapping[];
}

export type DepartmentMappingInput = {
  departmentId: string;
  options: ({ trackingOptionId: string } | { trackingCategoryName: string; optionName: string })[];
};
export type CardMappingInput = { cardId: string; departmentId?: string | null; xeroBankAccountCode?: string | null };
export interface TrackingMappingsPatch {
  departmentMappings?: DepartmentMappingInput[];
  cardMappings?: CardMappingInput[];
}

export type MappingResult<T> = { ok: true; data: T; status: number } | { ok: false; status: number; message: string };

export const MAPPINGS_UNAVAILABLE = "Department tracking mappings aren't available yet. Please try again later.";

export function mappingsError(status: number, method: "GET" | "PATCH"): string {
  if (status === 0) return "Couldn't reach the Hub right now. Check your connection and try again.";
  if (status === 401) return "Your session has ended. Sign in again to continue.";
  if (status === 403)
    return method === "PATCH"
      ? "Only finance team members can change tracking mappings."
      : "You don't have access to tracking mappings. Ask the finance team if you need it.";
  if (status === 404 || status === 503) return MAPPINGS_UNAVAILABLE;
  if (status === 400) return "Some mappings don't match the Xero tracking options. Check each department has at most one Schools and one Ministries option, then save again.";
  return "Something went wrong on our side. Please try again in a moment.";
}

async function call<T>(method: "GET" | "PATCH", body?: unknown): Promise<MappingResult<T>> {
  try {
    const res = await fetch(
      TRACKING_MAPPINGS_URL,
      method === "GET"
        ? { cache: "no-store" }
        : { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }
    );
    let parsed: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) return { ok: false, status: res.status, message: mappingsError(res.status, method) };
    return { ok: true, data: parsed as T, status: res.status };
  } catch {
    return { ok: false, status: 0, message: mappingsError(0, method) };
  }
}

export const fetchTrackingMappings = () => call<TrackingMappingsResponse>("GET");
export const saveTrackingMappings = (body: TrackingMappingsPatch) =>
  call<TrackingMappingsResponse & { updated: { departments: number; cards: number } }>("PATCH", body);

/** Category buckets shown as the two pickers. */
export const SCHOOLS = "Schools";
export const MINISTRIES = "Ministries";

export const sameCategory = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/** Local edit state per department: option id (cache row id) per category, "" = None. */
export type DepartmentSelection = Record<string, { schools: string; ministries: string }>;

export function selectionFromResponse(data: TrackingMappingsResponse): DepartmentSelection {
  const out: DepartmentSelection = {};
  for (const d of data.departments ?? []) {
    const schools = (d.mappedTracking ?? []).find((o) => sameCategory(o.trackingCategoryName, SCHOOLS));
    const ministries = (d.mappedTracking ?? []).find((o) => sameCategory(o.trackingCategoryName, MINISTRIES));
    out[d.id] = { schools: schools?.id ?? "", ministries: ministries?.id ?? "" };
  }
  return out;
}

export function findOption(data: TrackingMappingsResponse, categoryName: string, optionName: string): TrackingMappingOption | undefined {
  return (data.trackingOptions ?? []).find((o) => sameCategory(o.trackingCategoryName, categoryName) && o.optionName.trim() === optionName.trim());
}

/** Finds the option a department suggestion points at, if it exists in the Xero cache. */
export function suggestionOption(data: TrackingMappingsResponse, d: MappingDepartment): TrackingMappingOption | undefined {
  if (!d.suggestedTracking) return undefined;
  return findOption(data, d.suggestedTracking.trackingCategoryName, d.suggestedTracking.optionName);
}

export function categoryKey(categoryName: string): "schools" | "ministries" | null {
  if (sameCategory(categoryName, SCHOOLS)) return "schools";
  if (sameCategory(categoryName, MINISTRIES)) return "ministries";
  return null;
}

/** Builds the PATCH body: only changed departments, full option set each, [] clears. Max one per category by construction. */
export function buildDepartmentMappings(
  data: TrackingMappingsResponse,
  initial: DepartmentSelection,
  current: DepartmentSelection
): DepartmentMappingInput[] {
  const out: DepartmentMappingInput[] = [];
  for (const d of data.departments ?? []) {
    const a = initial[d.id] ?? { schools: "", ministries: "" };
    const b = current[d.id] ?? { schools: "", ministries: "" };
    if (a.schools === b.schools && a.ministries === b.ministries) continue;
    const options: { trackingOptionId: string }[] = [];
    if (b.schools) options.push({ trackingOptionId: b.schools });
    if (b.ministries) options.push({ trackingOptionId: b.ministries });
    out.push({ departmentId: d.id, options });
  }
  return out;
}
