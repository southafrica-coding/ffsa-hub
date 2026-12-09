// ────────────────────────────────────────────────────────────
// FFSA Hub — "Approve and email" for held and draft school charges
// ────────────────────────────────────────────────────────────
// For a school whose billing emails are off (FFX): finance picks held
// (needs_decision) or draft charges, reads a preview, confirms, and the Hub
// approves and emails them one student at a time. See
// src/lib/finance/approve-email.ts for the rules and
// /workspace/school-finance/ffx-deposit-invoices.md §4 and §7 for the design.
//
// Preview writes nothing. Send re-checks everything for each invoice right
// before acting, after claiming it, and stops at the first failure.
// ────────────────────────────────────────────────────────────

import {
  approveXeroInvoice,
  createScheduledInvoice,
  getXeroBrandingThemes,
  getXeroInvoicesForEmails,
  getXeroRegionForStudent,
  getXeroTrackingOptions,
  type XeroRegion,
  type XeroStudentInvoice,
} from "@/services/xero";
import { chooseTemplate, sendSchoolInvoiceEmail, type StoredTemplate } from "@/services/invoice-email-delivery";
import { resolveTracking } from "@/lib/finance/invoice-run-policy";
import { XERO_SCHOOLS_TRACKING_CATEGORY } from "@/lib/finance/billing";
import { todayInSouthAfrica } from "@/lib/finance/student-balance";
import {
  APPROVE_CLAIM_COOLDOWN_MINUTES,
  buildUnits,
  evaluateUnit,
  type ApproveAction,
  type ApproveCharge,
  type ApproveUnit,
  type Check,
  type Rejected,
} from "@/lib/finance/approve-email";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const CHARGE_SELECT =
  "id, plan_id, status, label, amount_zar, due_date, xero_item_code, xero_tracking_option, xero_invoice_id, xero_invoice_number, on_hold, hold_reason, approval_claimed_at, student_billing_plans!inner(id, program_id, xero_region, users!student_billing_plans_user_id_fkey(id, email, first_name, last_name, nationality))";

type Program = {
  id: string;
  name: string | null;
  billing_mode: string | null;
  email_template_za_id: string | null;
  email_template_us_id: string | null;
  xero_branding_theme_za: string | null;
  xero_branding_theme_us: string | null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toCharge(r: any): ApproveCharge & { hold_reason?: string | null } {
  const plan = r.student_billing_plans ?? {};
  return {
    id: r.id,
    plan_id: r.plan_id,
    status: r.status,
    label: r.label,
    amount_zar: r.amount_zar,
    due_date: r.due_date,
    xero_item_code: r.xero_item_code ?? null,
    xero_tracking_option: r.xero_tracking_option ?? null,
    xero_invoice_id: r.xero_invoice_id ?? null,
    xero_invoice_number: r.xero_invoice_number ?? null,
    on_hold: r.on_hold === true,
    hold_reason: r.hold_reason ?? null,
    approval_claimed_at: r.approval_claimed_at ?? null,
    plan: { id: plan.id, program_id: plan.program_id, xero_region: plan.xero_region ?? null, user: plan.users ?? null },
  };
}

export const regionOf = (u: ApproveUnit): XeroRegion =>
  u.charges[0].plan.xero_region ?? getXeroRegionForStudent(u.charges[0].plan.user?.nationality ?? null);

// ── Reading ─────────────────────────────────────────────────

async function loadProgram(admin: Client, programId: string): Promise<Program | null> {
  const { data } = await admin
    .from("programs")
    .select("id, name, billing_mode, email_template_za_id, email_template_us_id, xero_branding_theme_za, xero_branding_theme_us")
    .eq("id", programId)
    .maybeSingle();
  return (data as Program) ?? null;
}

async function loadUnits(admin: Client, programId: string, chargeIds: string[]) {
  const { data, error } = await admin
    .from("student_billing_schedule")
    .select(CHARGE_SELECT)
    .in("id", chargeIds)
    .eq("student_billing_plans.program_id", programId);
  if (error) throw new Error(`Could not read the charges: ${error.message}`);
  const picked = (data ?? []).map(toCharge);
  const invoiceIds = [...new Set(picked.map((c: ApproveCharge) => c.xero_invoice_id).filter(Boolean))] as string[];
  let siblings: ApproveCharge[] = [];
  if (invoiceIds.length) {
    const { data: sib, error: sibErr } = await admin
      .from("student_billing_schedule")
      .select(CHARGE_SELECT)
      .in("xero_invoice_id", invoiceIds);
    if (sibErr) throw new Error(`Could not read the charges: ${sibErr.message}`);
    siblings = (sib ?? []).map(toCharge);
  }
  const built = buildUnits(picked, siblings);
  const found = new Set(picked.map((c: ApproveCharge) => c.id));
  const missing: Rejected[] = chargeIds
    .filter((id) => !found.has(id))
    .map((id) => ({ chargeId: id, reason: "Not found for this school." }));
  return { units: built.units, rejected: [...built.rejected, ...missing] };
}

interface Context {
  program: Program | null;
  templates: StoredTemplate[];
  xero: Map<XeroRegion, Awaited<ReturnType<typeof getXeroInvoicesForEmails>>>;
  suppressed: Set<string>;
  emailedInvoices: Set<string>;
}

async function gatherContext(admin: Client, programId: string, units: ApproveUnit[]): Promise<Context> {
  const program = await loadProgram(admin, programId);
  const { data: templateRows } = await admin
    .from("invoice_email_templates")
    .select("id, name, xero_region, subject, body, include_online_action, is_default");

  const byRegion = new Map<XeroRegion, string[]>();
  for (const u of units) {
    if (!u.email) continue;
    const r = regionOf(u);
    byRegion.set(r, [...(byRegion.get(r) ?? []), u.email]);
  }
  const xero: Context["xero"] = new Map();
  for (const [region, emails] of byRegion) xero.set(region, await getXeroInvoicesForEmails(admin, region, emails));

  const emails = [...new Set(units.map((u) => u.email?.toLowerCase()).filter(Boolean))] as string[];
  const suppressed = new Set<string>();
  if (emails.length) {
    const { data } = await admin.from("email_suppressions").select("email_normalized").in("email_normalized", emails);
    for (const s of data ?? []) suppressed.add(String(s.email_normalized).toLowerCase());
  }

  const invoiceIds = units.map((u) => u.xeroInvoiceId).filter(Boolean) as string[];
  const emailedInvoices = new Set<string>();
  if (invoiceIds.length) {
    const { data } = await admin
      .from("email_messages")
      .select("source_id, status")
      .eq("source_type", "xero_invoice")
      .eq("category", "school_invoice")
      .in("source_id", invoiceIds);
    for (const m of data ?? []) {
      if (!["failed", "dropped", "bounced"].includes(m.status)) emailedInvoices.add(m.source_id);
    }
  }
  return { program, templates: (templateRows ?? []) as StoredTemplate[], xero, suppressed, emailedInvoices };
}

function templateFor(ctx: Context, u: ApproveUnit): StoredTemplate | null {
  const region = regionOf(u);
  return chooseTemplate(
    ctx.templates,
    region,
    region === "us" ? ctx.program?.email_template_us_id : ctx.program?.email_template_za_id
  );
}

function verdictFor(ctx: Context, u: ApproveUnit, nowMs: number) {
  const region = regionOf(u);
  const read = ctx.xero.get(region);
  const email = u.email?.toLowerCase() ?? "";
  const template = templateFor(ctx, u);
  const xero: { invoices: XeroStudentInvoice[]; contactCount: number; error: string | null } = read
    ? { invoices: read.data.get(email) ?? [], contactCount: read.contactCounts?.get(email) ?? 0, error: read.error }
    : { invoices: [], contactCount: 0, error: u.email ? "Xero not read" : null };
  return evaluateUnit(u, {
    hubBilled: ctx.program?.billing_mode === "hub_scheduled",
    xero,
    suppressed: !!email && ctx.suppressed.has(email),
    templateName: template ? `${region === "us" ? "US" : "SA"} · ${template.name}` : null,
    alreadyEmailed: !!u.xeroInvoiceId && ctx.emailedInvoices.has(u.xeroInvoiceId),
    nowMs,
  });
}

// ── Preview ─────────────────────────────────────────────────

export interface UnitPreview {
  key: string;
  kind: ApproveUnit["kind"];
  chargeIds: string[];
  studentName: string;
  email: string | null;
  labels: string[];
  amount: number;
  dueDate: string;
  invoiceNumber: string | null;
  action: ApproveAction | null;
  ok: boolean;
  checks: Check[];
}

const previewOf = (u: ApproveUnit, v: ReturnType<typeof evaluateUnit>): UnitPreview => ({
  key: u.key,
  kind: u.kind,
  chargeIds: u.chargeIds,
  studentName: u.studentName,
  email: u.email,
  labels: u.charges.map((c) => c.label),
  amount: u.amount,
  dueDate: u.dueDate,
  invoiceNumber: u.xeroInvoiceNumber,
  action: v.action,
  ok: v.ok,
  checks: v.checks,
});

/** Read-only: one pass/fail per check for every invoice the picked charges make. */
export async function previewApproveAndEmail(
  admin: Client,
  opts: { programId: string; chargeIds: string[]; nowMs?: number }
): Promise<{ units: UnitPreview[]; rejected: Rejected[] }> {
  const nowMs = opts.nowMs ?? Date.now();
  const { units, rejected } = await loadUnits(admin, opts.programId, opts.chargeIds);
  if (units.length === 0) return { units: [], rejected };
  const ctx = await gatherContext(admin, opts.programId, units);
  return { units: units.map((u) => previewOf(u, verdictFor(ctx, u, nowMs))), rejected };
}

// ── Send ────────────────────────────────────────────────────

export type SendStep = "checks" | "claim" | "redate" | "create" | "approve" | "record" | "email" | "mark_sent";

export interface UnitResult {
  key: string;
  studentName: string;
  chargeIds: string[];
  status: "sent" | "failed" | "not_started";
  invoiceNumber?: string | null;
  /** Where it stopped, for a failure. */
  step?: SendStep;
  error?: string;
  checks?: Check[];
}

export interface SendResult {
  results: UnitResult[];
  sent: number;
  stopped: boolean;
  rejected: Rejected[];
}

/**
 * Approve and email, one invoice at a time in student order, stopping at
 * the first failure. Every unit is claimed (a conditional update that a
 * second attempt inside the cooldown can't win), then re-checked from
 * scratch, then acted on.
 */
export async function sendApproveAndEmail(
  admin: Client,
  opts: { programId: string; chargeIds: string[]; actorId: string; nowMs?: number }
): Promise<SendResult> {
  const { units, rejected } = await loadUnits(admin, opts.programId, opts.chargeIds);
  const results: UnitResult[] = units.map((u) => ({ key: u.key, studentName: u.studentName, chargeIds: u.chargeIds, status: "not_started" }));
  const out: SendResult = { results, sent: 0, stopped: false, rejected };
  if (rejected.length) {
    // A picked charge that can't be approved is a stop, not a silent skip.
    out.stopped = true;
    return out;
  }

  for (let i = 0; i < units.length; i++) {
    const res = await sendOne(admin, opts, units[i]);
    results[i] = res;
    if (res.status !== "sent") {
      out.stopped = true;
      break;
    }
    out.sent++;
  }
  return out;
}

async function sendOne(
  admin: Client,
  opts: { programId: string; actorId: string; nowMs?: number },
  unit: ApproveUnit
): Promise<UnitResult> {
  const base = { key: unit.key, studentName: unit.studentName, chargeIds: unit.chargeIds, invoiceNumber: unit.xeroInvoiceNumber };
  const fail = (step: SendStep, error: string, extra: Partial<UnitResult> = {}): UnitResult => ({ ...base, status: "failed", step, error, ...extra });
  const nowMs = opts.nowMs ?? Date.now();
  const claimIso = new Date(nowMs).toISOString();
  const cutoffIso = new Date(nowMs - APPROVE_CLAIM_COOLDOWN_MINUTES * 60_000).toISOString();
  const today = todayInSouthAfrica(new Date(nowMs));
  const expectedStatus = unit.kind === "held" ? "needs_decision" : "generated";

  // 1. Claim. One conditional UPDATE: a second click, tab or retry inside
  //    the cooldown matches nothing and stops here.
  let claim = admin
    .from("student_billing_schedule")
    .update({ approval_claimed_at: claimIso, approval_claimed_by: opts.actorId })
    .in("id", unit.chargeIds)
    .eq("status", expectedStatus)
    .eq("on_hold", false)
    .or(`approval_claimed_at.is.null,approval_claimed_at.lt.${cutoffIso}`);
  claim = unit.kind === "held" ? claim.is("xero_invoice_id", null) : claim.eq("xero_invoice_id", unit.xeroInvoiceId);
  const { data: claimed, error: claimErr } = await claim.select("id");
  if (claimErr) return fail("claim", `Couldn't claim the charge: ${claimErr.message}`);
  const claimedIds = ((claimed ?? []) as Array<{ id: string }>).map((r) => r.id);
  const release = () =>
    claimedIds.length
      ? admin
          .from("student_billing_schedule")
          .update({ approval_claimed_at: null, approval_claimed_by: null })
          .in("id", claimedIds)
          .eq("approval_claimed_at", claimIso)
      : Promise.resolve();
  if (claimedIds.length !== unit.chargeIds.length) {
    await release();
    return fail(
      "claim",
      `Someone started this in the last ${APPROVE_CLAIM_COOLDOWN_MINUTES} minutes, or it changed since the preview. Nothing was done.`
    );
  }

  // 2. Re-check everything from the preview, fresh, for this invoice.
  const fresh = await loadUnits(admin, opts.programId, unit.chargeIds);
  const again = fresh.units.find((u) => u.key === unit.key);
  if (!again || fresh.rejected.length) {
    await release();
    return fail("checks", fresh.rejected[0]?.reason ?? "It changed since the preview. Nothing was done.");
  }
  // Our own claim is not "someone else's attempt".
  for (const c of again.charges) if (c.approval_claimed_at === claimIso) c.approval_claimed_at = null;
  const ctx = await gatherContext(admin, opts.programId, [again]);
  const verdict = verdictFor(ctx, again, nowMs);
  if (!verdict.ok || !verdict.action) {
    await release();
    const failed = verdict.checks.filter((c) => !c.pass);
    return fail("checks", failed.map((c) => `${c.label}: ${c.detail}`).join(" ") || "A check failed.", { checks: verdict.checks });
  }
  const template = templateFor(ctx, again)!;
  const region = regionOf(again);

  // 3. Re-date to today. A held charge records the decision the way the held
  //    queue's "issue separately" does (migration 173's trigger needs it); it
  //    stays needs_decision until the invoice exists, so no run picks it up.
  const redate =
    again.kind === "held"
      ? {
          scheduled_generation_date: today,
          combined_group_key: null,
          decision_outcome: "issue_separately",
          decided_by: opts.actorId,
          decided_at: claimIso,
        }
      : { scheduled_generation_date: today };
  const { data: redated, error: redateErr } = await admin
    .from("student_billing_schedule")
    .update(redate)
    .in("id", again.chargeIds)
    .eq("approval_claimed_at", claimIso)
    .select("id");
  if (redateErr || (redated ?? []).length !== again.chargeIds.length) {
    return fail("redate", redateErr?.message ?? "Couldn't re-date the charge. Nothing was sent.");
  }

  // 4. The invoice: create it approved, or approve the existing draft.
  let invoiceId = again.xeroInvoiceId;
  let invoiceNumber = again.xeroInvoiceNumber;
  if (verdict.action === "create_approved") {
    const themeName = region === "us" ? ctx.program?.xero_branding_theme_us : ctx.program?.xero_branding_theme_za;
    let brandingThemeId: string | null = null;
    if (themeName) {
      const themes = await getXeroBrandingThemes(admin, region);
      brandingThemeId = themes?.find((t) => t.name.trim().toLowerCase() === themeName.trim().toLowerCase())?.id ?? null;
    }
    const lookup = again.charges.some((c) => c.xero_tracking_option)
      ? await getXeroTrackingOptions(admin, region, XERO_SCHOOLS_TRACKING_CATEGORY)
      : null;
    const inv = await createScheduledInvoice(admin, {
      region,
      studentEmail: again.email!,
      studentName: again.studentName,
      dueDate: again.dueDate,
      reference: again.reference,
      lineItems: again.charges.map((c) => ({
        itemCode: c.xero_item_code,
        description: c.label,
        amount: Number(c.amount_zar),
        tracking: resolveTracking(c.xero_tracking_option, lookup, region === "us" ? "US" : "SA").tracking,
      })),
      // The school's switch is NOT consulted: a person approved this one.
      autoSend: false,
      approve: true,
      xeroEmail: false,
      brandingThemeId,
    });
    if (!inv.success || !inv.invoiceId) return fail("create", inv.error ?? "Xero created nothing.");
    invoiceId = inv.invoiceId;
    invoiceNumber = inv.invoiceNumber ?? null;
    // Link it straight away, so a crash below can't lose the invoice.
    const approved = inv.status === "AUTHORISED";
    const { error: linkErr } = await admin
      .from("student_billing_schedule")
      .update({ status: "generated", xero_invoice_id: invoiceId, xero_invoice_number: invoiceNumber, generated_at: claimIso })
      .in("id", again.chargeIds);
    if (linkErr) {
      return fail("record", `Xero created ${invoiceNumber ?? invoiceId} but the Hub couldn't record it: ${linkErr.message}. Link it with Match to Xero.`, { invoiceNumber });
    }
    if (!approved) return fail("create", `Xero left ${invoiceNumber ?? "the invoice"} as a draft. Nothing was emailed.`, { invoiceNumber });
  } else if (verdict.action === "approve_existing") {
    const ok = await approveXeroInvoice(admin, region, invoiceId!, { date: today, dueDate: again.dueDate });
    if (!ok.ok) return fail("approve", ok.error);
    invoiceNumber = ok.invoiceNumber ?? invoiceNumber;
  }

  // 5. Email from the school's template (Gap Year 2027 for FFX), as the run does.
  const delivered = await sendSchoolInvoiceEmail(admin, {
    region,
    invoiceId: invoiceId!,
    template,
    to: again.email!,
    firstName: again.firstName,
    fullName: again.studentName,
  });
  if (!delivered.ok) {
    return fail("email", `${invoiceNumber ?? "The invoice"} is approved in Xero but the email failed: ${delivered.error}`, { invoiceNumber });
  }

  // 6. Sent.
  const { error: sentErr } = await admin
    .from("student_billing_schedule")
    .update({ status: "sent", sent_at: new Date(nowMs).toISOString() })
    .in("id", again.chargeIds);
  if (sentErr) {
    return fail("mark_sent", `${invoiceNumber ?? "The invoice"} was emailed but the Hub couldn't mark it sent: ${sentErr.message}`, { invoiceNumber });
  }

  // 7. Audit: ids only.
  const { error: auditErr } = await admin.from("audit_logs").insert({
    user_id: opts.actorId,
    action: "billing.approve_and_email",
    resource_type: "student_billing_schedule",
    resource_id: again.chargeIds[0],
    changes: {
      charge_ids: again.chargeIds,
      plan_id: again.planId,
      program_id: again.programId,
      xero_invoice_id: invoiceId,
      path: verdict.action,
      email_message_id: delivered.messageId,
    },
  });
  if (auditErr) console.error("[approve-and-email] audit row failed", auditErr.message);

  return { ...base, status: "sent", invoiceNumber };
}

// ── The list and the per-charge hold ────────────────────────

export interface CandidateRow {
  id: string;
  studentName: string;
  label: string;
  amount: number;
  dueDate: string;
  status: string;
  invoiceNumber: string | null;
  onHold: boolean;
  holdReason: string | null;
  /** Can be picked for Approve and email (held, or a Xero draft, and not on hold). */
  approvable: boolean;
}

export const HOLDABLE = ["scheduled", "needs_decision", "generated"] as const;

/** Held and draft charges for one school (plus scheduled ones if asked), for the screen. */
export async function listApproveCandidates(
  admin: Client,
  programId: string,
  opts: { includeScheduled?: boolean } = {}
): Promise<CandidateRow[]> {
  const statuses = opts.includeScheduled ? [...HOLDABLE] : ["needs_decision", "generated"];
  const { data, error } = await admin
    .from("student_billing_schedule")
    .select(CHARGE_SELECT)
    .eq("student_billing_plans.program_id", programId)
    .in("status", statuses)
    .order("due_date", { ascending: true });
  if (error) throw new Error(`Could not read the charges: ${error.message}`);
  return (data ?? [])
    .map(toCharge)
    .map((c: ApproveCharge & { hold_reason?: string | null }) => ({
      id: c.id,
      studentName: [c.plan.user?.first_name, c.plan.user?.last_name].filter(Boolean).join(" ") || "Student",
      label: c.label,
      amount: Number(c.amount_zar),
      dueDate: c.due_date,
      status: c.status,
      invoiceNumber: c.xero_invoice_number,
      onHold: c.on_hold === true,
      holdReason: c.hold_reason ?? null,
      approvable:
        !c.on_hold &&
        ((c.status === "needs_decision" && !c.xero_invoice_id) || (c.status === "generated" && !!c.xero_invoice_id)),
    }))
    .sort((a: CandidateRow, b: CandidateRow) => a.studentName.localeCompare(b.studentName) || a.dueDate.localeCompare(b.dueDate));
}

/**
 * Put charges on hold, or lift the hold. Only charges that haven't gone out
 * (scheduled, needs_decision, a Xero draft) can be held; a charge mid-approve
 * (claimed in the last 10 minutes) is left alone. One audit row per charge,
 * ids only — the free-text reason stays on the charge, not in the log.
 */
export async function setChargeHold(
  admin: Client,
  opts: { programId: string; chargeIds: string[]; hold: boolean; reason?: string | null; actorId: string; nowMs?: number }
): Promise<{ changed: string[]; skipped: string[] }> {
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cutoffIso = new Date(nowMs - APPROVE_CLAIM_COOLDOWN_MINUTES * 60_000).toISOString();
  const { data: mine, error: readErr } = await admin
    .from("student_billing_schedule")
    .select("id, plan_id, student_billing_plans!inner(program_id)")
    .in("id", opts.chargeIds)
    .eq("student_billing_plans.program_id", opts.programId);
  if (readErr) throw new Error(`Could not read the charges: ${readErr.message}`);
  const ids = ((mine ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (ids.length === 0) return { changed: [], skipped: opts.chargeIds };

  const patch = opts.hold
    ? { on_hold: true, hold_reason: opts.reason?.trim().slice(0, 500) || null, held_by: opts.actorId, held_at: nowIso }
    : { on_hold: false, hold_reason: null, held_by: opts.actorId, held_at: nowIso };
  let q = admin.from("student_billing_schedule").update(patch).in("id", ids).eq("on_hold", !opts.hold);
  if (opts.hold) {
    q = q.in("status", [...HOLDABLE]).or(`approval_claimed_at.is.null,approval_claimed_at.lt.${cutoffIso}`);
  }
  const { data: updated, error } = await q.select("id, plan_id");
  if (error) throw new Error(`Could not ${opts.hold ? "hold" : "release"} the charges: ${error.message}`);
  const changed = ((updated ?? []) as Array<{ id: string; plan_id: string }>);

  if (changed.length) {
    const { error: auditErr } = await admin.from("audit_logs").insert(
      changed.map((c) => ({
        user_id: opts.actorId,
        action: opts.hold ? "billing.charge_hold" : "billing.charge_unhold",
        resource_type: "student_billing_schedule",
        resource_id: c.id,
        changes: { charge_id: c.id, plan_id: c.plan_id, program_id: opts.programId },
      }))
    );
    if (auditErr) console.error("[charge-hold] audit rows failed", auditErr.message);
  }
  const changedIds = new Set(changed.map((c) => c.id));
  return { changed: [...changedIds], skipped: opts.chargeIds.filter((id) => !changedIds.has(id)) };
}
