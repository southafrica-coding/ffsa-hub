"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FUNNEL_STAGES,
  type FinanceReturnAction,
  type ReceiptDto545,
  activeBudgetLines,
  batchApprove,
  budgetImpactCopy,
  centsFromRandInput,
  createPaymentCard,
  createXeroRule,
  fetchFinanceReceiptFileUrl,
  deleteXeroRule,
  fetchBudgets,
  fetchFinanceSettings,
  fetchPaymentCards,
  fetchReimbursements,
  fetchXeroAccounts,
  fetchXeroRules,
  formatRand,
  markReimbursementsPaid,
  ownReceiptIds,
  paymentMethodLabel,
  randInputFromCents,
  receiptStatusLabel,
  saveCoding,
  saveFinanceSettings,
  splitRemainingCents,
  syncXeroAccounts,
  updatePaymentCard,
  updateXeroRule,
  urls,
  validateSplits,
  type BudgetLineDto,
  type FinanceReceiptDto,
  type FinanceSettings,
  type FunnelResponse,
  type FunnelStage,
  type PaymentCardDto,
  type PaymentMethod,
  type ReimbursementsResponse,
  type XeroAccountsResponse,
  type XeroRuleDto,
} from "@/lib/finance/base-receipts-client";
import ReceiptFilePreview from "@/components/departments/receipts/receipt-file-preview";
import FinanceReturnActions, { type FinanceReturnMode } from "./finance-return-actions";
import { CARD_RECONCILIATION_COPY, bankFeedSkippedNote, countBankFeedSkipped, groupTrackingOptions } from "./coding-declutter";
import TrackingMappingsSection from "./tracking-mappings-section";
import type { TrackingMappingsResponse } from "./tracking-mappings-client";
import { fetchTrackingMappings } from "./tracking-mappings-client";
import ReceiptSearchBar, { type DepartmentOption } from "./receipt-search-bar";
import {
  EMPTY_FILTERS,
  SEARCH_DEBOUNCE_MS,
  clampSearchQuery,
  serverAppliedQuery,
  applyClientFilters,
  exportSearchUrl,
  fetchFunnelSearch,
  funnelSearchUrl,
  hasActiveSearchOrFilters,
  type ReceiptFilters,
  type SearchStage,
} from "./receipt-search-filters";
import {
  BTN,
  BTN_PRIMARY,
  CARD,
  ConfirmDelete,
  INPUT,
  LABEL,
  Notice,
  StatusPill,
  formatShortDate,
} from "@/components/departments/receipts/receipts-ui-shared";

type Tab = "funnel" | "reimbursements" | "setup";
type LineOption = BudgetLineDto & { budgetName: string };

export interface FinanceControlCenterProps {
  viewerId: string;
  /** Viewer is an unscoped admin/super_admin: may approve/reject receipts in every department. */
  canDecideAllReceipts?: boolean;
  /** Department ids where the viewer is a leader and may approve/reject receipts. */
  decidableDepartmentIds?: string[];
  initialTab?: Tab;
  initialStage?: FunnelStage;
  initialFunnel?: FunnelResponse;
  initialSelectedId?: string | null;
  initialLines?: Record<string, LineOption[]>;
  initialCards?: PaymentCardDto[];
  initialAccounts?: XeroAccountsResponse;
  initialReimbursements?: ReimbursementsResponse;
  initialRules?: XeroRuleDto[];
  initialSettings?: { settings: FinanceSettings; canEdit: boolean };
  /** Test/preview hook: open a return/reject form in the review panel. */
  returnInitialMode?: FinanceReturnMode | null;
  /** Test/preview hook: start with "More options" / "Split this receipt" expanded in the review panel. */
  codingInitialMoreOpen?: boolean;
  codingInitialSplitOpen?: boolean;
  /** Test/preview hook: tracking mappings data for the Settings tab. */
  initialTrackingMappings?: TrackingMappingsResponse;
  /** Test/preview hook: start with search/filters set. */
  initialFilters?: Partial<ReceiptFilters>;
  /** Test/preview hook: start with the secondary filters expanded. */
  initialFiltersOpen?: boolean;
  /** Test/preview hook: department options for the filter. */
  initialDepartments?: DepartmentOption[];
}

const CHECK = "h-6 w-6 shrink-0";

export default function FinanceControlCenter(props: FinanceControlCenterProps) {
  const [tab, setTab] = useState<Tab>(props.initialTab ?? "funnel");
  const tabs: { key: Tab; label: string }[] = [
    { key: "funnel", label: "Receipts" },
    { key: "reimbursements", label: "Reimbursements" },
    { key: "setup", label: "Xero, cards & settings" },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div role="tablist" aria-label="Finance receipts" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`inline-flex min-h-[44px] min-w-[44px] items-center border px-4 py-2 text-sm font-semibold ${
              tab === t.key ? "border-ink bg-ink text-white" : "border-ink/30 bg-white text-ink hover:bg-bone/40"
            }`}
          >
            {t.label}
          </button>
        ))}
        <Link href="/finance" className={`${BTN} ml-auto`}>
          Finance home
        </Link>
      </div>
      {tab === "funnel" ? <FunnelTab {...props} /> : null}
      {tab === "reimbursements" ? <ReimbursementsTab initial={props.initialReimbursements} /> : null}
      {tab === "setup" ? (
        <SetupTab initialRules={props.initialRules} initialCards={props.initialCards} initialAccounts={props.initialAccounts} initialSettings={props.initialSettings} initialTrackingMappings={props.initialTrackingMappings} />
      ) : null}
    </div>
  );
}

/* ═══════════════ Funnel ═══════════════ */

function mergeDepartments(prev: DepartmentOption[], next: DepartmentOption[]): DepartmentOption[] {
  const map = new Map(prev.map((d) => [d.id, d]));
  for (const d of next) if (d.id && !map.has(d.id)) map.set(d.id, d);
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function allCount(data: FunnelResponse | null): { count: number; amountCents: number } | undefined {
  if (!data) return undefined;
  if (data.counts.all) return data.counts.all;
  const stages: FunnelStage[] = ["needs_info", "submitted", "approved", "synced_xero", "rejected"];
  return stages.reduce(
    (acc, s) => ({ count: acc.count + (data.counts[s]?.count ?? 0), amountCents: acc.amountCents + (data.counts[s]?.amountCents ?? 0) }),
    { count: 0, amountCents: 0 }
  );
}

function FunnelTab({ viewerId, returnInitialMode, codingInitialMoreOpen, codingInitialSplitOpen, initialFilters, initialFiltersOpen, initialDepartments, initialStage, initialFunnel, initialSelectedId, initialLines, initialCards, initialAccounts }: FinanceControlCenterProps) {
  const [stage, setStage] = useState<SearchStage>(initialStage ?? (!initialFunnel || initialFunnel.stage === "all" ? "submitted" : initialFunnel.stage));
  const [filters, setFilters] = useState<ReceiptFilters>({ ...EMPTY_FILTERS, ...(initialFilters ?? {}) });
  const [debouncedQ, setDebouncedQ] = useState(clampSearchQuery(initialFilters?.q ?? ""));
  const [filtersOpen, setFiltersOpen] = useState(Boolean(initialFiltersOpen));
  const [departments, setDepartments] = useState<DepartmentOption[]>(initialDepartments ?? []);
  const requestSeq = useRef(0);
  const [data, setData] = useState<FunnelResponse | null>(initialFunnel ?? null);
  const [loading, setLoading] = useState(initialFunnel === undefined);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [bankFeedNote, setBankFeedNote] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [syncToXero, setSyncToXero] = useState(false);
  const [approving, setApproving] = useState(false);
  const [openId, setOpenId] = useState<string | null>(initialSelectedId ?? null);
  const [cards, setCards] = useState<PaymentCardDto[]>(initialCards ?? []);
  const [accounts, setAccounts] = useState<XeroAccountsResponse | null>(initialAccounts ?? null);
  const [linesBySlug, setLinesBySlug] = useState<Record<string, LineOption[]>>(initialLines ?? {});

  const { departmentId, from, to, paymentMethod } = filters;
  const load = useCallback(
    async (s: SearchStage) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      const res = await fetchFunnelSearch(funnelSearchUrl(s, { q: "", departmentId, from, to, paymentMethod }, debouncedQ));
      // Ignore stale responses from earlier searches/filters.
      if (seq !== requestSeq.current) return;
      if (res.ok) {
        setData(res.data);
        setError(null);
      } else setError(res.message);
      setLoading(false);
    },
    [departmentId, from, to, paymentMethod, debouncedQ]
  );

  // Debounce the search text (~300ms) before asking the server.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(clampSearchQuery(filters.q)), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [filters.q]);

  useEffect(() => {
    if (initialFunnel === undefined) void load(stage);
  }, [initialFunnel, load, stage]);

  // Department options for the filter: from tracking mappings when available, plus any seen in the list.
  useEffect(() => {
    if (initialDepartments !== undefined) return;
    void fetchTrackingMappings().then((res) => {
      if (res.ok) setDepartments((prev) => mergeDepartments(prev, (res.data.departments ?? []).map((d) => ({ id: d.id, name: d.name }))));
    });
  }, [initialDepartments]);

  useEffect(() => {
    const seen = (data?.receipts ?? []).map((r) => ({ id: r.departmentId, name: r.departmentName }));
    if (seen.length) setDepartments((prev) => mergeDepartments(prev, seen));
  }, [data]);

  useEffect(() => {
    if (initialCards === undefined) void fetchPaymentCards().then((r) => r.ok && setCards(r.data.cards ?? []));
    if (initialAccounts === undefined) void fetchXeroAccounts().then((r) => r.ok && setAccounts(r.data));
  }, [initialCards, initialAccounts]);

  const loadedReceipts = useMemo(() => data?.receipts ?? [], [data]);
  const cardLabel = useCallback(
    (cardId: string | null | undefined) => {
      const c = cardId ? cards.find((x) => x.id === cardId) : undefined;
      return c ? c.label + (c.last4 ? " " + c.last4 : "") : null;
    },
    [cards]
  );
  // If the server already searched for the current query, trust its rows (it also matches
  // submitter email, which the row payload doesn't carry). Otherwise filter q on the client,
  // including while a newly typed query is still waiting for its debounced response.
  const serverSearched = serverAppliedQuery(data, filters.q) && debouncedQ === clampSearchQuery(filters.q);
  // Instant client-side filtering (also the fallback while the server doesn't filter on q yet).
  const receipts = useMemo(
    () => applyClientFilters(loadedReceipts, filters, { cardLabel, skipQuery: serverSearched }),
    [loadedReceipts, filters, cardLabel, serverSearched]
  );
  const searchActive = hasActiveSearchOrFilters(filters);
  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setSelected([]);
  };
  const open = receipts.find((r) => r.id === openId) ?? loadedReceipts.find((r) => r.id === openId) ?? null;

  useEffect(() => {
    if (!open || initialLines?.[open.departmentSlug]) return;
    const slug = open.departmentSlug;
    if (linesBySlug[slug]) return;
    void fetchBudgets(slug).then((r) => {
      if (r.ok) setLinesBySlug((prev) => ({ ...prev, [slug]: activeBudgetLines(r.data.budgets ?? []) }));
    });
  }, [open, linesBySlug, initialLines]);

  const ownSelected = ownReceiptIds(receipts, viewerId, selected);
  const canApprove = data?.canApprove ?? false;

  const approve = async () => {
    if (selected.length === 0) return;
    const ids = receipts.filter((r) => selected.includes(r.id) && r.status === "submitted" && r.submittedBy !== viewerId).map((r) => r.id);
    if (ids.length === 0) return;
    setApproving(true);
    setNotice(null);
    setBankFeedNote(null);
    const res = await batchApprove({ receiptIds: ids, syncToXero });
    setApproving(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setError(null);
    const failed = res.data.results.filter((r) => !r.approved).length;
    const xeroNote = syncToXero && !res.data.xeroDraftsEnabled ? " Xero drafts are switched off, so nothing was sent to Xero." : "";
    const bankFeed = countBankFeedSkipped(res.data.results);
    setBankFeedNote(bankFeedSkippedNote(bankFeed));
    setNotice(
      `Approved ${res.data.approvedCount} receipt${res.data.approvedCount === 1 ? "" : "s"}${
        res.data.syncedCount ? `, ${res.data.syncedCount} synced to Xero` : ""
      }.${failed ? ` ${failed} could not be approved (already decided or not found).` : ""}${xeroNote}`
    );
    setSelected([]);
    void load(stage);
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7" role="group" aria-label="Receipt stages">
        {[...FUNNEL_STAGES, { stage: "all" as SearchStage, label: "All" }].map(({ stage: s, label }) => {
          const c = s === "all" ? allCount(data) : data?.counts?.[s];
          const active = stage === s;
          return (
            <button
              key={s}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setStage(s);
                setSelected([]);
                setOpenId(null);
                if (initialFunnel === undefined) void load(s);
              }}
              className={`flex min-h-[44px] min-w-0 flex-col items-start justify-center border px-3 py-2 text-left ${
                active ? "border-ink bg-ink text-white" : "border-ink/25 bg-white text-ink hover:bg-bone/30"
              }`}
            >
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em]">{label}</span>
              <span className="text-lg font-semibold leading-tight">{c?.count ?? 0}</span>
              <span className={`text-xs ${active ? "text-white/75" : "text-ink/60"}`}>{formatRand(c?.amountCents ?? 0)}</span>
            </button>
          );
        })}
      </div>

      <ReceiptSearchBar
        filters={filters}
        onChange={(next) => {
          setFilters(next);
          setSelected([]);
        }}
        onClear={clearFilters}
        departments={departments}
        filtersOpen={filtersOpen}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
      />

      <div className="flex flex-wrap items-center gap-3">
        <a href={searchActive || stage !== "submitted" ? exportSearchUrl(stage, filters) : urls.exportCsv()} className={BTN} download>
          Export CSV
        </a>
        {canApprove ? (
          <>
            <button type="button" className={BTN_PRIMARY} disabled={selected.length === 0 || approving || ownSelected.length > 0} onClick={() => void approve()}>
              {approving ? "Approving…" : `Batch approve${selected.length ? ` (${selected.length})` : ""}`}
            </button>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-ink">
              <input type="checkbox" className={CHECK} checked={syncToXero} onChange={(e) => setSyncToXero(e.target.checked)} />
              Sync draft to Xero
            </label>
          </>
        ) : null}
      </div>
      {canApprove ? (
        <p className="text-xs text-ink/65" data-testid="batch-card-reconciliation-note">
          Leave “Sync draft to Xero” off for Base bank card receipts. {CARD_RECONCILIATION_COPY}
        </p>
      ) : null}
      {ownSelected.length > 0 ? (
        <Notice tone="warn">
          {ownSelected.length === 1 ? "One selected receipt was" : `${ownSelected.length} selected receipts were`} submitted by you. You can&apos;t approve your own receipts — untick {ownSelected.length === 1 ? "it" : "them"} or ask another finance team member.
        </Notice>
      ) : null}
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      {bankFeedNote ? <Notice tone="info">{bankFeedNote}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      <div className={`grid min-w-0 gap-5 ${open ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]" : ""}`}>
        <section aria-label="Receipts in this stage" className="min-w-0">
          {loading ? (
            <p className="text-sm text-ink/60" role="status">Loading receipts…</p>
          ) : receipts.length === 0 && searchActive ? (
            <div className="flex flex-col items-center gap-3 border border-ink/15 bg-white px-4 py-8 text-center">
              <p className="text-sm text-ink/70">
                {filters.q.trim() ? "No receipts match “" + filters.q.trim() + "”" : "No receipts match these filters"}
                {stage !== "all" ? " in this stage. Try “All” to search every stage." : "."}
              </p>
              <button type="button" className={BTN} onClick={clearFilters}>
                Clear filters
              </button>
            </div>
          ) : receipts.length === 0 ? (
            <p className="border border-ink/15 bg-white px-4 py-8 text-center text-sm text-ink/70">Nothing in this stage right now.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {receipts.map((r) => {
                const own = r.submittedBy === viewerId;
                // Batch approve only accepts submitted receipts, and never the approver's own.
                const selectable = canApprove && r.status === "submitted" && !own;
                const notSelectableReason = !canApprove
                  ? null
                  : own && r.status === "submitted"
                    ? "Can't be approved by you — another finance team member must approve it"
                    : r.status === "needs_info"
                      ? "Needs info — can't be approved until it's completed and resubmitted"
                      : r.status !== "submitted"
                        ? `${receiptStatusLabel(r.status)} — not waiting for approval`
                        : null;
                return (
                  <li key={r.id} className={`flex min-w-0 items-start gap-3 border bg-white p-3 ${openId === r.id ? "border-ink" : "border-ink/20"}`}>
                    {selectable ? (
                      <label className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center">
                        <span className="sr-only">Select {r.merchant}</span>
                        <input
                          type="checkbox"
                          className={CHECK}
                          checked={selected.includes(r.id)}
                          onChange={(e) => setSelected((prev) => (e.target.checked ? [...prev, r.id] : prev.filter((x) => x !== r.id)))}
                        />
                      </label>
                    ) : null}
                    {canApprove && !selectable ? (
                      <label className="flex min-h-[44px] min-w-[44px] cursor-not-allowed items-center justify-center">
                        <input type="checkbox" className={`${CHECK} opacity-40`} disabled aria-label={`${r.merchant} can't be batch approved`} />
                      </label>
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="break-words font-semibold text-ink">{r.merchant}</p>
                          <p className="text-sm text-ink/65">
                            {r.departmentName} · {formatShortDate(r.receiptDate)}
                            {r.submittedByName ? ` · ${r.submittedByName}` : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className="font-semibold text-ink">{formatRand(r.amountCents)}</span>
                          <StatusPill status={r.status} />
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        {r.flagged && r.potentialDuplicateOfId && !r.isDuplicateDismissed ? (
                          <span className="border border-amber-700/40 bg-amber-50 px-2 py-0.5 text-amber-900">Possible duplicate</span>
                        ) : null}
                        {r.budgetImpact?.wouldExceedBudget ? (
                          <span className="border border-rose-700/40 bg-rose-50 px-2 py-0.5 text-rose-900">Over budget</span>
                        ) : null}
                        {!r.budgetLineId && !(r.splits && r.splits.length) ? (
                          <span className="border border-ink/20 bg-bone/20 px-2 py-0.5 text-ink/75">Unbudgeted</span>
                        ) : null}
                        {own ? <span className="border border-ink/20 px-2 py-0.5 text-ink/75">Your receipt</span> : null}
                        {notSelectableReason ? <span className="text-ink/60">{notSelectableReason}</span> : null}
                        {r.xeroAccountCode ? <span className="text-ink/60">Xero {r.xeroAccountCode}</span> : null}
                      </div>
                      <button type="button" className={`${BTN} mt-3`} onClick={() => setOpenId(openId === r.id ? null : r.id)} aria-expanded={openId === r.id}>
                        {openId === r.id ? "Close review" : "Review & code"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {open ? (
          <CodingPanel
            key={open.id}
            receipt={open}
            viewerId={viewerId}
            lines={linesBySlug[open.departmentSlug] ?? []}
            cards={cards.filter((c) => c.isActive)}
            accounts={accounts}
            onClose={() => setOpenId(null)}
            onSaved={() => void load(stage)}
            canReturn={canApprove}
            returnInitialMode={returnInitialMode}
            moreInitialOpen={codingInitialMoreOpen}
            splitInitialOpen={codingInitialSplitOpen}
          />
        ) : null}
      </div>
    </div>
  );
}

/* ═══════════════ Coding panel ═══════════════ */

interface SplitRow {
  budgetLineId: string;
  description: string;
  amount: string;
  xeroAccountCode: string;
  xeroTrackingOption: string;
}

function CodingPanel({
  receipt,
  viewerId,
  lines,
  cards,
  accounts,
  onClose,
  onSaved,
  canReturn,
  returnInitialMode,
  moreInitialOpen = false,
  splitInitialOpen,
}: {
  receipt: FinanceReceiptDto;
  viewerId: string;
  lines: LineOption[];
  cards: PaymentCardDto[];
  accounts: XeroAccountsResponse | null;
  onClose: () => void;
  onSaved: () => void;
  /** Viewer is finance staff (funnel canApprove): may return for info / reject via POST /api/finance/receipts/[id]/return. */
  canReturn: boolean;
  returnInitialMode?: FinanceReturnMode | null;
  moreInitialOpen?: boolean;
  splitInitialOpen?: boolean;
}) {
  const [account, setAccount] = useState(receipt.xeroAccountCode ?? "");
  const [tracking, setTracking] = useState(receipt.xeroTrackingOption ?? "");
  // Live Xero audit: 91.2% of Spend Money lines are tax NONE, so default to NONE when unset.
  const [taxType, setTaxType] = useState(receipt.xeroTaxType?.trim() || "NONE");
  const [budgetLineId, setBudgetLineId] = useState(receipt.budgetLineId ?? "");
  const [method, setMethod] = useState<PaymentMethod | "">(receipt.paymentMethod ?? "");
  const [cardId, setCardId] = useState(receipt.paymentCardId ?? "");
  const [kind, setKind] = useState(receipt.purchaseKind ?? "");
  const [detailMerchant, setDetailMerchant] = useState(receipt.merchant);
  const [detailAmount, setDetailAmount] = useState(randInputFromCents(receipt.amountCents));
  const [detailDate, setDetailDate] = useState(receipt.receiptDate);
  const [splits, setSplits] = useState<SplitRow[]>(
    (receipt.splits ?? []).map((s) => ({
      budgetLineId: s.budgetLineId ?? "",
      description: s.description ?? "",
      amount: randInputFromCents(s.amountCents),
      xeroAccountCode: s.xeroAccountCode ?? "",
      xeroTrackingOption: s.xeroTrackingOption ?? "",
    }))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const locked = receipt.status === "synced_xero";

  const splitCents = splits.map((s) => ({ amountCents: centsFromRandInput(s.amount) ?? 0 }));
  const editedCents = centsFromRandInput(detailAmount);
  const splitTotalCents = editedCents !== null && editedCents > 0 ? editedCents : receipt.amountCents;
  const remaining = splitRemainingCents(splitTotalCents, splitCents);
  const splitError = validateSplits(splitTotalCents, splitCents);
  const hadSplits = (receipt.splits ?? []).length > 0;
  // Existing splits are never hidden silently: the section starts open when the receipt already has splits.
  const [splitOpen, setSplitOpen] = useState(splitInitialOpen ?? hadSplits);
  const [moreOpen, setMoreOpen] = useState(moreInitialOpen);
  const trackingGroups = groupTrackingOptions(accounts?.trackingOptions);

  const save = async (extra: { dismissDuplicate?: boolean } = {}) => {
    if (splits.length > 0 && splitError) {
      // Reopen a collapsed split editor so the split problem is visible.
      setSplitOpen(true);
      setError(splitError);
      return;
    }
    const detailCents = centsFromRandInput(detailAmount);
    if (!detailMerchant.trim()) return setError("Add the shop or vendor name.");
    if (detailCents === null || detailCents <= 0) return setError("Enter the total amount in rand.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(detailDate)) return setError("Choose the date on the receipt.");
    setSaving(true);
    setError(null);
    const body: Parameters<typeof saveCoding>[1] = {
      xeroAccountCode: account.trim() || null,
      xeroTrackingOption: tracking.trim() || null,
      xeroTaxType: taxType.trim() || null,
      budgetLineId: budgetLineId || null,
      paymentMethod: method || null,
      paymentCardId: method === "base_card" ? cardId || null : null,
      purchaseKind: kind.trim() || null,
      ...(detailMerchant.trim() && detailMerchant.trim() !== receipt.merchant ? { merchant: detailMerchant.trim() } : {}),
      ...(detailCents !== null && detailCents > 0 && detailCents !== receipt.amountCents ? { amountCents: detailCents } : {}),
      ...(detailDate && detailDate !== receipt.receiptDate ? { receiptDate: detailDate } : {}),
      ...extra,
    };
    if (splits.length > 0) {
      body.splits = splits.map((s, i) => ({
        departmentId: receipt.departmentId,
        budgetLineId: s.budgetLineId || null,
        description: s.description.trim() || null,
        amountCents: centsFromRandInput(s.amount) ?? 0,
        xeroAccountCode: s.xeroAccountCode.trim() || null,
        xeroTrackingOption: s.xeroTrackingOption.trim() || null,
        sortOrder: i,
      }));
    } else if (hadSplits) {
      body.splits = null;
    }
    const res = await saveCoding(receipt.id, body);
    setSaving(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setNotice(extra.dismissDuplicate ? "Marked as not a duplicate." : "Coding saved.");
    onSaved();
  };

  const onReturned = (_r: ReceiptDto545, action: FinanceReturnAction) => {
    setError(null);
    setNotice(action === "needs_info" ? "Sent back to the submitter as Needs info." : "Receipt rejected.");
    onSaved();
  };

  const canAct = canReturn && receipt.status === "submitted" && receipt.submittedBy !== viewerId;

  return (
    <aside aria-label={`Review ${receipt.merchant}`} className="min-w-0 border border-ink bg-white">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-ink/15 px-4 py-3">
        <div className="min-w-0">
          <p className={LABEL}>Review &amp; coding</p>
          <h2 className="break-words text-lg font-semibold text-ink">{receipt.merchant}</h2>
          <p className="text-sm text-ink/65">
            {receipt.departmentName} · {formatShortDate(receipt.receiptDate)} · {formatRand(receipt.amountCents)}
          </p>
        </div>
        <button type="button" className={BTN} onClick={onClose}>Close</button>
      </header>

      <div className="flex flex-col gap-4 px-4 py-4">
        <ReceiptFilePreview
          fetchFile={() => fetchFinanceReceiptFileUrl(receipt.id)}
          hasFile={Boolean(receipt.storagePath)}
          autoLoad
        />

        <div className={`border px-4 py-3 text-sm ${receipt.budgetImpact?.wouldExceedBudget ? "border-rose-700/40 bg-rose-50 text-rose-950" : "border-ink/15 bg-bone/10 text-ink"}`}>
          <span className="font-semibold">Budget impact: </span>
          {budgetImpactCopy(receipt.budgetImpact, receipt.amountCents, receipt.budgetLineId)}
          {receipt.budgetImpact?.wouldExceedBudget ? " — this would go over the budget line." : ""}
        </div>

        {receipt.potentialDuplicateOfId && !receipt.isDuplicateDismissed ? (
          <div className="border border-amber-700/40 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <p><strong>Possible duplicate</strong> of an earlier receipt. Check before approving.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={BTN} disabled={saving || locked} onClick={() => void save({ dismissDuplicate: true })}>
                Not a duplicate
              </button>
              {canAct ? (
                <FinanceReturnActions receiptId={receipt.id} duplicate onDone={onReturned} initialMode={returnInitialMode === "reject_duplicate" ? "reject_duplicate" : null} />
              ) : null}
            </div>
          </div>
        ) : null}

        {locked ? <Notice tone="info">This receipt is synced to Xero, so its coding is locked.</Notice> : null}

        <fieldset disabled={locked} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <legend className="sr-only">Receipt details and Xero coding</legend>
          <div className="min-w-0">
            <label htmlFor="cd-merchant" className={LABEL}>Vendor</label>
            <input id="cd-merchant" className={INPUT} maxLength={160} value={detailMerchant} onChange={(e) => setDetailMerchant(e.target.value)} />
          </div>
          <div className="min-w-0">
            <label htmlFor="cd-amount" className={LABEL}>Total (R)</label>
            <input id="cd-amount" inputMode="decimal" className={INPUT} value={detailAmount} onChange={(e) => setDetailAmount(e.target.value)} />
          </div>
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="cd-date" className={LABEL}>Receipt date</label>
            <input id="cd-date" type="date" className={INPUT} value={detailDate} onChange={(e) => setDetailDate(e.target.value)} />
          </div>
          <div className="min-w-0">
            <label htmlFor="cd-account" className={LABEL}>Xero account</label>
            {accounts && accounts.accounts.length > 0 ? (
              <select id="cd-account" className={INPUT} value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">Not coded</option>
                {accounts.accounts.map((a) => (
                  <option key={a.code} value={a.code}>{a.code} · {a.name}</option>
                ))}
              </select>
            ) : (
              <input id="cd-account" className={INPUT} value={account} onChange={(e) => setAccount(e.target.value)} />
            )}
          </div>
          <div className="min-w-0">
            <label htmlFor="cd-tracking" className={LABEL}>Xero tracking option</label>
            {accounts && accounts.trackingOptions.length > 0 ? (
              <select id="cd-tracking" className={INPUT} value={tracking} onChange={(e) => setTracking(e.target.value)}>
                <option value="">None</option>
                {trackingGroups.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.options.map((t) => (
                      <option key={t.id} value={t.optionName}>{t.optionName}</option>
                    ))}
                  </optgroup>
                ))}
                {tracking && !accounts.trackingOptions.some((t) => t.optionName === tracking) ? <option value={tracking}>{tracking}</option> : null}
              </select>
            ) : (
              <input id="cd-tracking" className={INPUT} value={tracking} onChange={(e) => setTracking(e.target.value)} />
            )}
            {trackingGroups.length > 1 ? (
              <p className="mt-1 text-xs text-ink/60">Grouped by {(() => { const l = trackingGroups.map((g) => g.label); return l.length > 2 ? l.slice(0, -1).join(", ") + " and " + l[l.length - 1] : l.join(" and "); })()}.</p>
            ) : null}
          </div>
          <div className="min-w-0">
            <label htmlFor="cd-line" className={LABEL}>Budget line</label>
            <select id="cd-line" className={INPUT} value={budgetLineId} onChange={(e) => setBudgetLineId(e.target.value)}>
              <option value="">Unbudgeted — tag to department</option>
              {lines.map((l) => (
                <option key={l.id} value={l.id}>{l.budgetName} · {l.name}</option>
              ))}
              {budgetLineId && !lines.some((l) => l.id === budgetLineId) ? <option value={budgetLineId}>Current budget line</option> : null}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="cd-method" className={LABEL}>Payment method</label>
            <select id="cd-method" className={INPUT} value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod | "")}>
              <option value="">Not chosen yet</option>
              {(["base_card", "cash", "personal_reimbursement"] as PaymentMethod[]).map((m) => (
                <option key={m} value={m}>{paymentMethodLabel(m)}</option>
              ))}
            </select>
          </div>
          {method === "base_card" ? (
            <div className="min-w-0">
              <label htmlFor="cd-card" className={LABEL}>Base card</label>
              <select id="cd-card" className={INPUT} value={cardId} onChange={(e) => setCardId(e.target.value)}>
                <option value="">No card</option>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}{c.last4 ? ` ···· ${c.last4}` : ""}</option>
                ))}
              </select>
            </div>
          ) : null}
          {method === "base_card" ? (
            <p className="min-w-0 text-xs text-ink/70 sm:col-span-2" data-testid="coding-card-reconciliation-note">
              {CARD_RECONCILIATION_COPY}
            </p>
          ) : null}
          <div className="min-w-0">
            <label htmlFor="cd-kind" className={LABEL}>Purchase kind</label>
            <input id="cd-kind" className={INPUT} maxLength={64} value={kind} onChange={(e) => setKind(e.target.value)} />
          </div>
        </fieldset>

        <section aria-label="Split receipt" className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={BTN}
              aria-expanded={splitOpen}
              aria-controls="cd-split-panel"
              onClick={() => setSplitOpen((v) => !v)}
            >
              {splitOpen ? "Hide split" : "Split this receipt"}
            </button>
            {splits.length > 0 ? (
              <span className="inline-flex min-h-[28px] items-center border border-ink/30 bg-bone/30 px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink" data-testid="split-badge">
                Split across {splits.length} lines
              </span>
            ) : null}
          </div>
          {splitOpen ? (
          <div id="cd-split-panel" className="mt-2 border border-ink/15 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-ink">Split receipt</h3>
            {!locked ? (
              <button
                type="button"
                className={BTN}
                onClick={() =>
                  setSplits((prev) =>
                    prev.length === 0
                      ? [
                          { budgetLineId: budgetLineId, description: "", amount: "", xeroAccountCode: account, xeroTrackingOption: tracking },
                          { budgetLineId: "", description: "", amount: "", xeroAccountCode: "", xeroTrackingOption: "" },
                        ]
                      : [...prev, { budgetLineId: "", description: "", amount: "", xeroAccountCode: "", xeroTrackingOption: "" }]
                  )
                }
              >
                {splits.length === 0 ? "Split across lines" : "Add part"}
              </button>
            ) : null}
          </div>
          {splits.length === 0 ? (
            <p className="mt-1 text-sm text-ink/65">Use this when one receipt covers more than one budget line or Xero account.</p>
          ) : (
            <div className="mt-3 flex flex-col gap-3">
              {splits.map((s, i) => (
                <div key={i} className="grid min-w-0 gap-2 border border-ink/10 bg-bone/10 p-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <label htmlFor={`sp-line-${i}`} className={LABEL}>Part {i + 1} budget line</label>
                    <select id={`sp-line-${i}`} className={INPUT} disabled={locked} value={s.budgetLineId} onChange={(e) => setSplits((p) => p.map((x, j) => (j === i ? { ...x, budgetLineId: e.target.value } : x)))}>
                      <option value="">Unbudgeted</option>
                      {lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`sp-amt-${i}`} className={LABEL}>Amount (R)</label>
                    <input id={`sp-amt-${i}`} inputMode="decimal" className={INPUT} disabled={locked} value={s.amount} onChange={(e) => setSplits((p) => p.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`sp-code-${i}`} className={LABEL}>Xero account code</label>
                    <input id={`sp-code-${i}`} className={INPUT} disabled={locked} value={s.xeroAccountCode} onChange={(e) => setSplits((p) => p.map((x, j) => (j === i ? { ...x, xeroAccountCode: e.target.value } : x)))} />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`sp-desc-${i}`} className={LABEL}>Description</label>
                    <input id={`sp-desc-${i}`} className={INPUT} disabled={locked} value={s.description} onChange={(e) => setSplits((p) => p.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                  </div>
                  {!locked ? (
                    <div className="sm:col-span-2">
                      <button type="button" className={BTN} onClick={() => setSplits((p) => p.filter((_, j) => j !== i))}>Remove part</button>
                    </div>
                  ) : null}
                </div>
              ))}
              <p className={`text-sm ${remaining === 0 && !splitError ? "text-emerald-800" : "text-rose-800"}`} role="status">
                {remaining === 0 && !splitError
                  ? `All ${formatRand(splitTotalCents)} allocated.`
                  : splitError ?? `${formatRand(remaining)} remaining to allocate of ${formatRand(splitTotalCents)}.`}
              </p>
              {!locked ? (
                <div><button type="button" className={BTN} onClick={() => setSplits([])}>Remove split</button></div>
              ) : null}
            </div>
          )}
          </div>
          ) : null}
        </section>

        <section aria-label="More options" className="min-w-0">
          <button
            type="button"
            className={BTN}
            aria-expanded={moreOpen}
            aria-controls="cd-more-panel"
            onClick={() => setMoreOpen((v) => !v)}
          >
            <span aria-hidden className="mr-2">{moreOpen ? "▾" : "▸"}</span>
            {moreOpen ? "Hide more options" : "More options"}
            {!moreOpen ? <span className="ml-2 font-normal text-ink/60">· Tax {taxType || "NONE"}{receipt.notes?.trim() ? " · Has note" : ""}</span> : null}
          </button>
          {moreOpen ? (
            <div id="cd-more-panel" className="mt-2 grid min-w-0 gap-3 border border-ink/15 p-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="cd-tax" className={LABEL}>Xero tax type</label>
                <select id="cd-tax" className={INPUT} disabled={locked} value={taxType || "NONE"} onChange={(e) => setTaxType(e.target.value)}>
                  <option value="NONE">NONE · no VAT (most receipts)</option>
                  <option value="INPUT3">INPUT3 · 15% input VAT</option>
                  {taxType && taxType !== "NONE" && taxType !== "INPUT3" ? <option value={taxType}>{taxType}</option> : null}
                </select>
              </div>
              <div className="min-w-0">
                <span className={LABEL}>Reference / note</span>
                <p className="min-h-[44px] break-words border border-ink/15 bg-bone/10 px-3 py-2 text-sm text-ink/80">
                  {receipt.notes?.trim() ? receipt.notes : "No reference or note on this receipt."}
                </p>
              </div>
            </div>
          ) : null}
        </section>

        {error ? <Notice tone="error">{error}</Notice> : null}
        {notice ? <Notice tone="success">{notice}</Notice> : null}

        <div className="flex flex-wrap gap-2">
          <button type="button" className={BTN_PRIMARY} disabled={saving || locked || (splitOpen && splits.length > 0 && Boolean(splitError))} onClick={() => void save()}>
            {saving ? "Saving…" : "Save coding"}
          </button>
          <span className="inline-flex min-h-[44px] items-center text-sm text-ink/60">Status: {receiptStatusLabel(receipt.status)}</span>
        </div>
        {canAct ? (
          <div className="border-t border-ink/10 pt-3">
            <p className="mb-2 text-sm text-ink/70">Something wrong with this receipt?</p>
            <FinanceReturnActions
              receiptId={receipt.id}
              onDone={onReturned}
              initialMode={returnInitialMode && returnInitialMode !== "reject_duplicate" ? returnInitialMode : null}
            />
          </div>
        ) : canReturn && receipt.status === "submitted" && receipt.submittedBy === viewerId ? (
          <p className="text-sm text-ink/60">You submitted this receipt, so another finance team member needs to return or reject it.</p>
        ) : null}
      </div>
    </aside>
  );
}

/* ═══════════════ Reimbursements ═══════════════ */

function ReimbursementsTab({ initial }: { initial?: ReimbursementsResponse }) {
  const [status, setStatus] = useState<"owed" | "paid" | "all">("owed");
  const [data, setData] = useState<ReimbursementsResponse | null>(initial ?? null);
  const [loading, setLoading] = useState(initial === undefined);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [payingId, setPayingId] = useState<string | null>(null);

  const load = useCallback(async (s: "owed" | "paid" | "all") => {
    setLoading(true);
    const res = await fetchReimbursements(s);
    if (res.ok) {
      setData(res.data);
      setError(null);
    } else setError(res.message);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (initial === undefined) void load(status);
  }, [initial, load, status]);

  const pay = async (userId: string, ids: string[]) => {
    const reference = (refs[userId] ?? "").trim();
    if (!reference) {
      setError("Add a payout reference (for example the bank payment reference) before marking as paid.");
      return;
    }
    setPayingId(userId);
    const res = await markReimbursementsPaid({ receiptIds: ids, reference });
    setPayingId(null);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setError(null);
    setNotice(`Marked ${res.data.paidCount} receipt${res.data.paidCount === 1 ? "" : "s"} paid (${formatRand(res.data.totalPaidCents)}), reference ${res.data.reference}.`);
    void load(status);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Reimbursements</h2>
          <p className="text-sm text-ink/65">Staff who paid with their own money, grouped by person.</p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Reimbursement status">
          {(["owed", "paid", "all"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={status === s}
              onClick={() => {
                setStatus(s);
                if (initial === undefined) void load(s);
              }}
              className={`inline-flex min-h-[44px] min-w-[44px] items-center border px-3 py-2 text-sm ${status === s ? "border-ink bg-ink text-white" : "border-ink/30 bg-white text-ink"}`}
            >
              {s === "owed" ? "Owed" : s === "paid" ? "Paid" : "All"}
            </button>
          ))}
        </div>
      </div>

      {data ? (
        <div className={CARD}>
          <p className={LABEL}>Total owed</p>
          <p className="text-2xl font-semibold text-ink">{formatRand(data.totalOwedCents)}</p>
        </div>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {notice ? <Notice tone="success">{notice}</Notice> : null}

      {loading ? (
        <p className="text-sm text-ink/60" role="status">Loading reimbursements…</p>
      ) : !data || data.staff.length === 0 ? (
        <p className="border border-ink/15 bg-white px-4 py-8 text-center text-sm text-ink/70">No reimbursements here.</p>
      ) : (
        data.staff.map((person) => {
          const owedIds = person.receipts.filter((r) => r.reimbursementStatus === "owed").map((r) => r.id);
          return (
            <section key={person.userId} aria-label={person.name ?? "Staff member"} className="border border-ink/20 bg-white">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 px-4 py-3">
                <h3 className="font-semibold text-ink">{person.name ?? "Staff member"}</h3>
                <p className="text-sm text-ink/75">
                  Owed <strong className="text-ink">{formatRand(person.owedCents)}</strong> · Paid {formatRand(person.paidCents)} · {person.receiptCount} receipt{person.receiptCount === 1 ? "" : "s"}
                </p>
              </header>
              <ul className="divide-y divide-ink/10">
                {person.receipts.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                    <span className="min-w-0 break-words text-ink">{r.merchant} · {formatShortDate(r.receiptDate)}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-ink">{formatRand(r.amountCents)}</span>
                      <span className="border border-ink/20 px-2 py-0.5 text-xs text-ink/75">
                        {r.reimbursementStatus === "paid" ? `Paid${r.reimbursementReference ? ` · ${r.reimbursementReference}` : ""}` : "Owed"}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              {data.canMarkPaid && owedIds.length > 0 ? (
                <div className="flex flex-wrap items-end gap-2 border-t border-ink/10 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <label htmlFor={`ref-${person.userId}`} className={LABEL}>Payout reference</label>
                    <input id={`ref-${person.userId}`} className={INPUT} value={refs[person.userId] ?? ""} onChange={(e) => setRefs((p) => ({ ...p, [person.userId]: e.target.value }))} placeholder="e.g. EFT 24 Dec" />
                  </div>
                  <button type="button" className={BTN_PRIMARY} disabled={payingId === person.userId} onClick={() => void pay(person.userId, owedIds)}>
                    {payingId === person.userId ? "Saving…" : "Mark paid"}
                  </button>
                </div>
              ) : null}
            </section>
          );
        })
      )}
    </div>
  );
}

/* ═══════════════ Xero, cards & settings ═══════════════ */

function SetupTab({
  initialRules,
  initialCards,
  initialAccounts,
  initialSettings,
  initialTrackingMappings,
}: {
  initialRules?: XeroRuleDto[];
  initialCards?: PaymentCardDto[];
  initialAccounts?: XeroAccountsResponse;
  initialSettings?: { settings: FinanceSettings; canEdit: boolean };
  initialTrackingMappings?: TrackingMappingsResponse;
}) {
  const [accounts, setAccounts] = useState<XeroAccountsResponse | null>(initialAccounts ?? null);
  const [rules, setRules] = useState<XeroRuleDto[]>(initialRules ?? []);
  const [canManageRules, setCanManageRules] = useState(initialRules !== undefined);
  const [cards, setCards] = useState<PaymentCardDto[]>(initialCards ?? []);
  const [canManageCards, setCanManageCards] = useState(initialCards !== undefined);
  const [settings, setSettings] = useState<FinanceSettings | null>(initialSettings?.settings ?? null);
  const [canEditSettings, setCanEditSettings] = useState(initialSettings?.canEdit ?? false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const reloadAccounts = async () => {
    const r = await fetchXeroAccounts();
    if (r.ok) setAccounts(r.data);
  };
  const reloadRules = async () => {
    const r = await fetchXeroRules();
    if (r.ok) {
      setRules(r.data.rules ?? []);
      setCanManageRules(Boolean(r.data.canManage));
    }
  };
  const reloadCards = async () => {
    const r = await fetchPaymentCards(true);
    if (r.ok) {
      setCards(r.data.cards ?? []);
      setCanManageCards(Boolean(r.data.canManage));
    }
  };

  useEffect(() => {
    if (initialAccounts === undefined) void reloadAccounts();
    if (initialRules === undefined) void reloadRules();
    if (initialCards === undefined) void reloadCards();
    if (initialSettings === undefined) {
      void fetchFinanceSettings().then((r) => {
        if (r.ok) {
          setSettings(r.data.settings);
          setCanEditSettings(Boolean(r.data.canEdit));
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sync = async () => {
    setSyncing(true);
    const r = await syncXeroAccounts();
    setSyncing(false);
    if (!r.ok) return setMsg({ tone: "error", text: r.message });
    setMsg({ tone: "success", text: `Synced ${r.data.accounts} Xero accounts and ${r.data.trackingOptions} tracking options.` });
    void reloadAccounts();
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}

      <section aria-labelledby="xero-sync-h" className={CARD}>
        <h2 id="xero-sync-h" className="text-lg font-semibold text-ink">Xero accounts &amp; tracking</h2>
        <p className="mt-1 text-sm text-ink/65">
          {accounts
            ? `${accounts.accounts.length} accounts · ${accounts.trackingOptions.length} tracking options${
                accounts.lastSyncedAt ? ` · last synced ${formatShortDate(accounts.lastSyncedAt)}` : " · not synced yet"
              }`
            : "Loading Xero accounts…"}
        </p>
        <button type="button" className={`${BTN_PRIMARY} mt-3`} disabled={syncing || (accounts ? !accounts.canSync : false)} onClick={() => void sync()}>
          {syncing ? "Syncing…" : "Sync live Xero accounts & tracking"}
        </button>
      </section>

      <RulesSection rules={rules} canManage={canManageRules} accounts={accounts} onChanged={reloadRules} />
      <TrackingMappingsSection initialData={initialTrackingMappings} readOnly={!canEditSettings} />
      <CardsSection cards={cards} canManage={canManageCards} onChanged={reloadCards} />
      <SettingsSection settings={settings} canEdit={canEditSettings} onSaved={setSettings} />
    </div>
  );
}

function RulesSection({ rules, canManage, accounts, onChanged }: { rules: XeroRuleDto[]; canManage: boolean; accounts: XeroAccountsResponse | null; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [kind, setKind] = useState("");
  const [pattern, setPattern] = useState("");
  const [code, setCode] = useState("");
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = (rule?: XeroRuleDto) => {
    setEditing(rule ? rule.id : "new");
    setKind(rule?.purchaseKind ?? "");
    setPattern(rule?.merchantPattern ?? "");
    setCode(rule?.xeroAccountCode ?? "");
    setTracking(rule?.xeroTrackingOption ?? "");
    setError(null);
  };

  const save = async () => {
    if (!kind.trim()) return setError("Add a purchase kind for this rule.");
    if (!code.trim()) return setError("Choose the Xero account code for this rule.");
    setBusy(true);
    const input = { purchaseKind: kind.trim(), merchantPattern: pattern.trim() || null, xeroAccountCode: code.trim(), xeroTrackingOption: tracking.trim() || null };
    const res = editing === "new" ? await createXeroRule({ ...input, departmentId: null }) : await updateXeroRule(editing as string, input);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    setEditing(null);
    await onChanged();
  };

  const remove = async (id: string) => {
    const res = await deleteXeroRule(id);
    if (!res.ok) return setError(res.message);
    await onChanged();
  };

  const form = (
    <div className="mt-3 border border-ink/15 bg-bone/10 p-3">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0"><label htmlFor="rule-kind" className={LABEL}>Purchase kind</label><input id="rule-kind" className={INPUT} value={kind} maxLength={64} onChange={(e) => setKind(e.target.value)} /></div>
        <div className="min-w-0"><label htmlFor="rule-pattern" className={LABEL}>Vendor contains (optional)</label><input id="rule-pattern" className={INPUT} value={pattern} onChange={(e) => setPattern(e.target.value)} /></div>
        <div className="min-w-0">
          <label htmlFor="rule-code" className={LABEL}>Xero account code</label>
          {accounts && accounts.accounts.length ? (
            <select id="rule-code" className={INPUT} value={code} onChange={(e) => setCode(e.target.value)}>
              <option value="">Choose an account</option>
              {accounts.accounts.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
            </select>
          ) : (
            <input id="rule-code" className={INPUT} value={code} onChange={(e) => setCode(e.target.value)} />
          )}
        </div>
        <div className="min-w-0"><label htmlFor="rule-tracking" className={LABEL}>Tracking option (optional)</label><input id="rule-tracking" className={INPUT} value={tracking} onChange={(e) => setTracking(e.target.value)} /></div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void save()}>Save rule</button>
        <button type="button" className={BTN} onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </div>
  );

  return (
    <section aria-labelledby="rules-h" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="rules-h" className="text-lg font-semibold text-ink">Xero mapping rules</h2>
        {canManage ? <button type="button" className={BTN} onClick={() => start()}>Add rule</button> : null}
      </div>
      <p className="mt-1 text-sm text-ink/65">Rules suggest a Xero account automatically when a receipt matches.</p>
      {error ? <div className="mt-2"><Notice tone="error">{error}</Notice></div> : null}
      {editing === "new" ? form : null}
      <ul className="mt-3 flex flex-col divide-y divide-ink/10">
        {rules.length === 0 ? <li className="py-3 text-sm text-ink/60">No mapping rules yet.</li> : null}
        {rules.map((r) => (
          <li key={r.id} className="py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 text-sm">
                <p className="break-words font-semibold text-ink">{r.purchaseKind}{r.merchantPattern ? ` · vendor contains “${r.merchantPattern}”` : ""}</p>
                <p className="text-ink/65">Xero {r.xeroAccountCode}{r.xeroTrackingOption ? ` · ${r.xeroTrackingOption}` : ""} · {r.departmentId ? "One department" : "All departments"}</p>
              </div>
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BTN} onClick={() => start(r)}>Edit</button>
                  <ConfirmDelete label="Delete" question="Delete this rule?" onConfirm={() => remove(r.id)} />
                </div>
              ) : null}
            </div>
            {editing === r.id ? form : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function CardsSection({ cards, canManage, onChanged }: { cards: PaymentCardDto[]; canManage: boolean; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [label, setLabel] = useState("");
  const [last4, setLast4] = useState("");
  const [bank, setBank] = useState("");
  const [bankCode, setBankCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = (card?: PaymentCardDto) => {
    setEditing(card ? card.id : "new");
    setLabel(card?.label ?? "");
    setLast4(card?.last4 ?? "");
    setBank(card?.bankName ?? "");
    setBankCode(card?.xeroBankAccountCode ?? "");
    setError(null);
  };

  const save = async () => {
    if (!label.trim()) return setError("Give the card a name.");
    if (last4 && !/^[0-9]{4}$/.test(last4)) return setError("The last 4 digits must be exactly 4 numbers.");
    setBusy(true);
    const input = { label: label.trim(), last4: last4 || null, bankName: bank.trim() || null, xeroBankAccountCode: bankCode.trim() || null };
    const res = editing === "new" ? await createPaymentCard(input) : await updatePaymentCard(editing as string, input);
    setBusy(false);
    if (!res.ok) return setError(res.message);
    setEditing(null);
    await onChanged();
  };

  const setActive = async (card: PaymentCardDto, isActive: boolean) => {
    const res = await updatePaymentCard(card.id, { isActive });
    if (!res.ok) return setError(res.message);
    await onChanged();
  };

  const form = (
    <div className="mt-3 border border-ink/15 bg-bone/10 p-3">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0"><label htmlFor="card-label" className={LABEL}>Card name</label><input id="card-label" className={INPUT} value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} /></div>
        <div className="min-w-0"><label htmlFor="card-last4" className={LABEL}>Last 4 digits</label><input id="card-last4" inputMode="numeric" maxLength={4} className={INPUT} value={last4} onChange={(e) => setLast4(e.target.value)} /></div>
        <div className="min-w-0"><label htmlFor="card-bank" className={LABEL}>Bank (optional)</label><input id="card-bank" className={INPUT} value={bank} onChange={(e) => setBank(e.target.value)} /></div>
        <div className="min-w-0"><label htmlFor="card-code" className={LABEL}>Xero bank account code (optional)</label><input id="card-code" className={INPUT} value={bankCode} onChange={(e) => setBankCode(e.target.value)} /></div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void save()}>Save card</button>
        <button type="button" className={BTN} onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </div>
  );

  return (
    <section aria-labelledby="cards-h" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="cards-h" className="text-lg font-semibold text-ink">Base payment cards</h2>
        {canManage ? <button type="button" className={BTN} onClick={() => start()}>Add card</button> : null}
      </div>
      {error ? <div className="mt-2"><Notice tone="error">{error}</Notice></div> : null}
      {editing === "new" ? form : null}
      <ul className="mt-3 flex flex-col divide-y divide-ink/10">
        {cards.length === 0 ? <li className="py-3 text-sm text-ink/60">No Base cards yet.</li> : null}
        {cards.map((c) => (
          <li key={c.id} className="py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 text-sm">
                <p className="break-words font-semibold text-ink">{c.label}{c.last4 ? ` ···· ${c.last4}` : ""}{!c.isActive ? <span className="ml-2 font-normal text-ink/55">(removed)</span> : null}</p>
                <p className="text-ink/65">{[c.bankName, c.xeroBankAccountCode ? `Xero ${c.xeroBankAccountCode}` : null].filter(Boolean).join(" · ") || "—"}</p>
              </div>
              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BTN} onClick={() => start(c)}>Edit</button>
                  {c.isActive ? (
                    <ConfirmDelete label="Remove card" confirmLabel="Confirm remove" question="Remove this card from the list?" onConfirm={() => setActive(c, false)} />
                  ) : (
                    <button type="button" className={BTN} onClick={() => void setActive(c, true)}>Restore</button>
                  )}
                </div>
              ) : null}
            </div>
            {editing === c.id ? form : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SettingsSection({ settings, canEdit, onSaved }: { settings: FinanceSettings | null; canEdit: boolean; onSaved: (s: FinanceSettings) => void }) {
  const [auto, setAuto] = useState(settings?.autoApproveEnabled ?? false);
  const [limit, setLimit] = useState(randInputFromCents(settings?.autoApproveLimitCents ?? 50000));
  const [tax, setTax] = useState(settings?.defaultXeroTaxType ?? "");
  const [imageAbove, setImageAbove] = useState(randInputFromCents(settings?.requireReceiptImageAboveCents));
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setAuto(Boolean(settings.autoApproveEnabled));
    setLimit(randInputFromCents(settings.autoApproveLimitCents ?? 50000));
    setTax(settings.defaultXeroTaxType ?? "");
    setImageAbove(randInputFromCents(settings.requireReceiptImageAboveCents));
  }, [settings]);

  const save = async () => {
    const limitCents = centsFromRandInput(limit || "0");
    const imageCents = imageAbove.trim() ? centsFromRandInput(imageAbove) : null;
    if (limitCents === null || (imageAbove.trim() && imageCents === null)) return setMsg({ tone: "error", text: "Enter amounts in rand, for example 500." });
    setBusy(true);
    const res = await saveFinanceSettings({
      autoApproveEnabled: auto,
      autoApproveLimitCents: limitCents,
      defaultXeroTaxType: tax.trim() || null,
      requireReceiptImageAboveCents: imageCents,
    });
    setBusy(false);
    if (!res.ok) return setMsg({ tone: "error", text: res.message });
    onSaved(res.data.settings);
    setMsg({ tone: "success", text: "Settings saved." });
  };

  return (
    <section aria-labelledby="settings-h" className={CARD}>
      <h2 id="settings-h" className="text-lg font-semibold text-ink">Finance settings</h2>
      <div className="mt-3 flex flex-col gap-4">
        <button
          type="button"
          role="switch"
          aria-checked={auto}
          disabled={!canEdit}
          onClick={() => setAuto((v) => !v)}
          className={`flex min-h-[44px] w-full items-center justify-between gap-3 border px-3 py-2 text-left text-sm ${auto ? "border-ink bg-bone/30" : "border-ink/30 bg-white"} disabled:opacity-60`}
        >
          <span>
            <span className="font-semibold text-ink">Auto-approve small receipts (up to {formatRand(centsFromRandInput(limit) ?? 50000)})</span>
            <span className="block text-xs text-ink/65">Off by default for month 1. Keep it off until the team is comfortable reviewing receipts.</span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink">{auto ? "On" : "Off"}</span>
            <span className={`inline-flex h-6 w-11 items-center border border-ink px-0.5 ${auto ? "justify-end bg-ink" : "justify-start bg-white"}`} aria-hidden>
              <span className={`h-4 w-4 ${auto ? "bg-white" : "bg-ink"}`} />
            </span>
          </span>
        </button>
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          <div className="min-w-0"><label htmlFor="set-limit" className={LABEL}>Auto-approve limit (R)</label><input id="set-limit" inputMode="decimal" className={INPUT} disabled={!canEdit} value={limit} onChange={(e) => setLimit(e.target.value)} /></div>
          <div className="min-w-0"><label htmlFor="set-tax" className={LABEL}>Default Xero tax type</label><input id="set-tax" className={INPUT} disabled={!canEdit} value={tax} onChange={(e) => setTax(e.target.value)} /></div>
          <div className="min-w-0"><label htmlFor="set-image" className={LABEL}>Require receipt image above (R)</label><input id="set-image" inputMode="decimal" className={INPUT} disabled={!canEdit} value={imageAbove} onChange={(e) => setImageAbove(e.target.value)} /></div>
        </div>
        {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}
        {canEdit ? (
          <div><button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save settings"}</button></div>
        ) : (
          <p className="text-sm text-ink/60">Only finance staff can change these settings.</p>
        )}
      </div>
    </section>
  );
}
