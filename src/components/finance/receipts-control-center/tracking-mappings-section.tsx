"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BTN, BTN_PRIMARY, CARD, INPUT, LABEL, Notice } from "@/components/departments/receipts/receipts-ui-shared";
import {
  MINISTRIES,
  SCHOOLS,
  buildDepartmentMappings,
  categoryKey,
  fetchTrackingMappings,
  saveTrackingMappings,
  selectionFromResponse,
  suggestionOption,
  type DepartmentSelection,
  type TrackingMappingsResponse,
} from "./tracking-mappings-client";

export interface TrackingMappingsSectionProps {
  /** Test/preview hook: render with this data instead of fetching. */
  initialData?: TrackingMappingsResponse;
  /** Test/preview hook: start with read-only access (hides save controls). */
  readOnly?: boolean;
}

const same = (a: DepartmentSelection, b: DepartmentSelection) => JSON.stringify(a) === JSON.stringify(b);

/** Finance Settings: map each Hub department to one Schools and/or one Ministries Xero tracking option. */
export default function TrackingMappingsSection({ initialData, readOnly = false }: TrackingMappingsSectionProps) {
  const [data, setData] = useState<TrackingMappingsResponse | null>(initialData ?? null);
  const [initial, setInitial] = useState<DepartmentSelection>(initialData ? selectionFromResponse(initialData) : {});
  const [selection, setSelection] = useState<DepartmentSelection>(initialData ? selectionFromResponse(initialData) : {});
  const [loading, setLoading] = useState(initialData === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applyData = useCallback((d: TrackingMappingsResponse) => {
    const sel = selectionFromResponse(d);
    setData(d);
    setInitial(sel);
    setSelection(sel);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetchTrackingMappings();
    if (res.ok) {
      applyData(res.data);
      setLoadError(null);
    } else {
      setLoadError(res.message);
    }
    setLoading(false);
  }, [applyData]);

  useEffect(() => {
    if (initialData === undefined) void load();
  }, [initialData, load]);

  const dirty = !same(initial, selection);
  const changedCount = useMemo(() => (data ? buildDepartmentMappings(data, initial, selection).length : 0), [data, initial, selection]);

  const optionsFor = (category: string) =>
    (data?.trackingOptions ?? [])
      .filter((o) => categoryKey(o.trackingCategoryName) === categoryKey(category))
      .sort((a, b) => a.optionName.localeCompare(b.optionName));

  const setPick = (deptId: string, key: "schools" | "ministries", value: string) =>
    setSelection((prev) => ({ ...prev, [deptId]: { ...(prev[deptId] ?? { schools: "", ministries: "" }), [key]: value } }));

  const applySuggestion = (deptId: string) => {
    if (!data) return;
    const d = data.departments.find((x) => x.id === deptId);
    const opt = d ? suggestionOption(data, d) : undefined;
    const key = opt ? categoryKey(opt.trackingCategoryName) : null;
    if (!opt || !key) return;
    setPick(deptId, key, opt.id);
    setNotice(null);
  };

  const pendingSuggestions = (data?.departments ?? []).filter((d) => {
    const opt = data ? suggestionOption(data, d) : undefined;
    const key = opt ? categoryKey(opt.trackingCategoryName) : null;
    if (!opt || !key) return false;
    return (selection[d.id]?.[key] ?? "") !== opt.id;
  });

  const applyAll = () => {
    if (!data) return;
    setSelection((prev) => {
      const next = { ...prev };
      for (const d of pendingSuggestions) {
        const opt = suggestionOption(data, d)!;
        const key = categoryKey(opt.trackingCategoryName)!;
        next[d.id] = { ...(next[d.id] ?? { schools: "", ministries: "" }), [key]: opt.id };
      }
      return next;
    });
    setNotice(null);
  };

  const save = async () => {
    if (!data) return;
    const departmentMappings = buildDepartmentMappings(data, initial, selection);
    if (departmentMappings.length === 0) return;
    setSaving(true);
    setSaveError(null);
    setNotice(null);
    const res = await saveTrackingMappings({ departmentMappings });
    setSaving(false);
    if (!res.ok) {
      setSaveError(res.message);
      return;
    }
    applyData(res.data);
    const n = res.data.updated?.departments ?? departmentMappings.length;
    setNotice("Saved tracking mappings for " + n + " department" + (n === 1 ? "" : "s") + ".");
  };

  const deptName = (id: string | null) => (id ? data?.departments.find((d) => d.id === id)?.name ?? null : null);

  return (
    <section aria-labelledby="tracking-map-h" className={CARD} data-testid="tracking-mappings-section">
      <h2 id="tracking-map-h" className="text-lg font-semibold text-ink">
        Department → Xero tracking
      </h2>
      <p className="mt-1 text-sm text-ink/70">
        Choose the Xero tracking option each department uses. A department can have one Schools option and one Ministries option. Choose “None” to clear one.
      </p>

      {loading ? <p className="mt-3 text-sm text-ink/60" role="status">Loading tracking mappings…</p> : null}
      {loadError ? (
        <div className="mt-3 flex flex-col gap-2">
          <Notice tone="info">{loadError}</Notice>
          <div>
            <button type="button" className={BTN} onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      ) : null}

      {data && !loadError ? (
        <>
          {!readOnly && pendingSuggestions.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className={BTN} onClick={applyAll}>
                Apply all suggestions ({pendingSuggestions.length})
              </button>
              <span className="text-xs text-ink/60">Suggestions fill the pickers. Nothing is saved until you tap “Save mappings”.</span>
            </div>
          ) : null}

          {data.departments.length === 0 ? (
            <p className="mt-3 text-sm text-ink/60">No active departments found.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-3">
              {data.departments.map((d) => {
                const sel = selection[d.id] ?? { schools: "", ministries: "" };
                const opt = suggestionOption(data, d);
                const key = opt ? categoryKey(opt.trackingCategoryName) : null;
                const suggestionPending = Boolean(opt && key && sel[key] !== opt.id);
                const unmapped = !sel.schools && !sel.ministries;
                return (
                  <li key={d.id} className="min-w-0 border border-ink/15 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="break-words font-semibold text-ink">{d.name}</p>
                      {unmapped ? (
                        <span className="inline-flex items-center border border-ink/25 bg-bone/30 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink/70">
                          Not mapped
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-2 grid min-w-0 gap-3 sm:grid-cols-2">
                      {([SCHOOLS, MINISTRIES] as const).map((cat) => {
                        const k = cat === SCHOOLS ? "schools" : "ministries";
                        const id = "tm-" + d.id + "-" + k;
                        return (
                          <div key={cat} className="min-w-0">
                            <label htmlFor={id} className={LABEL}>
                              {cat} tracking option
                            </label>
                            <select id={id} className={INPUT} disabled={readOnly} value={sel[k]} onChange={(e) => setPick(d.id, k, e.target.value)}>
                              <option value="">None</option>
                              {optionsFor(cat).map((o) => (
                                <option key={o.id} value={o.id}>
                                  {o.optionName}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                    {d.suggestedTracking ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-ink/75">
                        <span>
                          Suggested: {d.suggestedTracking.trackingCategoryName} · {d.suggestedTracking.optionName}
                          {d.suggestedTracking.source === "audit" ? " (from the Xero audit)" : ""}
                          {!opt ? " — not in the synced Xero options yet" : ""}
                        </span>
                        {!readOnly && suggestionPending ? (
                          <button type="button" className={BTN} onClick={() => applySuggestion(d.id)}>
                            Apply suggestion
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          {saveError ? <div className="mt-3"><Notice tone="error">{saveError}</Notice></div> : null}
          {notice ? <div className="mt-3"><Notice tone="success">{notice}</Notice></div> : null}

          {!readOnly ? (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button type="button" className={BTN_PRIMARY} disabled={!dirty || saving} onClick={() => void save()}>
                {saving ? "Saving…" : "Save mappings"}
              </button>
              {dirty ? (
                <button type="button" className={BTN} disabled={saving} onClick={() => setSelection(initial)}>
                  Undo changes
                </button>
              ) : null}
              {dirty ? <span className="text-sm text-ink/60">{changedCount} department{changedCount === 1 ? "" : "s"} changed</span> : null}
            </div>
          ) : null}

          {data.suggestedMappings.length > 0 || data.cards.length > 0 ? (
            <div className="mt-6 border-t border-ink/10 pt-4">
              <h3 className="font-semibold text-ink">Base cards and Xero bank accounts</h3>
              <p className="mt-1 text-sm text-ink/70">
                Card spending is reconciled from the bank account the card draws on. These are the Xero audit’s suggestions for which tracking each card’s bank account usually carries.
              </p>
              {data.suggestedMappings.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-2">
                  {data.suggestedMappings.map((s) => {
                    const cardLabels = s.cardIds
                      .map((id) => data.cards.find((c) => c.id === id))
                      .filter((c): c is NonNullable<typeof c> => Boolean(c))
                      .map((c) => c.label + (c.last4 ? " ···· " + c.last4 : ""));
                    return (
                      <li key={s.bankAccountCode} className="min-w-0 border border-ink/15 bg-bone/10 px-3 py-2 text-sm text-ink">
                        <span className="font-semibold">
                          {s.bankAccountCode} {s.bankAccountName}
                        </span>{" "}
                        → {s.trackingCategoryName} · {s.trackingOptionName}
                        {!s.trackingOptionFound ? <span className="text-ink/60"> (not in the synced Xero options yet)</span> : null}
                        <span className="block text-xs text-ink/65">
                          {cardLabels.length > 0 ? "Cards: " + cardLabels.join(", ") : "No Base card is linked to this bank account yet."}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {data.cards.length > 0 ? (
                <ul className="mt-3 flex flex-col gap-2">
                  {data.cards.map((c) => {
                    const dept = c.departmentName ?? deptName(c.departmentId);
                    return (
                      <li key={c.id} className="min-w-0 border border-ink/15 px-3 py-2 text-sm text-ink">
                        <span className="font-semibold">
                          {c.label}
                          {c.last4 ? " ···· " + c.last4 : ""}
                        </span>
                        {!c.isActive ? <span className="text-ink/60"> (inactive)</span> : null}
                        <span className="block text-xs text-ink/70">
                          Xero bank account: {c.xeroBankAccountCode ? c.xeroBankAccountCode + (c.xeroBankAccountName ? " " + c.xeroBankAccountName : "") : "not set"} · Department: {dept ?? "none"}
                        </span>
                        {c.departmentTracking.length > 0 ? (
                          <span className="block text-xs text-ink/70">
                            Department tracking: {c.departmentTracking.map((o) => o.trackingCategoryName + " · " + o.optionName).join(", ")}
                          </span>
                        ) : null}
                        {c.suggestedTracking ? (
                          <span className="block text-xs text-ink/70">
                            Suggested tracking: {c.suggestedTracking.trackingCategoryName} · {c.suggestedTracking.optionName}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
