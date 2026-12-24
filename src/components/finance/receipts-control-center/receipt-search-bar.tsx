"use client";

import { useId } from "react";
import { BTN, INPUT, LABEL } from "@/components/departments/receipts/receipts-ui-shared";
import {
  MAX_SEARCH_LENGTH,
  PAYMENT_FILTER_OPTIONS,
  activeFilterCount,
  hasActiveSearchOrFilters,
  type ReceiptFilters,
} from "./receipt-search-filters";
import type { PaymentMethod } from "@/lib/finance/base-receipts-client";

export interface DepartmentOption {
  id: string;
  name: string;
}

export interface ReceiptSearchBarProps {
  filters: ReceiptFilters;
  onChange: (next: ReceiptFilters) => void;
  onClear: () => void;
  departments: DepartmentOption[];
  filtersOpen: boolean;
  onToggleFilters: () => void;
}

/** Phone-first search bar with secondary filters tucked behind a "Filters" toggle. */
export default function ReceiptSearchBar({ filters, onChange, onClear, departments, filtersOpen, onToggleFilters }: ReceiptSearchBarProps) {
  const uid = useId();
  const count = activeFilterCount(filters);
  const active = hasActiveSearchOrFilters(filters);
  const set = (patch: Partial<ReceiptFilters>) => onChange({ ...filters, ...patch });

  return (
    <section aria-label="Search and filter receipts" className="flex min-w-0 flex-col gap-2" data-testid="receipt-search-bar">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-stretch">
        <div className="relative min-w-0 flex-1">
          <label htmlFor={uid + "-q"} className="sr-only">
            Search receipts
          </label>
          <input
            id={uid + "-q"}
            type="search"
            inputMode="search"
            maxLength={MAX_SEARCH_LENGTH}
            autoComplete="off"
            className={INPUT + " pr-12 [&::-webkit-search-cancel-button]:hidden"}
            placeholder="Search vendor, note, person, or amount…"
            value={filters.q}
            onChange={(e) => set({ q: e.target.value })}
          />
          {filters.q ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => set({ q: "" })}
              className="absolute inset-y-0 right-0 flex min-h-[44px] min-w-[44px] items-center justify-center text-lg text-ink/70 hover:text-ink"
            >
              <span aria-hidden>×</span>
            </button>
          ) : null}
        </div>
        <button
          type="button"
          className={BTN + " shrink-0 gap-1 self-start sm:self-auto"}
          aria-expanded={filtersOpen}
          aria-controls={uid + "-filters"}
          onClick={onToggleFilters}
        >
          Filters{count > 0 ? " · " + count : ""}
        </button>
      </div>

      {filtersOpen ? (
        <div id={uid + "-filters"} className="grid min-w-0 gap-3 border border-ink/15 bg-bone/10 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0">
            <label htmlFor={uid + "-dept"} className={LABEL}>
              Department
            </label>
            <select id={uid + "-dept"} className={INPUT} value={filters.departmentId} onChange={(e) => set({ departmentId: e.target.value })}>
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor={uid + "-from"} className={LABEL}>
              From
            </label>
            <input id={uid + "-from"} type="date" className={INPUT} value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} />
          </div>
          <div className="min-w-0">
            <label htmlFor={uid + "-to"} className={LABEL}>
              To
            </label>
            <input id={uid + "-to"} type="date" className={INPUT} value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} />
          </div>
          <div className="min-w-0">
            <label htmlFor={uid + "-pay"} className={LABEL}>
              Payment method
            </label>
            <select
              id={uid + "-pay"}
              className={INPUT}
              value={filters.paymentMethod}
              onChange={(e) => set({ paymentMethod: e.target.value as PaymentMethod | "" })}
            >
              {PAYMENT_FILTER_OPTIONS.map((o) => (
                <option key={o.value || "all"} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}

      {active ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BTN} onClick={onClear}>
            Clear filters
          </button>
        </div>
      ) : null}
    </section>
  );
}
