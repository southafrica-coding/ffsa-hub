// ────────────────────────────────────────────────────────────
// FFSA Hub — "Approve and email": the rules, with no database or Xero
// ────────────────────────────────────────────────────────────
// A school whose billing emails are off (FFX) gets its invoices as Xero
// drafts, or held as needs_decision. Finance picks charges, reads a preview
// with one pass/fail per check, confirms, and the Hub then approves and
// emails them one student at a time. This file decides what a selection
// becomes and whether each piece may go. Pure, so it is tested directly.
// ────────────────────────────────────────────────────────────

import type { XeroStudentInvoice } from "@/services/xero";

/** A second attempt inside this window is refused (double click, second tab). */
export const APPROVE_CLAIM_COOLDOWN_MINUTES = 10;

export type ApproveKind = "held" | "draft";
/** What Send will do for this invoice. */
export type ApproveAction = "create_approved" | "approve_existing" | "email_only";

export interface ApproveCharge {
  id: string;
  plan_id: string;
  status: string;
  label: string;
  amount_zar: number | string;
  due_date: string;
  xero_item_code: string | null;
  xero_tracking_option?: string | null;
  xero_invoice_id: string | null;
  xero_invoice_number: string | null;
  on_hold: boolean | null;
  approval_claimed_at: string | null;
  plan: {
    id: string;
    program_id: string;
    xero_region: "za" | "us" | null;
    user: {
      id: string;
      email: string | null;
      first_name: string | null;
      last_name: string | null;
      nationality: string | null;
    } | null;
  };
}

/** One invoice: a held charge (a new invoice each), or every row on one Xero draft. */
export interface ApproveUnit {
  key: string;
  kind: ApproveKind;
  chargeIds: string[];
  charges: ApproveCharge[];
  planId: string;
  programId: string;
  userId: string | null;
  studentName: string;
  firstName: string;
  email: string | null;
  dueDate: string;
  amount: number;
  itemCodes: string[];
  /** The reference the invoice run gives a new invoice: FFSA-<plan8>-<due date>. */
  reference: string;
  xeroInvoiceId: string | null;
  xeroInvoiceNumber: string | null;
}

export interface Rejected {
  chargeId: string;
  reason: string;
}

export const studentNameOf = (u: ApproveCharge["plan"]["user"]) =>
  [u?.first_name, u?.last_name].filter(Boolean).join(" ").trim() || "Student";

export const referenceFor = (planId: string, dueDate: string) => `FFSA-${String(planId).slice(0, 8)}-${dueDate}`;

export const isClaimFresh = (claimedAt: string | null | undefined, nowMs: number) =>
  !!claimedAt && nowMs - new Date(claimedAt).getTime() < APPROVE_CLAIM_COOLDOWN_MINUTES * 60_000;

/**
 * Turn the picked charges into invoices.
 *
 * - needs_decision with no Xero invoice → one new invoice per charge (the
 *   "issue separately" outcome of migration 173).
 * - generated with a Xero invoice → the whole draft: every row on that
 *   invoice (`siblings`), even if only one was picked, because approving a
 *   Xero invoice approves all of its lines.
 * - anything else is refused with a reason, never silently dropped.
 *
 * Units come back ordered by student, so Send works one student at a time.
 */
export function buildUnits(
  picked: ApproveCharge[],
  siblings: ApproveCharge[] = []
): { units: ApproveUnit[]; rejected: Rejected[] } {
  const units: ApproveUnit[] = [];
  const rejected: Rejected[] = [];
  const drafts = new Map<string, ApproveCharge[]>();

  for (const c of picked) {
    if (c.on_hold) {
      rejected.push({ chargeId: c.id, reason: "On hold. Lift the hold first." });
    } else if (c.status === "needs_decision" && !c.xero_invoice_id) {
      units.push(unitOf("held", [c]));
    } else if (c.status === "generated" && c.xero_invoice_id) {
      if (!drafts.has(c.xero_invoice_id)) drafts.set(c.xero_invoice_id, []);
    } else if (c.xero_invoice_id && c.status !== "generated") {
      rejected.push({ chargeId: c.id, reason: `Already ${c.status}. Nothing to approve.` });
    } else {
      rejected.push({ chargeId: c.id, reason: `A ${c.status} charge can't be approved here.` });
    }
  }

  for (const invoiceId of drafts.keys()) {
    const rows = uniqById([...picked, ...siblings].filter((r) => r.xero_invoice_id === invoiceId));
    const notDraft = rows.filter((r) => r.status !== "generated");
    const held = rows.filter((r) => r.on_hold);
    if (notDraft.length || held.length) {
      for (const r of rows.filter((x) => picked.some((p) => p.id === x.id))) {
        rejected.push({
          chargeId: r.id,
          reason: held.length
            ? "Another charge on the same Xero invoice is on hold."
            : "Another charge on the same Xero invoice is already sent or paid.",
        });
      }
      continue;
    }
    units.push(unitOf("draft", rows));
  }

  units.sort((a, b) => a.studentName.localeCompare(b.studentName) || a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
  return { units, rejected };
}

function uniqById(rows: ApproveCharge[]) {
  const seen = new Map<string, ApproveCharge>();
  for (const r of rows) if (!seen.has(r.id)) seen.set(r.id, r);
  return [...seen.values()];
}

function unitOf(kind: ApproveKind, rows: ApproveCharge[]): ApproveUnit {
  const first = rows[0];
  const user = first.plan.user;
  const dueDate = rows.map((r) => r.due_date).sort()[0];
  return {
    key: kind === "held" ? `held:${first.id}` : `draft:${first.xero_invoice_id}`,
    kind,
    chargeIds: rows.map((r) => r.id),
    charges: rows,
    planId: first.plan_id,
    programId: first.plan.program_id,
    userId: user?.id ?? null,
    studentName: studentNameOf(user),
    firstName: user?.first_name ?? "",
    email: user?.email?.trim() || null,
    dueDate,
    amount: rows.reduce((s, r) => s + Number(r.amount_zar), 0),
    itemCodes: [...new Set(rows.map((r) => r.xero_item_code).filter((x): x is string => !!x))],
    reference: referenceFor(first.plan_id, dueDate),
    xeroInvoiceId: first.xero_invoice_id,
    xeroInvoiceNumber: first.xero_invoice_number,
  };
}

// ── Checks ──────────────────────────────────────────────────

export type CheckKey = "state" | "contact_email" | "no_duplicate" | "not_suppressed" | "template" | "draft_matches";

export interface Check {
  key: CheckKey;
  label: string;
  pass: boolean;
  detail: string;
}

export interface CheckContext {
  /** The school is billed by the Hub (billing_mode = hub_scheduled). */
  hubBilled: boolean;
  /** Xero read for this student's Hub email, in their organisation. */
  xero: { invoices: XeroStudentInvoice[]; contactCount: number; error: string | null };
  suppressed: boolean;
  /** The school's email template for this organisation, if any. */
  templateName: string | null;
  /** The Hub has already emailed this Xero invoice (email ledger). */
  alreadyEmailed: boolean;
  nowMs: number;
}

export interface UnitVerdict {
  checks: Check[];
  ok: boolean;
  action: ApproveAction | null;
}

const CHECK_LABEL: Record<CheckKey, string> = {
  state: "Still held or a draft, and not invoiced yet",
  contact_email: "Xero contact email matches the Hub email",
  no_duplicate: "No duplicate invoice in Xero",
  not_suppressed: "Email address isn't suppressed",
  template: "School email template",
  draft_matches: "Draft matches the charge",
};

const check = (key: CheckKey, pass: boolean, detail: string): Check => ({ key, label: CHECK_LABEL[key], pass, detail });
const ACTIVE_XERO = new Set(["DRAFT", "SUBMITTED", "AUTHORISED", "PAID"]);

/** Every check for one invoice, each with its own pass or fail. Reads nothing. */
export function evaluateUnit(unit: ApproveUnit, ctx: CheckContext): UnitVerdict {
  const checks: Check[] = [];
  const claimed = unit.charges.some((c) => isClaimFresh(c.approval_claimed_at, ctx.nowMs));
  const xeroOk = !ctx.xero.error;
  const own = unit.xeroInvoiceId ? ctx.xero.invoices.find((i) => i.invoiceId === unit.xeroInvoiceId) ?? null : null;
  let action: ApproveAction | null = null;

  // 1. State
  if (!ctx.hubBilled) {
    checks.push(check("state", false, "This school is billed outside the Hub."));
  } else if (claimed) {
    checks.push(check("state", false, `Another approve started in the last ${APPROVE_CLAIM_COOLDOWN_MINUTES} minutes. Wait, then check again.`));
  } else if (unit.charges.some((c) => c.on_hold)) {
    checks.push(check("state", false, "On hold."));
  } else if (unit.kind === "held") {
    const ok = unit.charges.every((c) => c.status === "needs_decision" && !c.xero_invoice_id);
    checks.push(check("state", ok, ok ? "Held, with no Xero invoice. A new invoice will be created, approved." : "No longer held, or already has a Xero invoice."));
    if (ok) action = "create_approved";
  } else if (!unit.charges.every((c) => c.status === "generated" && c.xero_invoice_id === unit.xeroInvoiceId)) {
    checks.push(check("state", false, "No longer a draft in the Hub."));
  } else if (ctx.alreadyEmailed) {
    checks.push(check("state", false, "The Hub has already emailed this invoice."));
  } else if (!xeroOk) {
    checks.push(check("state", false, "Couldn't read Xero, so the draft's status is unknown."));
  } else if (!own) {
    checks.push(check("state", false, "Couldn't find this invoice on the Xero contact with the Hub email."));
  } else if (own.status === "DRAFT" || own.status === "SUBMITTED") {
    checks.push(check("state", true, `${unit.xeroInvoiceNumber ?? "Invoice"} is a ${own.status.toLowerCase()} in Xero. It will be approved, not recreated.`));
    action = "approve_existing";
  } else if (own.status === "AUTHORISED" && !own.sentToContact) {
    checks.push(check("state", true, `${unit.xeroInvoiceNumber ?? "Invoice"} is already approved in Xero but was never sent. It will be emailed only.`));
    action = "email_only";
  } else {
    checks.push(
      check("state", false, own.sentToContact ? "Xero shows this invoice as already sent." : `It is ${own.status} in Xero.`)
    );
  }

  // 2. Contact email
  if (!unit.email) {
    checks.push(check("contact_email", false, "No Hub email on file."));
  } else if (!xeroOk) {
    checks.push(check("contact_email", false, `Couldn't read Xero: ${ctx.xero.error}`));
  } else if (ctx.xero.contactCount > 1) {
    checks.push(check("contact_email", false, `${ctx.xero.contactCount} Xero contacts have this email. Merge them in Xero first.`));
  } else if (unit.kind === "draft") {
    checks.push(
      own
        ? check("contact_email", true, "The draft is on the Xero contact with the Hub email.")
        : check("contact_email", false, "The draft is on a Xero contact whose email isn't the Hub email.")
    );
  } else {
    checks.push(
      check(
        "contact_email",
        true,
        ctx.xero.contactCount === 1 ? "The Xero contact has the Hub email." : "No Xero contact yet. One will be created with the Hub email."
      )
    );
  }

  // 3. Duplicates: same reference or same item code on another live invoice.
  if (!xeroOk || !unit.email) {
    checks.push(check("no_duplicate", false, xeroOk ? "No Hub email, so Xero can't be checked." : "Couldn't read Xero."));
  } else {
    const dupes = ctx.xero.invoices.filter(
      (i) =>
        i.invoiceId !== unit.xeroInvoiceId &&
        ACTIVE_XERO.has(i.status) &&
        ((i.reference ?? "").trim() === unit.reference || i.lines.some((l) => !!l.itemCode && unit.itemCodes.includes(l.itemCode)))
    );
    checks.push(
      dupes.length
        ? check("no_duplicate", false, `Xero already has ${dupes.map((d) => d.invoiceNumber ?? d.invoiceId).join(", ")} with the same reference or item code.`)
        : check("no_duplicate", true, `Nothing else with ${unit.reference} or ${unit.itemCodes.join(", ") || "these items"}.`)
    );
  }

  // 4. Suppression
  checks.push(
    !unit.email
      ? check("not_suppressed", false, "No address to check.")
      : ctx.suppressed
        ? check("not_suppressed", false, "This address is on the suppression list (an earlier bounce or complaint).")
        : check("not_suppressed", true, "Not suppressed.")
  );

  // 5. Template
  checks.push(
    ctx.templateName
      ? check("template", true, ctx.templateName)
      : check("template", false, "No email template for this school's Xero organisation.")
  );

  // 6. A draft must still say what the charge says.
  if (unit.kind === "draft") {
    if (!own) {
      checks.push(check("draft_matches", false, "Couldn't read the draft."));
    } else {
      const codes = own.lines.map((l) => l.itemCode).filter(Boolean);
      const sameTotal = Math.abs(own.total - unit.amount) < 0.005;
      const sameCodes = unit.itemCodes.every((c) => codes.includes(c));
      const sameDue = !own.dueDate || own.dueDate === unit.dueDate;
      const problems = [
        sameTotal ? null : `total ${own.total} vs charge ${unit.amount}`,
        sameCodes ? null : "item codes differ",
        sameDue ? null : `due ${own.dueDate} vs ${unit.dueDate}`,
      ].filter(Boolean);
      checks.push(
        problems.length
          ? check("draft_matches", false, `The draft differs: ${problems.join(", ")}.`)
          : check("draft_matches", true, "Same total, item code and due date.")
      );
    }
  }

  const ok = checks.every((c) => c.pass) && action !== null;
  return { checks, ok, action: ok ? action : null };
}
