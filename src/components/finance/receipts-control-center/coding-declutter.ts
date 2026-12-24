import type { XeroTrackingOptionDto } from "@/lib/finance/base-receipts-client";

export interface TrackingGroup {
  label: string;
  options: XeroTrackingOptionDto[];
}

const ORDER = ["Schools", "Ministries"];

/**
 * Groups Xero tracking options by category for the coding picker.
 * Fire & Fragrance SA NPC has two categories, Schools and Ministries; they come first
 * (Schools is used most), then any other categories alphabetically, then "Other".
 */
export function groupTrackingOptions(options: XeroTrackingOptionDto[] | null | undefined): TrackingGroup[] {
  const byLabel = new Map<string, XeroTrackingOptionDto[]>();
  for (const o of options ?? []) {
    const raw = (o.categoryName ?? "").trim();
    const known = ORDER.find((k) => k.toLowerCase() === raw.toLowerCase());
    const label = known ?? (raw || "Other");
    const list = byLabel.get(label) ?? [];
    list.push(o);
    byLabel.set(label, list);
  }
  const rank = (label: string) => {
    const i = ORDER.indexOf(label);
    if (i >= 0) return i;
    return label === "Other" ? ORDER.length + 1 : ORDER.length;
  };
  return [...byLabel.entries()]
    .map(([label, opts]) => ({ label, options: [...opts].sort((a, b) => a.optionName.localeCompare(b.optionName)) }))
    .sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
}

export { CARD_RECONCILIATION_COPY } from "@/components/departments/receipts/receipts-ui-shared";

/** Batch-approve item whose Xero step was skipped because card spend is reconciled from the bank feed (#915). */
export function isBankFeedSkipped(result: { approved: boolean; xero?: { skipped?: string; xeroSyncStatus?: string } | undefined }): boolean {
  return Boolean(result.approved) && (result.xero?.xeroSyncStatus === "skipped_bank_feed" || result.xero?.skipped === "skipped_bank_feed");
}

export function countBankFeedSkipped(
  results: { approved: boolean; xero?: { skipped?: string; xeroSyncStatus?: string } | undefined }[]
): number {
  return results.filter(isBankFeedSkipped).length;
}

/** Calm info copy (never an error): the receipt stays approved and coded in the Hub. */
export function bankFeedSkippedNote(count: number): string | null {
  if (count <= 0) return null;
  return (
    (count === 1 ? "1 Base bank card receipt was" : `${count} Base bank card receipts were`) +
    " kept in Hub for FNB bank-feed reconciliation, so Xero doesn't get a duplicate entry."
  );
}
