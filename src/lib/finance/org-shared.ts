// The pure half of lib/finance/orgs.ts: types, labels and rules with no
// database or auth imports, so client components can use them without
// pulling the service-role client into a browser bundle. orgs.ts re-exports
// all of it, so server callers are unchanged.

export type FinanceOrgKey = "npc" | "usa";
export type FinanceRecordCurrency = "ZAR" | "USD";

export const FINANCE_PROJECT_TYPES = ["ministry", "event", "asset"] as const;
export type FinanceProjectType = (typeof FINANCE_PROJECT_TYPES)[number];

export const FINANCE_PROJECT_TYPE_LABELS: Record<FinanceProjectType, string> = {
  ministry: "Ministry",
  event: "Event",
  asset: "Asset",
};

export type FinanceOrg = {
  id: string;
  key: FinanceOrgKey;
  name: string;
  xero_region: "za" | "us";
  record_currency: FinanceRecordCurrency;
  projects_category_name: string;
  is_active: boolean;
};

export type FinanceProject = {
  id: string;
  org_id: string;
  name: string;
  sort_order: number | null;
  project_type: FinanceProjectType | null;
  linked_project_id: string | null;
  notes: string | null;
  is_active: boolean;
  archived_at: string | null;
  /** The mirrored Xero option (migration 291). null = not linked to Xero yet. */
  xero_tracking_option_id?: string | null;
  /** The linked option's state in Xero, when listed with listFinanceProjects. */
  xero_option?: { status: string; missing_since: string | null } | null;
};

// ────────────────────────────────────────────────────────────
// Rules
// ────────────────────────────────────────────────────────────

/**
 * Which finance org a payment belongs to: the payment's own choice, else the
 * event's, else null.
 *
 * null means "finance org not chosen yet" — show it as such and ask. Never
 * fill it in from the currency (rand can go to either org) and never assume
 * a default org.
 */
export function resolveFinanceOrgId(input: {
  paymentOrgId?: string | null;
  eventOrgId?: string | null;
}): string | null {
  return input.paymentOrgId ?? input.eventOrgId ?? null;
}

/** The currency an org keeps its records in. FF USA Inc is always USD. */
export function recordCurrencyForOrg(
  org: FinanceOrgKey | { key: FinanceOrgKey }
): FinanceRecordCurrency {
  const key = typeof org === "string" ? org : org.key;
  return key === "usa" ? "USD" : "ZAR";
}
