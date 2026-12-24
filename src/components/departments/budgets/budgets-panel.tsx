"use client";

import { useCallback, useEffect, useState } from "react";
import {
  budgetStatusLabel,
  centsFromRandInput,
  createBudget,
  createLine,
  deleteBudget,
  deleteLine,
  fetchBudgets,
  formatRand,
  lineProgress,
  periodTypeLabel,
  randInputFromCents,
  updateBudget,
  updateLine,
  type BudgetDto,
  type BudgetLineDto,
  type BudgetPeriodType,
  type BudgetStatus,
  type BudgetsResponse,
  type UnbudgetedSummary,
} from "@/lib/finance/base-receipts-client";
import { BTN, BTN_PRIMARY, CARD, ConfirmDelete, INPUT, LABEL, Notice } from "../receipts/receipts-ui-shared";

type BudgetWithLines = BudgetDto & { lines: BudgetLineDto[]; totals: BudgetsResponse["budgets"][number]["totals"] };

export interface BudgetsPanelProps {
  slug: string;
  departmentName: string;
  initialData?: BudgetsResponse;
}

const PERIODS: BudgetPeriodType[] = ["annual", "quarterly", "monthly", "event"];
const STATUSES: BudgetStatus[] = ["draft", "active", "closed"];
const EMPTY_UNBUDGETED: UnbudgetedSummary = {
  unbudgetedTotalCents: 0,
  unbudgetedApprovedCents: 0,
  unbudgetedPendingCents: 0,
  unbudgetedReceiptCount: 0,
};

export function LineProgressBar({ line }: { line: BudgetLineDto }) {
  const { approvedPct, pendingPct, over } = lineProgress(line);
  return (
    <div className="mt-3">
      <div
        className="flex h-3 w-full overflow-hidden border border-ink/20 bg-bone/20"
        role="img"
        aria-label={`${formatRand(line.approvedCents)} approved and ${formatRand(line.pendingCents)} pending of ${formatRand(line.plannedCents)} planned`}
      >
        <div className={over ? "bg-rose-700" : "bg-emerald-700"} style={{ width: `${approvedPct}%` }} />
        <div className={over ? "bg-rose-300" : "bg-amber-400"} style={{ width: `${pendingPct}%` }} />
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <div><dt className="text-ink/55">Planned</dt><dd className="font-semibold text-ink">{formatRand(line.plannedCents)}</dd></div>
        <div><dt className="text-ink/55">Approved</dt><dd className="font-semibold text-emerald-800">{formatRand(line.approvedCents)}</dd></div>
        <div><dt className="text-ink/55">Pending review</dt><dd className="font-semibold text-amber-800">{formatRand(line.pendingCents)}</dd></div>
        <div>
          <dt className="text-ink/55">Remaining</dt>
          <dd className={`font-semibold ${line.remainingCents < 0 ? "text-rose-800" : "text-ink"}`}>{formatRand(line.remainingCents)}</dd>
        </div>
      </dl>
      {over ? <p className="mt-1 text-sm text-rose-800">Over budget once pending receipts are counted.</p> : null}
    </div>
  );
}

export default function BudgetsPanel({ slug, departmentName, initialData }: BudgetsPanelProps) {
  const [budgets, setBudgets] = useState<BudgetWithLines[]>(initialData?.budgets ?? []);
  const [unbudgeted, setUnbudgeted] = useState<UnbudgetedSummary>(initialData?.unbudgeted ?? EMPTY_UNBUDGETED);
  const [canEdit, setCanEdit] = useState(initialData?.canEditBudgets ?? false);
  const [loading, setLoading] = useState(initialData === undefined);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState("");
  const [newYear, setNewYear] = useState(String(new Date().getFullYear()));
  const [newPeriod, setNewPeriod] = useState<BudgetPeriodType>("annual");
  const [newTotal, setNewTotal] = useState("");
  const [saving, setSaving] = useState(false);

  const [editingBudget, setEditingBudget] = useState<string | null>(null);
  const [addingLineFor, setAddingLineFor] = useState<string | null>(null);
  const [editingLine, setEditingLine] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetchBudgets(slug);
    if (res.ok) {
      setBudgets(res.data.budgets ?? []);
      setUnbudgeted(res.data.unbudgeted ?? EMPTY_UNBUDGETED);
      setCanEdit(Boolean(res.data.canEditBudgets));
      setError(null);
    } else {
      setError(res.message);
    }
    setLoading(false);
  }, [slug]);

  useEffect(() => {
    if (initialData === undefined) void load();
  }, [initialData, load]);

  const run = async (fn: () => Promise<{ ok: boolean; message?: string }>, success: string) => {
    setSaving(true);
    const res = await fn();
    setSaving(false);
    if (!res.ok) {
      setError(res.message ?? null);
      return false;
    }
    setError(null);
    setNotice(success);
    await load();
    return true;
  };

  const submitNew = async () => {
    const year = Number(newYear);
    if (!newName.trim()) return setError("Give the budget a name.");
    if (!Number.isInteger(year) || year < 2020 || year > 2100) return setError("Enter a year between 2020 and 2100.");
    const total = newTotal.trim() ? centsFromRandInput(newTotal) : 0;
    if (total === null) return setError("Enter the planned total in rand, for example 5000.");
    const ok = await run(
      () => createBudget(slug, { name: newName.trim(), fiscalYear: year, periodType: newPeriod, totalPlannedCents: total }),
      "Budget created."
    );
    if (ok) {
      setShowNew(false);
      setNewName("");
      setNewTotal("");
    }
  };

  const totals = budgets.reduce(
    (acc, b) => ({
      planned: acc.planned + (b.totals?.plannedCents ?? 0),
      approved: acc.approved + (b.totals?.approvedCents ?? 0),
      pending: acc.pending + (b.totals?.pendingCents ?? 0),
    }),
    { planned: 0, approved: 0, pending: 0 }
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-label="Department spend summary" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={CARD}>
          <p className={LABEL}>Planned</p>
          <p className="text-2xl font-semibold text-ink">{formatRand(totals.planned)}</p>
        </div>
        <div className={CARD}>
          <p className={LABEL}>Approved spend</p>
          <p className="text-2xl font-semibold text-emerald-800">{formatRand(totals.approved)}</p>
        </div>
        <div className={CARD}>
          <p className={LABEL}>Pending review</p>
          <p className="text-2xl font-semibold text-amber-800">{formatRand(totals.pending)}</p>
        </div>
        <div className="border border-amber-700/30 bg-amber-50/60 p-4 md:p-5" data-testid="unbudgeted-card">
          <p className={LABEL}>Unbudgeted receipts</p>
          <p className="text-2xl font-semibold text-ink">{formatRand(unbudgeted.unbudgetedTotalCents)}</p>
          <p className="mt-1 text-sm text-ink/70">
            {unbudgeted.unbudgetedReceiptCount} receipt{unbudgeted.unbudgetedReceiptCount === 1 ? "" : "s"} not linked to a budget line ·{" "}
            {formatRand(unbudgeted.unbudgetedApprovedCents)} approved, {formatRand(unbudgeted.unbudgetedPendingCents)} pending
          </p>
        </div>
      </section>

      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="success">{notice}</Notice> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold tracking-tight text-ink">{departmentName} budgets</h2>
        {canEdit ? (
          <button type="button" className={BTN_PRIMARY} onClick={() => setShowNew((v) => !v)} aria-expanded={showNew}>
            {showNew ? "Close" : "New budget"}
          </button>
        ) : null}
      </div>

      {showNew && canEdit ? (
        <section aria-label="New budget" className={CARD}>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="nb-name" className={LABEL}>Budget name</label>
              <input id="nb-name" className={INPUT} value={newName} maxLength={120} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. 2027 Ministry Budget" />
            </div>
            <div className="min-w-0">
              <label htmlFor="nb-year" className={LABEL}>Year</label>
              <input id="nb-year" inputMode="numeric" min={2020} max={2100} className={INPUT} value={newYear} onChange={(e) => setNewYear(e.target.value)} />
            </div>
            <div className="min-w-0">
              <label htmlFor="nb-period" className={LABEL}>Period</label>
              <select id="nb-period" className={INPUT} value={newPeriod} onChange={(e) => setNewPeriod(e.target.value as BudgetPeriodType)}>
                {PERIODS.map((p) => (
                  <option key={p} value={p}>{periodTypeLabel(p)}</option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="nb-total" className={LABEL}>Planned total (R, optional)</label>
              <input id="nb-total" inputMode="decimal" className={INPUT} value={newTotal} onChange={(e) => setNewTotal(e.target.value)} />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={BTN_PRIMARY} disabled={saving} onClick={() => void submitNew()}>Create budget</button>
            <button type="button" className={BTN} onClick={() => setShowNew(false)}>Cancel</button>
          </div>
        </section>
      ) : null}

      {loading ? (
        <p className="text-sm text-ink/60" role="status">Loading budgets…</p>
      ) : budgets.length === 0 ? (
        <p className="border border-ink/15 bg-white px-4 py-8 text-center text-sm text-ink/70">
          No budgets yet.{canEdit ? " Create one to plan this department's spending." : " Your department leader can create one."}
        </p>
      ) : (
        budgets.map((b) => (
          <section key={b.id} aria-label={b.name} className="border border-ink/25 bg-white">
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/15 px-4 py-4 md:px-5">
              <div className="min-w-0">
                <h3 className="break-words text-lg font-semibold text-ink">{b.name}</h3>
                <p className="mt-0.5 text-sm text-ink/65">
                  {b.fiscalYear} · {periodTypeLabel(b.periodType)} · {budgetStatusLabel(b.status)}
                </p>
              </div>
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BTN} onClick={() => setEditingBudget(editingBudget === b.id ? null : b.id)}>
                    {editingBudget === b.id ? "Close" : "Edit budget"}
                  </button>
                  <ConfirmDelete
                    label="Delete budget"
                    question="Delete this budget and its lines?"
                    onConfirm={async () => { await run(() => deleteBudget(slug, b.id), "Budget deleted."); }}
                  />
                </div>
              ) : null}
            </header>

            {editingBudget === b.id && canEdit ? (
              <BudgetEditor
                budget={b}
                saving={saving}
                onCancel={() => setEditingBudget(null)}
                onSave={async (input) => {
                  const ok = await run(() => updateBudget(slug, b.id, input), "Budget updated.");
                  if (ok) setEditingBudget(null);
                }}
              />
            ) : null}

            <div className="px-4 py-3 text-sm text-ink/75 md:px-5">
              Planned {formatRand(b.totals?.plannedCents ?? 0)} · Approved {formatRand(b.totals?.approvedCents ?? 0)} · Pending{" "}
              {formatRand(b.totals?.pendingCents ?? 0)} · Remaining {formatRand(b.totals?.remainingCents ?? 0)}
            </div>

            <ul className="flex flex-col divide-y divide-ink/10 border-t border-ink/10">
              {(b.lines ?? []).length === 0 ? (
                <li className="px-4 py-4 text-sm text-ink/60 md:px-5">No budget lines yet.</li>
              ) : (
                (b.lines ?? []).map((line) => (
                  <li key={line.id} className="px-4 py-4 md:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words font-semibold text-ink">
                          {line.name}
                          {!line.isActive ? <span className="ml-2 text-xs font-normal text-ink/55">(inactive)</span> : null}
                        </p>
                        <p className="text-xs text-ink/60">
                          {line.category ? `${line.category} · ` : ""}
                          {line.receiptCount} receipt{line.receiptCount === 1 ? "" : "s"}
                          {line.xeroAccountCode ? ` · Xero ${line.xeroAccountCode}` : ""}
                        </p>
                      </div>
                      {canEdit ? (
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className={BTN} onClick={() => setEditingLine(editingLine === line.id ? null : line.id)}>
                            {editingLine === line.id ? "Close" : "Edit line"}
                          </button>
                          <ConfirmDelete
                            label="Delete line"
                            question="Delete this line?"
                            onConfirm={async () => { await run(() => deleteLine(slug, b.id, line.id), "Budget line deleted."); }}
                          />
                        </div>
                      ) : null}
                    </div>
                    <LineProgressBar line={line} />
                    {editingLine === line.id && canEdit ? (
                      <LineEditor
                        line={line}
                        saving={saving}
                        onCancel={() => setEditingLine(null)}
                        onSave={async (input) => {
                          const ok = await run(() => updateLine(slug, b.id, line.id, input), "Budget line updated.");
                          if (ok) setEditingLine(null);
                        }}
                      />
                    ) : null}
                  </li>
                ))
              )}
            </ul>

            {canEdit ? (
              <div className="border-t border-ink/10 px-4 py-3 md:px-5">
                {addingLineFor === b.id ? (
                  <LineEditor
                    saving={saving}
                    onCancel={() => setAddingLineFor(null)}
                    onSave={async (input) => {
                      const ok = await run(
                        () => createLine(slug, b.id, { ...input, name: input.name ?? "" }),
                        "Budget line added."
                      );
                      if (ok) setAddingLineFor(null);
                    }}
                  />
                ) : (
                  <button type="button" className={BTN} onClick={() => setAddingLineFor(b.id)}>
                    Add budget line
                  </button>
                )}
              </div>
            ) : null}
          </section>
        ))
      )}
    </div>
  );
}

function BudgetEditor({
  budget,
  saving,
  onSave,
  onCancel,
}: {
  budget: BudgetDto;
  saving: boolean;
  onSave: (input: { name: string; fiscalYear: number; periodType: BudgetPeriodType; status: BudgetStatus; totalPlannedCents: number }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(budget.name);
  const [year, setYear] = useState(String(budget.fiscalYear));
  const [period, setPeriod] = useState<BudgetPeriodType>(budget.periodType);
  const [status, setStatus] = useState<BudgetStatus>(budget.status);
  const [total, setTotal] = useState(randInputFromCents(budget.totalPlannedCents));
  const [err, setErr] = useState<string | null>(null);
  const id = `be-${budget.id}`;
  return (
    <div className="border-b border-ink/10 bg-bone/10 px-4 py-4 md:px-5">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div className="min-w-0"><label htmlFor={`${id}-name`} className={LABEL}>Name</label><input id={`${id}-name`} className={INPUT} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="min-w-0"><label htmlFor={`${id}-year`} className={LABEL}>Year</label><input id={`${id}-year`} inputMode="numeric" className={INPUT} value={year} onChange={(e) => setYear(e.target.value)} /></div>
        <div className="min-w-0">
          <label htmlFor={`${id}-period`} className={LABEL}>Period</label>
          <select id={`${id}-period`} className={INPUT} value={period} onChange={(e) => setPeriod(e.target.value as BudgetPeriodType)}>
            {PERIODS.map((p) => <option key={p} value={p}>{periodTypeLabel(p)}</option>)}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor={`${id}-status`} className={LABEL}>Status</label>
          <select id={`${id}-status`} className={INPUT} value={status} onChange={(e) => setStatus(e.target.value as BudgetStatus)}>
            {STATUSES.map((s) => <option key={s} value={s}>{budgetStatusLabel(s)}</option>)}
          </select>
        </div>
        <div className="min-w-0"><label htmlFor={`${id}-total`} className={LABEL}>Planned total (R)</label><input id={`${id}-total`} inputMode="decimal" className={INPUT} value={total} onChange={(e) => setTotal(e.target.value)} /></div>
      </div>
      {err ? <p className="mt-2 text-sm text-rose-800">{err}</p> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={saving}
          onClick={() => {
            const t = centsFromRandInput(total || "0");
            if (!name.trim()) return setErr("Give the budget a name.");
            if (t === null) return setErr("Enter the planned total in rand.");
            setErr(null);
            void onSave({ name: name.trim(), fiscalYear: Number(year), periodType: period, status, totalPlannedCents: t });
          }}
        >
          Save budget
        </button>
        <button type="button" className={BTN} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function LineEditor({
  line,
  saving,
  onSave,
  onCancel,
}: {
  line?: BudgetLineDto;
  saving: boolean;
  onSave: (input: { name: string; category: string | null; plannedCents: number; xeroAccountCode: string | null; isActive: boolean }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(line?.name ?? "");
  const [category, setCategory] = useState(line?.category ?? "");
  const [planned, setPlanned] = useState(line ? randInputFromCents(line.plannedCents) : "");
  const [code, setCode] = useState(line?.xeroAccountCode ?? "");
  const [active, setActive] = useState(line?.isActive ?? true);
  const [err, setErr] = useState<string | null>(null);
  const id = `le-${line?.id ?? "new"}`;
  return (
    <div className="mt-3 border border-ink/15 bg-bone/10 p-3 md:p-4">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0"><label htmlFor={`${id}-name`} className={LABEL}>Line name</label><input id={`${id}-name`} className={INPUT} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Hospitality" /></div>
        <div className="min-w-0"><label htmlFor={`${id}-planned`} className={LABEL}>Planned amount (R)</label><input id={`${id}-planned`} inputMode="decimal" className={INPUT} value={planned} onChange={(e) => setPlanned(e.target.value)} /></div>
        <div className="min-w-0"><label htmlFor={`${id}-cat`} className={LABEL}>Category (optional)</label><input id={`${id}-cat`} className={INPUT} value={category} onChange={(e) => setCategory(e.target.value)} /></div>
        <div className="min-w-0"><label htmlFor={`${id}-code`} className={LABEL}>Xero account code (optional)</label><input id={`${id}-code`} className={INPUT} value={code} onChange={(e) => setCode(e.target.value)} /></div>
      </div>
      <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-ink">
        <input type="checkbox" className="h-6 w-6" checked={active} onChange={(e) => setActive(e.target.checked)} />
        Show this line when people submit receipts
      </label>
      {err ? <p className="mt-2 text-sm text-rose-800">{err}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={saving}
          onClick={() => {
            const p = centsFromRandInput(planned || "0");
            if (!name.trim()) return setErr("Give the line a name.");
            if (p === null) return setErr("Enter the planned amount in rand.");
            setErr(null);
            void onSave({ name: name.trim(), category: category.trim() || null, plannedCents: p, xeroAccountCode: code.trim() || null, isActive: active });
          }}
        >
          {line ? "Save line" : "Add line"}
        </button>
        <button type="button" className={BTN} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
