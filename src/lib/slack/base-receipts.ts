// #receipts (C08EPVA4T0A) intake and interactive thread flow for Base receipts.
// Uses the Hub Slack app (bot "hub"): events arrive on /api/slack/events and
// Block Kit actions on /api/slack/interactions (action ids prefixed receipts_).
// Rows are written with the service role (545: only service_role or finance may
// insert source_channel = 'slack').

import * as slack from "@/lib/slack/client";
import { resolveHubUserBySlackId } from "@/services/slack-bot";
import {
  MAX_RECEIPT_FILE_BYTES,
  RECEIPTS_BUCKET,
  RECEIPTS_SLACK_CHANNEL_ID,
  isMissingSchemaError,
  loadUserNames,
  writeReceiptAudit,
  type Db,
  type PaymentMethod,
  type ReceiptRow545,
  RECEIPT_COLUMNS_545,
} from "@/lib/departments/receipts-545";
import {
  slackReceiptPath,
  slackReceiptPathForDepartment,
  findPotentialDuplicate,
  prepareReceiptFile,
  uploadReceiptObject,
} from "@/lib/departments/receipt-files";
import { extractReceipt } from "@/lib/departments/receipt-ocr";
import { mappingToDto, suggestXeroMapping } from "@/lib/departments/receipt-xero-mapping-data";
import { hubUserIsFinanceStaff } from "@/lib/finance/receipts-access";

export const RECEIPTS_ACTION_PREFIX = "receipts_";
export const ACTION_DEPARTMENT = "receipts_department";
export const ACTION_BUDGET_LINE = "receipts_budget_line";
export const ACTION_PAYMENT = "receipts_payment";
export const ACTION_CARD = "receipts_card";
export const ACTION_KIND = "receipts_purchase_kind";
export const ACTION_SUBMIT = "receipts_submit";

export function receiptsChannelId(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return env.SLACK_RECEIPTS_CHANNEL_ID || RECEIPTS_SLACK_CHANNEL_ID;
}

export function isReceiptsAction(actionId: string | undefined | null): boolean {
  return typeof actionId === "string" && actionId.startsWith(RECEIPTS_ACTION_PREFIX);
}

export interface SlackFileLite {
  id: string;
  name?: string;
  mimetype?: string;
  url_private_download?: string;
  url_private?: string;
}

export interface ReceiptsSlackEvent {
  type?: string;
  subtype?: string;
  bot_id?: string;
  channel?: string;
  channel_id?: string;
  user?: string | { id?: string };
  user_id?: string;
  ts?: string;
  thread_ts?: string;
  event_ts?: string;
  files?: SlackFileLite[];
  file_id?: string;
  file?: SlackFileLite;
}

/** True for a message-with-file or file_shared event in #receipts. */
export function isReceiptsChannelEvent(event: ReceiptsSlackEvent, env?: Readonly<Record<string, string | undefined>>): boolean {
  const channel = event.channel ?? event.channel_id;
  if (!channel || channel !== receiptsChannelId(env)) return false;
  if (event.bot_id) return false;
  if (event.type === "file_shared") return true;
  if (event.type === "message") return (event.files?.length ?? 0) > 0 && (!event.subtype || event.subtype === "file_share");
  return false;
}

const APP_URL = () => (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://www.ffsahub.com").replace(/\/+$/, "");

export function hubReceiptLink(slug: string | null): string {
  return slug ? `${APP_URL()}/departments/${slug}/receipts` : `${APP_URL()}/departments`;
}

const money = (cents: number | null | undefined, currency = "ZAR") =>
  cents == null ? "?" : `${currency === "ZAR" ? "R" : currency + " "}${(Number(cents) / 100).toFixed(2)}`;

async function reply(channel: string, threadTs: string | undefined, text: string, blocks?: unknown[]) {
  try {
    return await slack.postMessage({ channel, text, thread_ts: threadTs, blocks });
  } catch (err) {
    console.error("[slack/#receipts] reply failed", err);
    return null;
  }
}

interface DeptOption { id: string; slug: string; name: string }

async function activeDepartments(admin: Db): Promise<DeptOption[]> {
  const { data } = await admin.from("staff_ministries").select("id, slug, name, is_active").eq("is_active", true).order("name", { ascending: true }).limit(100);
  return ((data ?? []) as Array<DeptOption & { is_active?: boolean }>).map((d) => ({ id: d.id, slug: d.slug, name: d.name }));
}

async function memberDepartments(admin: Db, userId: string): Promise<string[]> {
  const { data } = await admin.from("staff_ministry_members").select("staff_ministry_id").eq("user_id", userId).eq("status", "active");
  return ((data ?? []) as Array<{ staff_ministry_id: string }>).map((m) => m.staff_ministry_id);
}

async function messageTsForFile(fileId: string, channel: string): Promise<{ ts: string | null; file: SlackFileLite | null }> {
  const info = (await slack.fileInfo(fileId)) as { ok?: boolean; file?: SlackFileLite & { shares?: Record<string, Record<string, Array<{ ts?: string }>>> } };
  const file = info?.file ?? null;
  const shares = file?.shares ?? {};
  for (const scope of ["public", "private"]) {
    const ts = shares[scope]?.[channel]?.[0]?.ts;
    if (ts) return { ts, file };
  }
  return { ts: null, file };
}

/**
 * Handle one #receipts event. Idempotent on (slack_channel_id, slack_message_ts, COALESCE(slack_file_id, '')) per 545 v2:
 * message and file_shared deliveries for the same upload resolve to the same key,
 * and the 545 unique index makes a second insert a no-op.
 */
export async function handleReceiptsSlackEvent(admin: Db, event: ReceiptsSlackEvent): Promise<void> {
  const channel = (event.channel ?? event.channel_id)!;

  let files: SlackFileLite[] = [];
  let messageTs: string | null = null;
  let threadTs: string | undefined;
  const slackUserId: string | null = typeof event.user === "string" ? event.user : event.user?.id ?? event.user_id ?? null;

  if (event.type === "file_shared") {
    const fileId = event.file_id ?? event.file?.id;
    if (!fileId) return;
    const found = await messageTsForFile(fileId, channel);
    if (!found.ts) {
      console.warn("[slack/#receipts] file_shared without a message ts; waiting for the message event", fileId);
      return;
    }
    messageTs = found.ts;
    threadTs = found.ts;
    files = [found.file ?? { id: fileId }];
  } else {
    files = event.files ?? [];
    messageTs = event.ts ?? null;
    threadTs = event.thread_ts ?? event.ts;
  }
  if (!messageTs || files.length === 0) return;

  // Schema check up front so a missing 545 is reported once, quietly.
  const probe = await admin.from("department_receipts").select("slack_file_id").limit(1);
  if (probe.error && isMissingSchemaError(probe.error)) {
    console.warn("[slack/#receipts] migration 545 not applied; ignoring");
    return;
  }

  const hubUserId = slackUserId ? await resolveHubUserBySlackId(admin, slackUserId) : null;
  if (!hubUserId) {
    await reply(channel, threadTs, "I can't file this receipt yet — link your Slack on your Hub profile, then post it again.");
    return;
  }

  for (const file of files.slice(0, 5)) {
    try {
      await intakeOneFile(admin, { channel, messageTs, threadTs, slackUserId, hubUserId, file });
    } catch (err) {
      console.error("[slack/#receipts] intake failed", file.id, err);
      await reply(channel, threadTs, "Something went wrong filing this receipt. Please try again or upload it in the Hub.");
    }
  }
}

async function intakeOneFile(
  admin: Db,
  args: { channel: string; messageTs: string; threadTs?: string; slackUserId: string | null; hubUserId: string; file: SlackFileLite }
) {
  const { channel, messageTs, threadTs, hubUserId, file } = args;
  const existing = await admin
    .from("department_receipts")
    .select("id")
    .eq("slack_channel_id", channel)
    .eq("slack_message_ts", messageTs)
    .eq("slack_file_id", file.id)
    .maybeSingle();
  if (existing.data?.id) return;

  let info = file;
  if (!info.url_private_download && !info.url_private) {
    const res = (await slack.fileInfo(file.id)) as { file?: SlackFileLite };
    info = { ...file, ...(res?.file ?? {}) };
  }
  const url = info.url_private_download ?? info.url_private;
  if (!url) throw new Error("Slack file has no download URL");
  const original = await slack.downloadFile(url, "hub", { maxBytes: MAX_RECEIPT_FILE_BYTES });
  const prepared = await prepareReceiptFile(original);
  if (!prepared.ok) {
    await reply(channel, threadTs, `I couldn't use that file: ${prepared.error}.`);
    return;
  }

  const departments = await activeDepartments(admin);
  const memberships = await memberDepartments(admin, hubUserId);
  const guessed = memberships.length === 1 ? departments.find((d) => d.id === memberships[0]) ?? null : null;
  const department = guessed ?? departments.find((d) => memberships.includes(d.id)) ?? null;
  if (!department) {
    await reply(channel, threadTs, "You're not an active member of a department yet, so I can't file this receipt. Ask your department leader to add you, then post it again.");
    return;
  }

  const storagePath = slackReceiptPath(department.id, file.id || messageTs, info.name ?? null, prepared.contentType);
  const up = await uploadReceiptObject(admin, storagePath, prepared.buffer, prepared.contentType);
  if (up.error) throw up.error;

  const ocrOutcome = await extractReceipt(prepared.ocrBuffer, prepared.ocrContentType);
  const ocr = ocrOutcome.ocr;
  const today = new Date().toISOString().slice(0, 10);
  const merchant = (ocr?.vendor ?? "").trim().slice(0, 160) || "Unknown vendor";
  const amount = ocr?.totalCents && ocr.totalCents > 0 ? ocr.totalCents : 1;
  const receiptDate = ocr?.date ?? today;

  const dup = await findPotentialDuplicate(admin, {
    fileSha256: prepared.sha256,
    merchant: ocr?.vendor ?? null,
    amountCents: ocr?.totalCents ?? null,
    receiptDate: ocr?.date ?? null,
  });
  const mapping = await suggestXeroMapping(admin, {
    departmentId: guessed?.id ?? null,
    departmentName: guessed?.name ?? null,
    purchaseKind: ocr?.purchaseKind ?? null,
    vendor: ocr?.vendor ?? null,
  });
  const m = mapping.mapping;

  const { data: inserted, error } = await admin
    .from("department_receipts")
    .insert({
      department_id: department.id,
      submitted_by: hubUserId,
      amount_cents: amount,
      merchant,
      receipt_date: receiptDate,
      storage_path: storagePath,
      category: (ocr?.purchaseKind ?? "general").slice(0, 64) || "general",
      status: "needs_info",
      source_channel: "slack",
      slack_channel_id: channel,
      slack_message_ts: messageTs,
      slack_thread_ts: threadTs ?? messageTs,
      slack_file_id: file.id,
      slack_user_id: args.slackUserId,
      payment_method: "base_card",
      purchase_kind: ocr?.purchaseKind ?? null,
      file_sha256: prepared.sha256,
      potential_duplicate_of_id: dup.match?.id ?? null,
      ocr_extracted_json: ocr ?? null,
      ocr_status: ocrOutcome.status,
      xero_account_code: m?.xeroAccountCode ?? null,
      xero_tracking_category: m?.xeroTrackingCategory ?? null,
      xero_tracking_option: m?.xeroTrackingOption ?? null,
      xero_tax_type: m?.xeroTaxType ?? null,
      xero_mapping_source: m?.storedMappingSource ?? null,
    })
    .select(RECEIPT_COLUMNS_545)
    .single();
  if (error) {
    if ((error as { code?: string }).code === "23505") return; // duplicate delivery
    throw error;
  }
  const receipt = inserted as ReceiptRow545;

  const blocks = await buildReceiptForm(admin, receipt, { departmentKnown: !!guessed, departments, memberships });
  const summary = ocr
    ? `Read: *${merchant}* · ${money(ocr.totalCents, ocr.currency ?? "ZAR")} · ${receiptDate}`
    : "I couldn't read the receipt automatically — finance will check it.";
  const dupNote = dup.match ? "\n:warning: This looks like a possible duplicate of an earlier receipt. Finance will check." : "";
  await reply(channel, threadTs, `Got your receipt. ${summary}${dupNote}\nPlease fill in the details below.`, blocks);
}

function option(text: string, value: string) {
  return { text: { type: "plain_text", text: text.slice(0, 75) }, value };
}

export async function buildReceiptForm(
  admin: Db,
  receipt: ReceiptRow545,
  ctx: { departmentKnown: boolean; departments: DeptOption[]; memberships: string[] }
): Promise<unknown[]> {
  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: `*Receipt details* — ${receipt.merchant}, ${money(receipt.amount_cents, receipt.currency)}` } },
  ];
  const rid = receipt.id;
  if (!ctx.departmentKnown) {
    const mine = ctx.departments.filter((d) => ctx.memberships.includes(d.id));
    const list = (mine.length ? mine : ctx.departments).slice(0, 100);
    blocks.push({
      type: "actions",
      block_id: `receipts_dept_${rid}`,
      elements: [{ type: "static_select", action_id: ACTION_DEPARTMENT, placeholder: { type: "plain_text", text: "Department" }, options: list.map((d) => option(d.name, `${rid}|${d.id}`)) }],
    });
  }
  const { data: lines } = await admin
    .from("department_budget_lines")
    .select("id, name, department_budgets!inner(status)")
    .eq("department_id", receipt.department_id)
    .eq("is_active", true)
    .limit(99);
  const lineOpts = ((lines ?? []) as Array<{ id: string; name: string }>).map((l) => option(l.name, `${rid}|${l.id}`));
  const { data: cards } = await admin.from("base_payment_cards").select("id, label, last4").eq("is_active", true).order("label").limit(50);
  const cardOpts = ((cards ?? []) as Array<{ id: string; label: string; last4: string | null }>).map((c) => option(c.last4 ? `${c.label} ••${c.last4}` : c.label, `${rid}|card:${c.id}`));

  const elements: unknown[] = [];
  if (lineOpts.length) {
    elements.push({ type: "static_select", action_id: ACTION_BUDGET_LINE, placeholder: { type: "plain_text", text: "Budget line (optional)" }, options: lineOpts });
  }
  elements.push({
    type: "static_select",
    action_id: ACTION_PAYMENT,
    placeholder: { type: "plain_text", text: "How was it paid?" },
    options: [option("Base card", `${rid}|base_card`), option("Cash", `${rid}|cash`), option("My own money (reimburse me)", `${rid}|personal_reimbursement`)],
  });
  if (cardOpts.length) {
    elements.push({ type: "static_select", action_id: ACTION_CARD, placeholder: { type: "plain_text", text: "Which base card?" }, options: cardOpts });
  }
  blocks.push({ type: "actions", block_id: `receipts_fields_${rid}`, elements });
  blocks.push({
    type: "input",
    block_id: `receipts_kind_${rid}`,
    optional: true,
    dispatch_action: false,
    label: { type: "plain_text", text: "What was it for? (optional)" },
    element: { type: "plain_text_input", action_id: ACTION_KIND, max_length: 64, ...(receipt.purchase_kind ? { initial_value: receipt.purchase_kind } : {}) },
  });
  blocks.push({
    type: "actions",
    block_id: `receipts_submit_${rid}`,
    elements: [{ type: "button", action_id: ACTION_SUBMIT, style: "primary", text: { type: "plain_text", text: "Submit to Finance" }, value: rid }],
  });
  return blocks;
}

// ── Interactions ──────────────────────────────────────────────

export interface ReceiptsInteraction {
  type?: string;
  user: { id: string };
  response_url?: string;
  channel?: { id?: string };
  message?: { ts?: string; thread_ts?: string };
  actions?: Array<{
    action_id: string;
    value?: string;
    selected_option?: { value: string } | null;
  }>;
  state?: { values?: Record<string, Record<string, { value?: string | null; selected_option?: { value: string } | null }>> };
}

async function ephemeral(responseUrl: string | undefined, text: string) {
  if (!responseUrl) return;
  await fetch(responseUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ response_type: "ephemeral", replace_original: false, text }),
  }).catch(() => {});
}

function stateValue(p: ReceiptsInteraction, actionId: string): { selected?: string; text?: string } {
  for (const block of Object.values(p.state?.values ?? {})) {
    const el = block[actionId];
    if (el) return { selected: el.selected_option?.value, text: el.value ?? undefined };
  }
  return {};
}

const splitValue = (v: string | undefined) => {
  const [rid, rest] = (v ?? "").split("|");
  return { rid, rest };
};

export async function handleReceiptsInteraction(admin: Db, payload: ReceiptsInteraction): Promise<void> {
  const action = payload.actions?.[0];
  if (!action || !isReceiptsAction(action.action_id)) return;
  const hubUserId = await resolveHubUserBySlackId(admin, payload.user.id);
  if (!hubUserId) return ephemeral(payload.response_url, "Link your Slack on your Hub profile first.");

  const raw = action.action_id === ACTION_SUBMIT ? action.value : action.selected_option?.value;
  const { rid, rest } = splitValue(raw);
  if (!rid) return;
  const { data, error } = await admin.from("department_receipts").select(RECEIPT_COLUMNS_545).eq("id", rid).maybeSingle();
  if (error || !data) return ephemeral(payload.response_url, "That receipt is no longer available.");
  const receipt = data as ReceiptRow545;
  const isOwner = receipt.submitted_by === hubUserId;
  if (!isOwner && !(await hubUserIsFinanceStaff(admin, hubUserId))) {
    return ephemeral(payload.response_url, "Only the person who posted this receipt (or finance) can fill it in.");
  }
  if (receipt.status !== "needs_info") {
    return ephemeral(payload.response_url, `This receipt is already ${receipt.status.replace("_", " ")}.`);
  }

  if (action.action_id === ACTION_DEPARTMENT && rest) {
    const { data: dept } = await admin.from("staff_ministries").select("id, slug, name").eq("id", rest).maybeSingle();
    if (!dept) return ephemeral(payload.response_url, "That department no longer exists.");
    const mapping = await suggestXeroMapping(admin, { departmentId: dept.id, departmentName: dept.name, purchaseKind: receipt.purchase_kind, vendor: receipt.merchant });
    const m = mapping.mapping;
    // 545 v2: Slack storage_path must stay under the receipt's department, so move the object.
    let movedPath: string | null = null;
    if (dept.id !== receipt.department_id && receipt.storage_path) {
      const target = slackReceiptPathForDepartment(receipt.storage_path, dept.id);
      if (target !== receipt.storage_path) {
        const mv = await admin.storage.from(RECEIPTS_BUCKET).move(receipt.storage_path, target);
        if (mv.error) return ephemeral(payload.response_url, "Couldn't move the receipt file to that department. Please try again.");
        movedPath = target;
      }
    }
    const { error: upErr } = await admin
      .from("department_receipts")
      .update({
        department_id: dept.id,
        ...(movedPath ? { storage_path: movedPath } : {}),
        budget_line_id: null,
        ...(receipt.xero_mapping_source === "manual" ? {} : {
          xero_account_code: m?.xeroAccountCode ?? null,
          xero_tracking_category: m?.xeroTrackingCategory ?? null,
          xero_tracking_option: m?.xeroTrackingOption ?? null,
          xero_tax_type: m?.xeroTaxType ?? null,
          xero_mapping_source: m?.storedMappingSource ?? null,
        }),
      })
      .eq("id", rid)
      .eq("status", "needs_info");
    if (upErr) {
      if (movedPath) await admin.storage.from(RECEIPTS_BUCKET).move(movedPath, receipt.storage_path);
      return ephemeral(payload.response_url, "Couldn't save the department. Please try again.");
    }
    const updated = { ...receipt, department_id: dept.id, budget_line_id: null } as ReceiptRow545;
    const departments = await activeDepartments(admin);
    const memberships = await memberDepartments(admin, receipt.submitted_by);
    const blocks = await buildReceiptForm(admin, updated, { departmentKnown: true, departments, memberships });
    const channel = payload.channel?.id;
    if (channel && payload.message?.ts) {
      await slack.updateMessage({ channel, ts: payload.message.ts, text: `Department: ${dept.name}. Finish the details and submit.`, blocks }).catch(() => {});
    }
    return;
  }

  if (action.action_id !== ACTION_SUBMIT) return; // selects are read from state on submit

  const patch: Record<string, unknown> = {};
  const line = splitValue(stateValue(payload, ACTION_BUDGET_LINE).selected).rest;
  if (line) {
    const { data: l } = await admin.from("department_budget_lines").select("id, department_id").eq("id", line).maybeSingle();
    if (!l || l.department_id !== receipt.department_id) return ephemeral(payload.response_url, "That budget line isn't in the chosen department. Pick the department first.");
    patch.budget_line_id = line;
  }
  const pay = splitValue(stateValue(payload, ACTION_PAYMENT).selected).rest as PaymentMethod | undefined;
  const cardSel = splitValue(stateValue(payload, ACTION_CARD).selected).rest;
  const cardId = cardSel?.startsWith("card:") ? cardSel.slice(5) : null;
  const method: PaymentMethod = pay ?? (cardId ? "base_card" : receipt.payment_method);
  if (!pay && !cardId) return ephemeral(payload.response_url, "Please choose how it was paid (base card, cash, or your own money).");
  patch.payment_method = method;
  patch.payment_card_id = method === "base_card" ? cardId ?? receipt.payment_card_id ?? null : null;
  patch.reimbursement_owed_to_user_id = method === "personal_reimbursement" ? receipt.submitted_by : null;
  const kind = stateValue(payload, ACTION_KIND).text?.trim();
  if (kind) patch.purchase_kind = kind.slice(0, 64);

  if (receipt.xero_mapping_source !== "manual") {
    const mapping = await suggestXeroMapping(admin, {
      departmentId: receipt.department_id,
      budgetLineId: (patch.budget_line_id as string | undefined) ?? receipt.budget_line_id,
      purchaseKind: (patch.purchase_kind as string | undefined) ?? receipt.purchase_kind,
      vendor: receipt.merchant,
    });
    const m = mapping.mapping;
    if (m) {
      patch.xero_account_code = m.xeroAccountCode;
      patch.xero_tracking_category = m.xeroTrackingCategory;
      patch.xero_tracking_option = m.xeroTrackingOption;
      patch.xero_tax_type = m.xeroTaxType;
      patch.xero_mapping_source = m.storedMappingSource;
    }
  }
  patch.status = "submitted";

  const { data: upd, error: upErr } = await admin.from("department_receipts").update(patch).eq("id", rid).eq("status", "needs_info").select(RECEIPT_COLUMNS_545);
  if (upErr || !((upd ?? []) as unknown[]).length) return ephemeral(payload.response_url, "Couldn't submit this receipt. Please try again or finish it in the Hub.");
  const saved = (upd as ReceiptRow545[])[0];
  await writeReceiptAudit(admin, rid, hubUserId, "resubmitted", { source: "slack", payment_method: method, budget_line_id: saved.budget_line_id });

  const { data: dept } = await admin.from("staff_ministries").select("slug, name").eq("id", saved.department_id).maybeSingle();
  const who = (await loadUserNames(admin, [hubUserId])).get(hubUserId) || "Someone";
  const text = `:white_check_mark: Submitted to Finance by ${who} — ${saved.merchant}, ${money(saved.amount_cents, saved.currency)}, ${dept?.name ?? "department"}. <${hubReceiptLink(dept?.slug ?? null)}|Open in the Hub>`;
  const channel = payload.channel?.id ?? saved.slack_channel_id;
  if (channel && payload.message?.ts) {
    await slack.updateMessage({ channel, ts: payload.message.ts, text, blocks: [{ type: "section", text: { type: "mrkdwn", text } }] }).catch(() => {});
  } else if (channel) {
    await reply(channel, saved.slack_thread_ts ?? undefined, text);
  }
}

export { mappingToDto };
