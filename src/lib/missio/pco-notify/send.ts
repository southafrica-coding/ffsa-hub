// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — sending
// ────────────────────────────────────────────────────────────
// Server only. Every send is written to the notify ledger first (unique
// idempotency_key: at most once, a crash leaves "queued", never a second
// send), then to the Missio inbox thread so pastors see it, then to Graph.
// Never sends to an opted-out thread. Session messages only inside the
// 24-hour window; the request is the approved Utility template.

import { sendWhatsApp, type GraphPayload } from "../whatsapp/graph";
import { inServiceWindow, previewOf, templateComponents, type TemplateView } from "../whatsapp/rules";
import type { ThreadRow } from "../whatsapp/store";
import { nowOf, type NotifyDeps } from "./deps";
import type { AssignmentRow, OutKind } from "./types";

export type SendOutcome = "sent" | "failed" | "duplicate" | "skipped";

async function deliver(
  deps: NotifyDeps,
  input: {
    assignment: Pick<AssignmentRow, "id" | "orgId">;
    thread: ThreadRow;
    kind: OutKind;
    idempotencyKey: string;
    payload: GraphPayload;
    inbox: { kind: "text" | "template"; body: string; templateName: string | null; templateLanguage: string | null; templateVars: Record<string, string> | null };
    notificationSentAt?: string | null;
  }
): Promise<SendOutcome> {
  if (!deps.enabled || !deps.config) return "skipped";
  const ledger = await deps.store.insertLedger({
    orgId: input.assignment.orgId,
    assignmentId: input.assignment.id,
    threadId: input.thread.id,
    direction: "out",
    kind: input.kind,
    templateName: input.inbox.templateName,
    notificationSentAt: input.kind === "request" ? (input.notificationSentAt ?? null) : null,
    idempotencyKey: input.idempotencyKey,
    status: "queued",
  });
  if (!ledger.inserted || !ledger.row) return "duplicate";
  const at = nowOf(deps).toISOString();

  const pending = await deps.wa.insertOutbound({
    orgId: input.assignment.orgId,
    threadId: input.thread.id,
    kind: input.inbox.kind,
    body: input.inbox.body,
    templateName: input.inbox.templateName,
    templateLanguage: input.inbox.templateLanguage,
    templateVars: input.inbox.templateVars,
    sentBy: null,
    sentByBot: true,
    at,
  });
  await deps.wa.bumpThread(input.thread.id, { messageId: pending.id, direction: "out", at, preview: previewOf(input.inbox.body), optChange: null });

  const run = deps.runSend ?? (<T,>(fn: () => Promise<T>) => fn());
  const config = deps.config;
  const sent = await run(() => sendWhatsApp(config, input.payload, deps.fetcher));
  if (!sent.ok) {
    await deps.wa.failOutbound(pending.id, sent.error);
    await deps.store.updateLedger(ledger.row.id, { status: "failed", errorCode: sent.error.code, errorTitle: sent.error.title.slice(0, 300), statusAt: at });
    return "failed";
  }
  await deps.wa.acceptOutbound(pending.id, sent.wamid);
  await deps.store.updateLedger(ledger.row.id, { status: "sent", wamid: sent.wamid, statusAt: at });
  return "sent";
}

/** The Utility template with Accept / Decline. The caller has checked requestDue and consent. */
export async function sendRequest(
  deps: NotifyDeps,
  input: {
    assignment: AssignmentRow;
    thread: ThreadRow;
    template: TemplateView;
    values: Record<string, string>;
    idempotencyKey: string;
  }
): Promise<SendOutcome> {
  if (input.thread.opted_out_at) return "skipped";
  // The approved wording with the values filled in, as the thread shows it.
  const body = input.template.body.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, key: string) => input.values[`body:${key}`] ?? match);
  return deliver(deps, {
    assignment: input.assignment,
    thread: input.thread,
    kind: "request",
    idempotencyKey: input.idempotencyKey,
    notificationSentAt: input.assignment.notificationSentAt,
    payload: {
      kind: "template",
      to: input.thread.phone_e164,
      name: input.template.name,
      language: input.template.language,
      components: templateComponents(input.template, input.values),
    },
    inbox: {
      kind: "template",
      body,
      templateName: input.template.name,
      templateLanguage: input.template.language,
      templateVars: input.values,
    },
  });
}

/** A session text after a tap. Re-reads the thread: skipped when opted out or outside 24 hours. */
export async function sendFollowUp(
  deps: NotifyDeps,
  input: { assignment: Pick<AssignmentRow, "id" | "orgId">; threadId: string | null; kind: Exclude<OutKind, "request">; body: string; idempotencyKey: string }
): Promise<SendOutcome> {
  if (!input.threadId) return "skipped";
  const thread = await deps.wa.getThread(input.threadId);
  if (!thread || thread.opted_out_at || !inServiceWindow(thread.last_inbound_at, nowOf(deps))) return "skipped";
  return deliver(deps, {
    assignment: input.assignment,
    thread,
    kind: input.kind,
    idempotencyKey: input.idempotencyKey,
    payload: { kind: "text", to: thread.phone_e164, body: input.body },
    inbox: { kind: "text", body: input.body, templateName: null, templateLanguage: null, templateVars: null },
  });
}
