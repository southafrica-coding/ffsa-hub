// ────────────────────────────────────────────────────────────
// FFSA Hub — the old per-fee Xero invoice (student-fees route)
// ────────────────────────────────────────────────────────────
// Before the billing schedule (migrations 095, 172) a fee record created a
// Xero invoice and had XERO email it, straight away, on assign and on every
// tier change, with no regard for the school's billing settings or any hold.
//
// Since migration 172 every school is either:
//   external       the Hub bills nothing (Xero is the only record), or
//   hub_scheduled  the billing schedule is the only thing that invoices, with
//                  billing_emails_enabled, holds and "Approve and email".
// The old path is wrong for both, so it no longer invoices. The fee record is
// still saved; only the Xero invoice and Xero's email are skipped. Pure.
// ────────────────────────────────────────────────────────────

export interface LegacyFeeSchool {
  billing_mode: string | null;
}

/** Why the fee record must not create (or void and recreate) a Xero invoice. Null = allowed. */
export function legacyFeeInvoiceBlockedReason(school: LegacyFeeSchool | null | undefined): string | null {
  if (!school) return "School not found, so no Xero invoice was created.";
  if (school.billing_mode === "hub_scheduled") {
    return "This school is invoiced from its billing schedule, so the fee record didn't create a Xero invoice.";
  }
  return "This school is billed outside the Hub, so no Xero invoice was created.";
}
