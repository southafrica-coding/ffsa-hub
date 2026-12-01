"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SectionBar } from "@/components/ffsa";
import {
  ADMIN_ORDERS_ERROR_CODES,
  AdminOrdersApiError,
  adminOrdersErrorCopy,
  adminOrdersFiltersActive,
  buildAdminOrdersExportUrl,
  createAdminOrdersClient,
  DEFAULT_PAGE_SIZE,
  emptyAdminOrdersQuery,
  MAX_Q_LENGTH,
  ORDER_STATUSES,
  ORDER_STATUS_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  buildAdminOrdersListSearch,
  parseAdminOrdersSearchParams,
  serializeAdminOrdersSearchParams,
  validateAdminOrdersQuery,
  type AdminOrdersListResponse,
  type AdminOrdersQuery,
} from "@/lib/store/admin-orders-client";
import type { OrderStatus, PaymentMethod } from "@/lib/store/types";
import { OrdersRows } from "./orders-rows";

const SEARCH_DEBOUNCE_MS = 300;

type ListError = { code: string; field: string | null };

const FIELD_CODES = new Set<string>(ADMIN_ORDERS_ERROR_CODES);

export type StoreOrdersListViewProps = {
  query: AdminOrdersQuery;
  qDraft: string;
  result: AdminOrdersListResponse | null;
  loading: boolean;
  error: ListError | null;
  onQDraftChange: (value: string) => void;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
  onToggleMethod: (method: PaymentMethod) => void;
  onStatusChange: (status: OrderStatus | "") => void;
  onClear: () => void;
  onRetry: () => void;
  onPage: (page: number) => void;
};

function fieldError(error: ListError | null, field: string): string | null {
  if (!error || error.field !== field || !FIELD_CODES.has(error.code)) return null;
  return adminOrdersErrorCopy(error.code);
}

function FieldNote({ id, message }: { id: string; message: string | null }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1 text-[12px] text-[color:var(--text-secondary)]">
      {message}
    </p>
  );
}

function rangeLabel(result: AdminOrdersListResponse): string {
  if (result.total === 0 || result.orders.length === 0) return `0 of ${result.total}`;
  const start = (result.page - 1) * result.page_size + 1;
  const end = (result.page - 1) * result.page_size + result.orders.length;
  return `${start}–${end} of ${result.total}`;
}

export function StoreOrdersListView({
  query,
  qDraft,
  result,
  loading,
  error,
  onQDraftChange,
  onFromChange,
  onToChange,
  onToggleMethod,
  onStatusChange,
  onClear,
  onRetry,
  onPage,
}: StoreOrdersListViewProps) {
  const filtered = adminOrdersFiltersActive(query);
  const fromMessage = fieldError(error, "from");
  const toMessage = fieldError(error, "to");
  const methodMessage = fieldError(error, "payment_method");
  const statusMessage = fieldError(error, "status");
  const pageMessage = fieldError(error, "page") ?? fieldError(error, "page_size");
  const inline = Boolean(fromMessage || toMessage || methodMessage || statusMessage || fieldError(error, "q"));
  const access = error?.code === "unauthenticated" || error?.code === "forbidden" ? error.code : null;
  const bannerText = !access && error && !inline && !pageMessage ? adminOrdersErrorCopy(error.code) : null;

  return (
    <div data-store-orders-list>
      <SectionBar
        title="Orders"
        meta={
          <span className="inline-flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span>{loading && !result ? "…" : result ? String(result.total) : ""}</span>
            {filtered && (
              <button
                type="button"
                onClick={onClear}
                className="underline"
              >
                CLEAR FILTERS
              </button>
            )}
          </span>
        }
      />

      <form
        className="border-b border-rule px-5 py-4 md:px-8"
        onSubmit={(e) => {
          e.preventDefault();
          onQDraftChange(qDraft.trim());
        }}
      >
        <div className="grid min-w-0 gap-3">
          <div className="min-w-0">
            <label htmlFor="store-orders-q" className="mono-label mb-1 block">Search</label>
            <input
              id="store-orders-q"
              type="search"
              value={qDraft}
              onChange={(e) => onQDraftChange(e.target.value.slice(0, MAX_Q_LENGTH))}
              placeholder="Name, email or reference"
              autoComplete="off"
              maxLength={MAX_Q_LENGTH}
              className="block min-h-11 w-full min-w-0 border border-input bg-white px-3 text-[14px]"
              aria-invalid={error?.field === "q" ? true : undefined}
              aria-describedby={error?.field === "q" ? "store-orders-q-error" : undefined}
            />
            <FieldNote id="store-orders-q-error" message={fieldError(error, "q")} />
          </div>

          <div className="grid min-w-0 grid-cols-2 gap-3">
            <div className="min-w-0">
              <label htmlFor="store-orders-from" className="mono-label mb-1 block">From</label>
              <input
                id="store-orders-from"
                type="date"
                value={query.from}
                onChange={(e) => onFromChange(e.target.value)}
                className="block min-h-11 w-full min-w-0 border border-input bg-white px-2 text-[14px] md:px-3"
                aria-invalid={fromMessage ? true : undefined}
                aria-describedby={fromMessage ? "store-orders-from-error" : undefined}
              />
              <FieldNote id="store-orders-from-error" message={fromMessage} />
            </div>
            <div className="min-w-0">
              <label htmlFor="store-orders-to" className="mono-label mb-1 block">To</label>
              <input
                id="store-orders-to"
                type="date"
                value={query.to}
                onChange={(e) => onToChange(e.target.value)}
                className="block min-h-11 w-full min-w-0 border border-input bg-white px-2 text-[14px] md:px-3"
                aria-invalid={toMessage ? true : undefined}
                aria-describedby={toMessage ? "store-orders-to-error" : undefined}
              />
              <FieldNote id="store-orders-to-error" message={toMessage} />
            </div>
          </div>

          <fieldset className="min-w-0">
            <legend className="mono-label mb-1">Paid by</legend>
            <div className="flex flex-wrap gap-2">
              {PAYMENT_METHODS.map((method) => {
                const on = query.payment_method.includes(method);
                return (
                  <button
                    key={method}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onToggleMethod(method)}
                    className={`inline-flex min-h-11 min-w-0 items-center border px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] ${on ? "border-ink bg-bone" : "border-rule-strong hover:border-ink"}`}
                  >
                    {PAYMENT_METHOD_LABELS[method]}
                  </button>
                );
              })}
            </div>
            <FieldNote id="store-orders-method-error" message={methodMessage} />
          </fieldset>

          <div className="min-w-0 sm:max-w-xs">
            <label htmlFor="store-orders-status" className="mono-label mb-1 block">Status</label>
            <select
              id="store-orders-status"
              value={query.status}
              onChange={(e) => onStatusChange((e.target.value || "") as OrderStatus | "")}
              className="block min-h-11 w-full min-w-0 border border-input bg-white px-3 text-[14px]"
              aria-invalid={statusMessage ? true : undefined}
              aria-describedby={statusMessage ? "store-orders-status-error" : undefined}
            >
              <option value="">All statuses</option>
              {ORDER_STATUSES.map((status) => (
                <option key={status} value={status}>{ORDER_STATUS_LABELS[status]}</option>
              ))}
            </select>
            <FieldNote id="store-orders-status-error" message={statusMessage} />
          </div>
        </div>
      </form>

      {access && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-rule bg-bone px-5 py-3 md:px-8">
          <p className="min-w-0 text-[13px]">{adminOrdersErrorCopy(access)}</p>
          {access === "unauthenticated" && (
            <a
              href="/login?redirect=/store/admin"
              className="inline-flex min-h-11 shrink-0 items-center border border-ink bg-ink px-3 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-yellow hover:bg-[var(--ink-bg-hover)]"
            >
              Sign in
            </a>
          )}
        </div>
      )}

      {bannerText && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-rule bg-bone px-5 py-3 md:px-8">
          <p className="min-w-0 text-[13px]">{bannerText}</p>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex min-h-11 shrink-0 items-center border border-ink bg-bone px-3 font-mono text-[9px] font-bold uppercase tracking-[0.14em] hover:bg-bone-2"
          >
            Retry
          </button>
        </div>
      )}

      {loading && !result && !bannerText && !access && (
        <p className="px-5 py-6 text-[14px] text-[color:var(--text-secondary)] md:px-8">Loading orders…</p>
      )}

      {!loading && result && result.orders.length === 0 && !bannerText && !access && (
        result.total > 0 ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-5 py-6 md:px-8">
            <p className="min-w-0 text-[14px] text-[color:var(--text-secondary)]">This page is past the end of the results.</p>
            <button
              type="button"
              onClick={() => onPage(1)}
              className="inline-flex min-h-11 shrink-0 items-center border border-ink bg-bone px-3 font-mono text-[9px] font-bold uppercase tracking-[0.14em] hover:bg-bone-2"
            >
              Go to page 1
            </button>
          </div>
        ) : (
          <p className="px-5 py-6 text-[14px] text-[color:var(--text-secondary)] md:px-8">
            {filtered ? "No orders match these filters." : "No orders here."}
          </p>
        )
      )}

      {result && result.orders.length > 0 && <OrdersRows orders={result.orders} />}

      {result && result.total > 0 && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 px-5 py-4 md:px-8">
          <p className="min-w-0 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-tertiary)]">
            {rangeLabel(result)}
            {pageMessage ? ` · ${pageMessage}` : ""}
          </p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <button
              type="button"
              disabled={query.page <= 1 || loading}
              onClick={() => onPage(query.page - 1)}
              className="inline-flex min-h-11 items-center border border-ink bg-bone px-3 font-mono text-[9px] font-bold uppercase tracking-[0.14em] hover:bg-bone-2 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={!result.has_more || loading}
              onClick={() => onPage(query.page + 1)}
              className="inline-flex min-h-11 items-center border border-ink bg-bone px-3 font-mono text-[9px] font-bold uppercase tracking-[0.14em] hover:bg-bone-2 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function StoreOrdersList() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = useMemo(() => {
    const parsed = parseAdminOrdersSearchParams(searchParams);
    return { ...parsed, page_size: DEFAULT_PAGE_SIZE };
  }, [searchParams]);

  const [qDraft, setQDraft] = useState(query.q);
  const [result, setResult] = useState<AdminOrdersListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ListError | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const skipDebounce = useRef(true);

  useEffect(() => {
    setQDraft(query.q);
  }, [query.q]);

  function replace(next: AdminOrdersQuery) {
    const params = serializeAdminOrdersSearchParams({ ...next, page_size: DEFAULT_PAGE_SIZE }, searchParams);
    const qs = params.toString();
    router.replace(qs ? `/store/admin?${qs}` : "/store/admin", { scroll: false });
  }

  useEffect(() => {
    if (skipDebounce.current) {
      skipDebounce.current = false;
      return;
    }
    const handle = window.setTimeout(() => {
      if (qDraft.trim() === query.q) return;
      replace({ ...query, q: qDraft.trim(), page: 1 });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
    // query is read for comparison only; debounce should not reset when the URL catches up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qDraft]);

  const listKey = `${buildAdminOrdersListSearch(query)}@${retryTick}`;

  useEffect(() => {
    const local = validateAdminOrdersQuery(query);
    if (local) {
      setError({ code: local.code, field: local.field });
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    createAdminOrdersClient()
      .list(query)
      .then((data) => {
        if (cancelled) return;
        setResult(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof AdminOrdersApiError) setError({ code: err.code, field: err.field });
        else setError({ code: "server_error", field: null });
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // listKey covers every param the request sends, plus Retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);

  return (
    <StoreOrdersListView
      query={query}
      qDraft={qDraft}
      result={result}
      loading={loading}
      error={error}
      onQDraftChange={(value) => setQDraft(value.slice(0, MAX_Q_LENGTH))}
      onFromChange={(from) => replace({ ...query, from, page: 1 })}
      onToChange={(to) => replace({ ...query, to, page: 1 })}
      onToggleMethod={(method) => {
        const on = query.payment_method.includes(method);
        const payment_method = on
          ? query.payment_method.filter((m) => m !== method)
          : [...query.payment_method, method];
        replace({ ...query, payment_method, page: 1 });
      }}
      onStatusChange={(status) => replace({ ...query, status, page: 1 })}
      onClear={() => {
        setQDraft("");
        replace(emptyAdminOrdersQuery());
      }}
      onRetry={() => setRetryTick((n) => n + 1)}
      onPage={(page) => replace({ ...query, page: Math.max(1, page) })}
    />
  );
}

/** The existing masthead export control, with the active list filters on the query string. */
export function StoreOrdersExportLink({ className }: { className: string }) {
  const searchParams = useSearchParams();
  const href = useMemo(
    () => buildAdminOrdersExportUrl({ ...parseAdminOrdersSearchParams(searchParams), page_size: DEFAULT_PAGE_SIZE }),
    [searchParams],
  );
  return (
    <a href={href} className={className}>
      Export orders
    </a>
  );
}
