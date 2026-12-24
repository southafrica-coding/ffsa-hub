// Search (q) for the Finance receipts funnel and CSV export.
// Matching runs in TypeScript over the rows already loaded by the route (after the
// department/date/payment filters), so q is never interpolated into a PostgREST
// filter string and cannot inject filter syntax.

export const MAX_SEARCH_LENGTH = 100;

export interface SearchableReceipt {
  merchant: string | null;
  notes?: string | null;
  decision_note?: string | null;
  amount_cents: number;
  submitted_by: string;
}

export interface SubmitterInfo {
  name?: string | null;
  email?: string | null;
}

/** Read and validate q. Empty -> null (no search). Too long -> error. */
export function parseSearchQuery(raw: string | null): { ok: true; q: string | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, q: null };
  const q = raw.trim();
  if (!q) return { ok: true, q: null };
  if (q.length > MAX_SEARCH_LENGTH) return { ok: false, error: "q must be " + MAX_SEARCH_LENGTH + " characters or fewer" };
  return { ok: true, q };
}

const fold = (s: string | null | undefined) => (s ?? "").toLocaleLowerCase();

/**
 * Parse q as a rand amount when it looks numeric: "1245", "1245.50", "1245.5", "1,245.50", "R1245.50", "R 1 245,50".
 * Returns the digit string of the rand part and the decimals typed (may be empty).
 */
export function parseAmountQuery(q: string): { rands: string; decimals: string | null } | null {
  let t = q.trim().replace(/^r\s*/i, "").replace(/\s+/g, "");
  if (!t) return null;
  // Thousands separators: comma followed by exactly 3 digits (and not the decimal comma).
  if (/^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(t)) t = t.replace(/,/g, "");
  else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(",", ".");
  const m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(t);
  if (!m) return null;
  return { rands: m[1].replace(/^0+(?=\d)/, ""), decimals: m[2] === undefined ? null : m[2] };
}

export function amountMatches(amountCents: number, q: string): boolean {
  const parsed = parseAmountQuery(q);
  if (!parsed) return false;
  const cents = Number(amountCents);
  const rands = Math.floor(cents / 100);
  const frac = String(cents % 100).padStart(2, "0");
  if (String(rands) !== parsed.rands) return false;
  if (parsed.decimals === null || parsed.decimals === "") return true; // "1245" matches 1245.xx
  return frac.startsWith(parsed.decimals); // "1245.5" matches 1245.50-1245.59; "1245.50" matches 1245.50
}

export function matchesReceiptSearch(row: SearchableReceipt, q: string, submitter?: SubmitterInfo | null): boolean {
  const needle = fold(q);
  if (!needle) return true;
  const haystacks = [row.merchant, row.notes, row.decision_note, submitter?.name, submitter?.email, row.submitted_by];
  if (haystacks.some((h) => fold(h).includes(needle))) return true;
  return amountMatches(row.amount_cents, q);
}

/** Load submitter display name + email for search matching. */
export async function loadSubmitterInfo(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: { from: (t: string) => any },
  userIds: readonly string[]
): Promise<Map<string, SubmitterInfo>> {
  const map = new Map<string, SubmitterInfo>();
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  if (!unique.length) return map;
  try {
    const { data } = await admin.from("users").select("id, first_name, last_name, preferred_name, email").in("id", unique);
    for (const u of (data ?? []) as Array<{ id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null; email?: string | null }>) {
      const name = ((u.preferred_name?.trim() || u.first_name?.trim() || "") + " " + (u.last_name?.trim() || "")).trim();
      map.set(u.id, { name: name || null, email: u.email ?? null });
    }
  } catch {
    // Search still works on receipt fields if the user lookup fails.
  }
  return map;
}
