"use client";

// Approve and email — held and draft school charges (finance only).
//
// Pick charges → Preview (read-only, one pass/fail per check) → Confirm →
// the Hub approves and emails them one student at a time, stopping at the
// first failure → one result per invoice. Hold / Unhold keeps a special case
// out of every billing path until finance lifts it.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check as CheckIcon, Minus, X } from "lucide-react";
import { ConfirmAccessDialog } from "@/components/confirm-access-dialog";
import { SectionBar, StatusPill, type Tone } from "@/components/ffsa";
import { cn } from "@/lib/utils/cn";
import type { ApproveEmailClient, CandidateRow, SendResult, UnitPreview } from "./approve-email-client";

const money = (n: number) => "R " + Number(n).toLocaleString("en-ZA", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const day = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const BTN =
  "inline-flex min-h-11 items-center justify-center border border-ink px-4 font-mono text-[10px] font-bold uppercase tracking-[0.14em] disabled:cursor-not-allowed disabled:opacity-40";
const SOLID = `${BTN} bg-ink text-white hover:bg-[var(--ink-bg-hover)]`;
const OUTLINE = `${BTN} bg-white text-ink hover:bg-bone`;

function statusPill(r: CandidateRow): { tone: Tone; text: string } {
  if (r.onHold) return { tone: "bad", text: "On hold" };
  if (r.status === "needs_decision") return { tone: "warn", text: "Held · no invoice" };
  if (r.status === "generated") return { tone: "quiet", text: `Draft ${r.invoiceNumber ?? ""}`.trim() };
  return { tone: "quiet", text: r.status };
}

const ACTION_TEXT: Record<NonNullable<UnitPreview["action"]>, string> = {
  create_approved: "Create the invoice approved, then email it",
  approve_existing: "Approve the existing draft, then email it",
  email_only: "Already approved in Xero: email it",
};

const STEP_TEXT: Record<string, string> = {
  checks: "a check failed",
  claim: "someone else started it",
  redate: "re-dating the charge",
  create: "creating the invoice in Xero",
  approve: "approving the draft in Xero",
  record: "recording the invoice in the Hub",
  email: "sending the email",
  mark_sent: "marking it sent",
};

export function ApproveEmailPanel({
  client,
  emailsOn,
  templateHint,
}: {
  client: ApproveEmailClient;
  emailsOn: boolean;
  /** e.g. "Gap Year 2027", shown in the confirm step. */
  templateHint?: string | null;
}) {
  const [rows, setRows] = useState<CandidateRow[] | null>(null);
  const [showScheduled, setShowScheduled] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [stage, setStage] = useState<"pick" | "preview" | "results">("pick");
  const [preview, setPreview] = useState<{ units: UnitPreview[]; rejected: { chargeId: string; reason: string }[] } | null>(null);
  const [results, setResults] = useState<SendResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [holdTarget, setHoldTarget] = useState<{ row: CandidateRow; hold: boolean } | null>(null);
  const [holdReason, setHoldReason] = useState("");

  const load = useCallback(async () => {
    try {
      setRows(await client.list(showScheduled));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't load the charges.");
      setRows([]);
    }
  }, [client, showScheduled]);

  useEffect(() => {
    void load();
  }, [load]);

  const ready = useMemo(() => (preview?.units ?? []).filter((u) => u.ok), [preview]);
  const readyIds = useMemo(() => ready.flatMap((u) => u.chargeIds), [ready]);
  const readyTotal = useMemo(() => ready.reduce((s, u) => s + u.amount, 0), [ready]);

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function runPreview() {
    setBusy("preview");
    try {
      setPreview(await client.preview([...selected]));
      setStage("preview");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't check those charges.");
    } finally {
      setBusy(null);
    }
  }

  async function runSend() {
    setBusy("send");
    try {
      const res = await client.send(readyIds);
      setResults(res);
      setConfirmOpen(false);
      setStage("results");
      if (res.stopped) toast.error(`Stopped after ${res.sent} sent. See where it stopped below.`);
      else toast.success(`${res.sent} invoice${res.sent === 1 ? "" : "s"} approved and emailed.`);
    } catch (e) {
      setConfirmOpen(false);
      toast.error(e instanceof Error ? e.message : "Approve and email failed. Nothing more was sent.");
    } finally {
      setBusy(null);
    }
  }

  async function runHold() {
    if (!holdTarget) return;
    setBusy("hold");
    try {
      const res = await client.hold([holdTarget.row.id], holdTarget.hold, holdTarget.hold ? holdReason : undefined);
      if (res.changed.length) toast.success(holdTarget.hold ? "Charge on hold." : "Hold lifted.");
      else toast.error(holdTarget.hold ? "That charge can't be held (already sent, or mid-approve)." : "That charge wasn't on hold.");
      setSelected((s) => {
        const n = new Set(s);
        n.delete(holdTarget.row.id);
        return n;
      });
      setHoldTarget(null);
      setHoldReason("");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change the hold.");
    } finally {
      setBusy(null);
    }
  }

  function backToList() {
    setStage("pick");
    setPreview(null);
    setResults(null);
    setSelected(new Set());
    void load();
  }

  return (
    <div className="space-y-5" data-testid="approve-email">
      <div className={cn("border px-4 py-3 text-[13px] leading-relaxed", emailsOn ? "border-ink bg-[color:var(--yellow-dim)]" : "border-rule bg-bone")}>
        {emailsOn
          ? "This school's billing emails are ON: the daily run approves and emails new invoices by itself. Charges on hold are always left out."
          : "This school's billing emails are off, so new invoices land in Xero as drafts. Nothing reaches a student until finance approves it here."}
      </div>

      {stage === "pick" && (
        <section className="border border-ink bg-white">
          <SectionBar title="Held and draft charges" meta={rows ? `${rows.length}` : "…"} />
          <label className="flex min-h-11 items-center gap-3 border-b border-rule px-4 text-[13px] text-ink">
            <input
              type="checkbox"
              className="h-5 w-5 accent-[var(--ink)]"
              checked={showScheduled}
              onChange={(e) => setShowScheduled(e.target.checked)}
            />
            Also show scheduled charges (to hold them)
          </label>
          {rows === null ? (
            <p className="px-4 py-8 text-center font-mono text-[10px] uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-[color:var(--text-secondary)]">Nothing held or in draft for this school.</p>
          ) : (
            <ul>
              {rows.map((r) => {
                const pill = statusPill(r);
                return (
                  <li key={r.id} className="border-b border-rule last:border-b-0">
                    <div className="flex items-start gap-2 px-2 py-2 sm:px-3">
                      <label className="flex min-h-11 min-w-11 shrink-0 items-center justify-center" title={r.approvable ? "Pick" : "Can't be approved"}>
                        <input
                          type="checkbox"
                          aria-label={`Pick ${r.studentName}, ${r.label}`}
                          className="h-5 w-5 accent-[var(--ink)]"
                          disabled={!r.approvable}
                          checked={selected.has(r.id)}
                          onChange={() => toggle(r.id)}
                        />
                      </label>
                      <div className="min-w-0 flex-1 py-1.5">
                        <p className="truncate text-[14px] font-semibold text-ink">{r.studentName}</p>
                        <p className="text-[13px] text-[color:var(--text-secondary)]">
                          {r.label} · due {day(r.dueDate)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <StatusPill tone={pill.tone}>{pill.text}</StatusPill>
                          <span className="font-mono text-[12px] font-bold text-ink">{money(r.amount)}</span>
                        </div>
                        {r.onHold && r.holdReason && (
                          <p className="mt-1 text-[12px] text-[color:var(--text-secondary)]">Hold: {r.holdReason}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        className={cn(OUTLINE, "shrink-0 px-3")}
                        onClick={() => setHoldTarget({ row: r, hold: !r.onHold })}
                        aria-label={`${r.onHold ? "Unhold" : "Hold"} ${r.studentName}, ${r.label}`}
                      >
                        {r.onHold ? "Unhold" : "Hold"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="sticky bottom-0 flex items-center gap-3 border-t border-ink bg-white px-4 py-3">
            <span className="flex-1 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
              {selected.size} picked
            </span>
            <button type="button" className={SOLID} disabled={selected.size === 0 || busy !== null} onClick={runPreview}>
              {busy === "preview" ? "Checking…" : "Preview"}
            </button>
          </div>
        </section>
      )}

      {stage === "preview" && preview && (
        <section className="border border-ink bg-white">
          <SectionBar title="Preview · nothing sent yet" meta={`${ready.length} of ${preview.units.length} ready`} />
          <ul>
            {preview.units.map((u) => (
              <li key={u.key} className="border-b border-rule px-4 py-3 last:border-b-0" data-unit={u.key}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="text-[14px] font-semibold text-ink">{u.studentName}</p>
                  <span className="font-mono text-[12px] font-bold text-ink">{money(u.amount)}</span>
                </div>
                <p className="text-[13px] text-[color:var(--text-secondary)]">
                  {u.invoiceNumber ? `${u.invoiceNumber} · ` : "New invoice · "}due {day(u.dueDate)}
                </p>
                <p className="break-all text-[13px] text-[color:var(--text-secondary)]">To {u.email ?? "no email on file"}</p>
                <p className="mt-1 text-[13px] text-ink">
                  {u.ok && u.action ? ACTION_TEXT[u.action] : <span className="font-semibold">Won&rsquo;t be sent: fix the failed check first.</span>}
                </p>
                <ul className="mt-2 space-y-1.5">
                  {u.checks.map((c) => (
                    <li key={c.key} className="flex items-start gap-2 text-[13px]">
                      <span
                        className={cn(
                          "mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center",
                          c.pass ? "text-grass-text" : "text-[color:var(--red,#b42318)]"
                        )}
                        aria-label={c.pass ? "Pass" : "Fail"}
                      >
                        {c.pass ? <CheckIcon className="h-4 w-4" /> : <X className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0">
                        <span className="font-semibold text-ink">{c.label}.</span>{" "}
                        <span className="text-[color:var(--text-secondary)]">{c.detail}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
            {preview.rejected.map((r) => (
              <li key={r.chargeId} className="border-b border-rule px-4 py-3 text-[13px] text-[color:var(--text-secondary)] last:border-b-0">
                Not included: {r.reason}
              </li>
            ))}
          </ul>
          <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-ink bg-white px-4 py-3">
            <button type="button" className={OUTLINE} onClick={() => setStage("pick")} disabled={busy !== null}>
              Back
            </button>
            <button type="button" className={cn(SOLID, "flex-1")} disabled={ready.length === 0 || busy !== null} onClick={() => setConfirmOpen(true)}>
              Approve and email {ready.length}
            </button>
          </div>
        </section>
      )}

      {stage === "results" && results && (
        <section className="border border-ink bg-white">
          <SectionBar title={results.stopped ? "Stopped" : "Done"} meta={`${results.sent} sent`} />
          {results.stopped && (
            <p className="border-b border-rule bg-[color:var(--yellow-dim)] px-4 py-3 text-[13px] text-ink">
              It stopped at the first problem. Everything after it was not started. Fix it, then preview again.
            </p>
          )}
          <ul>
            {results.results.map((r) => (
              <li key={r.key} className="flex items-start gap-3 border-b border-rule px-4 py-3 last:border-b-0" data-result={r.status}>
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center">
                  {r.status === "sent" ? (
                    <CheckIcon className="h-5 w-5 text-grass-text" aria-label="Sent" />
                  ) : r.status === "failed" ? (
                    <X className="h-5 w-5 text-[color:var(--red,#b42318)]" aria-label="Failed" />
                  ) : (
                    <Minus className="h-5 w-5 text-[color:var(--text-tertiary)]" aria-label="Not started" />
                  )}
                </span>
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-ink">{r.studentName}</p>
                  <p className="break-words text-[13px] text-[color:var(--text-secondary)]">
                    {r.status === "sent"
                      ? `${r.invoiceNumber ?? "Invoice"} approved and emailed.`
                      : r.status === "failed"
                        ? `Stopped at ${STEP_TEXT[r.step ?? ""] ?? "a step"}: ${r.error ?? "unknown error"}`
                        : "Not started."}
                  </p>
                </div>
              </li>
            ))}
            {results.rejected.map((r) => (
              <li key={r.chargeId} className="border-b border-rule px-4 py-3 text-[13px] text-[color:var(--text-secondary)] last:border-b-0">
                Not started: {r.reason}
              </li>
            ))}
          </ul>
          <div className="border-t border-ink px-4 py-3">
            <button type="button" className={cn(OUTLINE, "w-full sm:w-auto")} onClick={backToList}>
              Back to the list
            </button>
          </div>
        </section>
      )}

      <ConfirmAccessDialog
        open={confirmOpen}
        title={`Approve and email ${ready.length} invoice${ready.length === 1 ? "" : "s"}?`}
        confirmLabel={`Approve and email ${ready.length}`}
        busy={busy === "send"}
        onConfirm={runSend}
        onCancel={() => setConfirmOpen(false)}
      >
        <p>
          {money(readyTotal)} in total. Each one is approved in Xero and emailed to the student now
          {templateHint ? ` with the ${templateHint} template` : ""}, one student at a time. It stops at the first problem.
        </p>
        <ul className="max-h-48 space-y-1 overflow-y-auto border-y border-rule py-2 text-ink">
          {ready.map((u) => (
            <li key={u.key} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{u.studentName}</span>
              <span className="shrink-0 font-mono">{money(u.amount)}</span>
            </li>
          ))}
        </ul>
        <p>An emailed invoice can&rsquo;t be unsent.</p>
      </ConfirmAccessDialog>

      <ConfirmAccessDialog
        open={holdTarget !== null}
        title={holdTarget?.hold ? `Hold ${holdTarget.row.studentName}'s charge?` : `Lift the hold on ${holdTarget?.row.studentName ?? ""}'s charge?`}
        confirmLabel={holdTarget?.hold ? "Hold" : "Unhold"}
        busy={busy === "hold"}
        destructive={false}
        onConfirm={runHold}
        onCancel={() => {
          setHoldTarget(null);
          setHoldReason("");
        }}
      >
        {holdTarget?.hold ? (
          <>
            <p>
              {holdTarget.row.label}, {money(holdTarget.row.amount)}. While it&rsquo;s held, no run, button or approval invoices or emails
              it, even with the school&rsquo;s emails on.
            </p>
            <label className="block text-ink">
              <span className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-[0.14em]">Why (optional)</span>
              <textarea
                className="min-h-20 w-full border border-ink p-2 text-[14px]"
                value={holdReason}
                maxLength={500}
                onChange={(e) => setHoldReason(e.target.value)}
              />
            </label>
          </>
        ) : (
          <p>It goes back into the normal billing paths. If its date has passed, the next run can invoice it.</p>
        )}
      </ConfirmAccessDialog>
    </div>
  );
}
