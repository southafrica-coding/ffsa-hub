// ────────────────────────────────────────────────────────────
// FFSA Hub — the old per-fee Xero invoice (student-fees route)
// ────────────────────────────────────────────────────────────
// Before the billing schedule (migrations 095, 172) a fee record created a
// Xero invoice and had XERO email it, straight away, on assign and on every
// tier change, with no regard for the school's billing settings or any hold.
//
// Since migration 172 every school is either:
//   external       not on the new flow. The old path must keep working
//                  exactly as it did, including creating the invoice and
//                  having Xero email it.
//   hub_scheduled  on the new flow. The billing schedule is the only thing
//                  that invoices, with billing_emails_enabled, holds and
//                  "Approve and email". The old path must not create a
//                  second invoice (and must not have Xero email one).
//
// A charge finance put on hold is also blocked, whatever the school's mode,
// so a hold is honoured even if this path is reached.
//
// billing_mode is the flag that marks the new flow — not
// billing_emails_enabled, which only controls whether the schedule emails
// once an invoice exists. FFX is hub_scheduled (emails currently off).
// Pure.
// ────────────────────────────────────────────────────────────

export interface LegacyFeeSchool {
  billing_mode: string | null;
}

export interface LegacyFeeBlockOpts {
  /** True when this student has a billing-schedule charge on hold for the school. */
  onHold?: boolean;
}

/** Why the fee record must not create (or void and recreate) a Xero invoice. Null = allowed. */
export function legacyFeeInvoiceBlockedReason(
  school: LegacyFeeSchool | null | undefined,
  opts?: LegacyFeeBlockOpts
): string | null {
  if (opts?.onHold) {
    return "This charge is on hold, so the fee record didn't create a Xero invoice.";
  }
  if (!school) return "School not found, so no Xero invoice was created.";
  if (school.billing_mode === "hub_scheduled") {
    return "This school is invoiced from its billing schedule, so the fee record didn't create a Xero invoice.";
  }
  // external, or a mode we don't recognise: the old path stays as it was.
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

/**
 * Load the school and any hold on this student's schedule, then decide.
 * A missing on_hold column (migration 476 not applied) is treated as "not
 * held", so an external school's old path keeps working.
 */
export async function loadLegacyFeeInvoiceBlock(
  db: Db,
  opts: { programId: string; enrollmentId?: string | null; userId?: string | null }
): Promise<string | null> {
  const { data: school } = await db.from("programs").select("billing_mode").eq("id", opts.programId).maybeSingle();
  return legacyFeeInvoiceBlockedReason(school as LegacyFeeSchool | null, {
    onHold: await hasHeldScheduleCharge(db, opts),
  });
}

export async function hasHeldScheduleCharge(
  db: Db,
  opts: { programId: string; enrollmentId?: string | null; userId?: string | null }
): Promise<boolean> {
  if (!opts.enrollmentId && !opts.userId) return false;
  try {
    let plans = db.from("student_billing_plans").select("id").eq("program_id", opts.programId);
    plans = opts.enrollmentId ? plans.eq("enrollment_id", opts.enrollmentId) : plans.eq("user_id", opts.userId);
    const { data: planRows, error } = await plans;
    if (error) return false;
    const ids = ((planRows ?? []) as Array<{ id: string }>).map((p) => p.id);
    if (!ids.length) return false;
    const { data: rows, error: holdErr } = await db.from("student_billing_schedule").select("*").in("plan_id", ids);
    if (holdErr) return false;
    return ((rows ?? []) as Array<{ on_hold?: boolean | null }>).some((r) => r.on_hold === true);
  } catch {
    return false;
  }
}
