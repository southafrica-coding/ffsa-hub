"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Trash2, RefreshCw, ShieldCheck, AlertCircle, Users, Lock } from "lucide-react";
import { SectionBar } from "@/components/ffsa";
import {
  CONSENT_EXCLUSION_META,
  CONTACT_STATUSES,
  buildSegmentPreviewRequest,
  MARKETING_STATUSES,
  fetchSegmentPreview,
  type CommsApiErrorKind,
  type SegmentLeaf,
  type SegmentPreviewResponse,
  type SegmentRule,
} from "@/lib/comms/wave3-api";

export interface SegmentOption {
  id: string;
  name: string;
}

type LeafKind = SegmentLeaf["type"];

interface RuleRow {
  id: string;
  negate: boolean;
  type: LeafKind;
  labelId: string;
  listId: string;
  countriesText: string;
  campusText: string;
  statusValue: string;
  consentValue: string;
}

const LEAF_LABELS: Record<LeafKind, string> = {
  has_label: "Has label",
  in_list: "In contact list",
  in_country: "Country",
  campus: "Campus / city",
  status: "Contact status",
  consent_status: "Email consent status",
};

const CONTACT_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  inactive: "Inactive",
  archived: "Archived",
};

const MARKETING_STATUS_LABELS: Record<string, string> = {
  subscribed: "Subscribed",
  unsubscribed_all: "Unsubscribed (all)",
  bounced: "Bounced",
  pending: "Pending",
};

function makeRow(index: number, labels: SegmentOption[], lists: SegmentOption[]): RuleRow {
  const defaultType: LeafKind = labels.length > 0 ? "has_label" : lists.length > 0 ? "in_list" : "in_country";
  return {
    id: `rule-${index}`,
    negate: false,
    type: defaultType,
    labelId: labels[0]?.id ?? "",
    listId: lists[0]?.id ?? "",
    countriesText: "South Africa",
    campusText: "",
    statusValue: "active",
    consentValue: "subscribed",
  };
}

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function buildRulesPayload(rows: readonly RuleRow[]): SegmentRule[] {
  const out: SegmentRule[] = [];
  for (const row of rows) {
    let leaf: SegmentLeaf | null = null;
    if (row.type === "has_label" && row.labelId) {
      leaf = { type: "has_label", label_id: row.labelId };
    } else if (row.type === "in_list" && row.listId) {
      leaf = { type: "in_list", list_id: row.listId };
    } else if (row.type === "in_country") {
      const countries = splitCsv(row.countriesText);
      if (countries.length > 0) leaf = { type: "in_country", countries };
    } else if (row.type === "campus") {
      const values = splitCsv(row.campusText);
      if (values.length > 0) leaf = { type: "campus", values };
    } else if (row.type === "status" && row.statusValue) {
      leaf = { type: "status", values: [row.statusValue] };
    } else if (row.type === "consent_status" && row.consentValue) {
      leaf = { type: "consent_status", values: [row.consentValue] };
    }
    if (!leaf) continue;
    out.push(row.negate ? { op: "not", rule: leaf } : leaf);
  }
  return out;
}

export function SegmentBuilder({
  labels,
  lists,
  initialLabelId,
  fetcher = fetch,
}: {
  labels: SegmentOption[];
  lists: SegmentOption[];
  initialLabelId?: string;
  fetcher?: typeof fetch;
}) {
  const [matchOp, setMatchOp] = useState<"and" | "or">("and");
  const [nextId, setNextId] = useState(2);
  const [rows, setRows] = useState<RuleRow[]>(() => {
    const first = makeRow(1, labels, lists);
    if (initialLabelId && labels.some((l) => l.id === initialLabelId)) {
      first.type = "has_label";
      first.labelId = initialLabelId;
    }
    return [first];
  });

  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<SegmentPreviewResponse | null>(null);
  const [error, setError] = useState<{ kind: CommsApiErrorKind; message: string } | null>(null);
  const [showAllReasons, setShowAllReasons] = useState(false);
  /** Rules signature the current preview was counted for (S2: stale detection). */
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const builtRules = useMemo(() => buildRulesPayload(rows), [rows]);
  const rulesKey = useMemo(() => JSON.stringify({ op: matchOp, rules: builtRules }), [matchOp, builtRules]);
  const stale = preview !== null && previewKey !== rulesKey;

  const runPreview = useCallback(async () => {
    if (builtRules.length === 0) {
      setPreview(null);
      setPreviewKey(null);
      setError({ kind: "validation", message: "Complete at least one rule to preview your audience." });
      return;
    }
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    const res = await fetchSegmentPreview(buildSegmentPreviewRequest(matchOp, builtRules, 10), fetcher);
    if (seq !== requestSeq.current) return;
    setLoading(false);
    if (!res.ok) {
      // S2: never leave old counts on screen under an error.
      setPreview(null);
      setPreviewKey(null);
      setError({ kind: res.kind, message: res.message });
      return;
    }
    setPreview(res.data);
    setPreviewKey(rulesKey);
  }, [builtRules, matchOp, rulesKey, fetcher]);

  // Run an initial preview when a valid default rule exists
  useEffect(() => {
    if (builtRules.length > 0) {
      void runPreview();
    }
    // Only on initial mount so the user controls subsequent refreshes or edits calmly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateRow(id: string, patch: Partial<RuleRow>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function addRow() {
    setRows((prev) => [...prev, makeRow(nextId, labels, lists)]);
    setNextId((n) => n + 1);
  }

  function removeRow(id: string) {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  }

  const nonZeroReasons = useMemo(() => {
    if (!preview) return [];
    return CONSENT_EXCLUSION_META.filter((m) => (preview.excludedByConsent[m.key] ?? 0) > 0);
  }, [preview]);

  const visibleReasons = showAllReasons ? CONSENT_EXCLUSION_META : nonZeroReasons;

  return (
    <div className="space-y-6" data-testid="segment-builder">
      {/* Privacy & visibility reassurance strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-rule bg-bone px-4 py-3 text-sm text-[color:var(--text-secondary)]">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-ink" aria-hidden="true" />
          <span>
            Consent rules are checked live before sending — unsubscribed, suppressed, and unconsented contacts are automatically excluded.
          </span>
        </div>
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
          Open &amp; click tracking: OFF
        </span>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Rule builder */}
        <section className="border border-ink bg-white lg:col-span-7">
          <SectionBar
            title="Audience rules"
            meta={`${rows.length} rule${rows.length === 1 ? "" : "s"}`}
          />

          <div className="space-y-4 p-4 sm:p-5">
            {/* Match mode */}
            <fieldset className="space-y-2">
              <legend className="mono-label text-[color:var(--text-secondary)]">
                Include contacts who match
              </legend>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Rule match mode">
                <button
                  type="button"
                  role="radio"
                  aria-checked={matchOp === "and"}
                  onClick={() => setMatchOp("and")}
                  className={`min-h-[44px] border px-3 py-2 text-left text-sm font-medium transition-colors ${
                    matchOp === "and"
                      ? "border-ink bg-ink text-white"
                      : "border-rule bg-white text-ink hover:border-ink"
                  }`}
                >
                  All rules (AND)
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={matchOp === "or"}
                  onClick={() => setMatchOp("or")}
                  className={`min-h-[44px] border px-3 py-2 text-left text-sm font-medium transition-colors ${
                    matchOp === "or"
                      ? "border-ink bg-ink text-white"
                      : "border-rule bg-white text-ink hover:border-ink"
                  }`}
                >
                  Any rule (OR)
                </button>
              </div>
            </fieldset>

            {/* Rule rows */}
            <div className="space-y-3">
              {rows.map((row, idx) => (
                <div
                  key={row.id}
                  className="space-y-3 border border-rule bg-bone/50 p-3.5"
                  data-testid={`segment-rule-row-${idx}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="mono-label text-[color:var(--text-tertiary)]">
                      Rule {idx + 1}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updateRow(row.id, { negate: !row.negate })}
                        aria-pressed={row.negate}
                        className={`min-h-[44px] border px-3 text-xs font-medium ${
                          row.negate
                            ? "border-ink bg-ink text-white"
                            : "border-rule bg-white text-ink hover:border-ink"
                        }`}
                      >
                        {row.negate ? "Exclude (NOT)" : "Include"}
                      </button>
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeRow(row.id)}
                          aria-label={`Remove rule ${idx + 1}`}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-rule bg-white text-[color:var(--text-secondary)] hover:border-ink hover:text-ink"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                        Filter by
                      </span>
                      <select
                        value={row.type}
                        onChange={(e) => updateRow(row.id, { type: e.target.value as LeafKind })}
                        className="min-h-[44px] w-full border border-rule bg-white px-3 text-sm text-ink focus:border-ink focus:outline-none"
                      >
                        {(Object.keys(LEAF_LABELS) as LeafKind[]).map((k) => (
                          <option key={k} value={k}>
                            {LEAF_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </label>

                    {row.type === "has_label" && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                          Label
                        </span>
                        <select
                          value={row.labelId}
                          onChange={(e) => updateRow(row.id, { labelId: e.target.value })}
                          className="min-h-[44px] w-full border border-rule bg-white px-3 text-sm text-ink focus:border-ink focus:outline-none"
                        >
                          {labels.length === 0 ? (
                            <option value="">No active labels available</option>
                          ) : (
                            labels.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))
                          )}
                        </select>
                      </label>
                    )}

                    {row.type === "in_list" && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                          Contact list
                        </span>
                        <select
                          value={row.listId}
                          onChange={(e) => updateRow(row.id, { listId: e.target.value })}
                          className="min-h-[44px] w-full border border-rule bg-white px-3 text-sm text-ink focus:border-ink focus:outline-none"
                        >
                          {lists.length === 0 ? (
                            <option value="">No contact lists available</option>
                          ) : (
                            lists.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))
                          )}
                        </select>
                      </label>
                    )}

                    {row.type === "in_country" && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                          Countries (comma-separated)
                        </span>
                        <input
                          type="text"
                          value={row.countriesText}
                          onChange={(e) => updateRow(row.id, { countriesText: e.target.value })}
                          placeholder="South Africa, Namibia"
                          className="min-h-[44px] w-full border border-rule bg-white px-3 text-sm text-ink focus:border-ink focus:outline-none"
                        />
                      </label>
                    )}

                    {row.type === "campus" && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                          Campus or city (comma-separated)
                        </span>
                        <input
                          type="text"
                          value={row.campusText}
                          onChange={(e) => updateRow(row.id, { campusText: e.target.value })}
                          placeholder="Potchefstroom, Pretoria"
                          className="min-h-[44px] w-full border border-rule bg-white px-3 text-sm text-ink focus:border-ink focus:outline-none"
                        />
                      </label>
                    )}

                    {row.type === "status" && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                          Contact status
                        </span>
                        <select
                          value={row.statusValue}
                          onChange={(e) => updateRow(row.id, { statusValue: e.target.value })}
                          className="min-h-[44px] w-full border border-rule bg-white px-3 text-sm text-ink focus:border-ink focus:outline-none"
                        >
                          {CONTACT_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {CONTACT_STATUS_LABELS[s] ?? s}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {row.type === "consent_status" && (
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                          Email consent status
                        </span>
                        <select
                          value={row.consentValue}
                          onChange={(e) => updateRow(row.id, { consentValue: e.target.value })}
                          className="min-h-[44px] w-full border border-rule bg-white px-3 text-sm text-ink focus:border-ink focus:outline-none"
                        >
                          {MARKETING_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {MARKETING_STATUS_LABELS[s] ?? s}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Action bar */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={addRow}
                className="inline-flex min-h-[44px] items-center gap-2 border border-rule bg-white px-4 text-sm font-medium text-ink hover:border-ink"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add rule
              </button>
              <button
                type="button"
                onClick={() => void runPreview()}
                disabled={loading}
                className="inline-flex min-h-[44px] items-center gap-2 border border-ink bg-ink px-5 text-sm font-medium text-white hover:bg-ink/90 disabled:opacity-60"
                data-testid="run-segment-preview"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
                {loading ? "Counting audience…" : "Preview audience"}
              </button>
            </div>
          </div>
        </section>

        {/* Right: Live consent-aware preview */}
        <section className="border border-ink bg-white lg:col-span-5" data-testid="segment-preview-panel">
          <SectionBar
            title="Consent-aware preview"
            meta={loading ? "Updating…" : stale ? "Out of date" : preview ? `${preview.count.toLocaleString()} will receive` : "Ready"}
          />

          <div className="space-y-5 p-4 sm:p-5">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-3 border border-rule-strong bg-bone p-4 text-sm text-ink"
                data-testid="segment-preview-error"
              >
                {error.kind === "forbidden" ? (
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-ink" aria-hidden="true" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-ink" aria-hidden="true" />
                )}
                <div className="space-y-1">
                  <p className="font-medium">
                    {error.kind === "forbidden" ? "Restricted audience access" : "Couldn’t preview segment"}
                  </p>
                  <p className="text-[color:var(--text-secondary)]">{error.message}</p>
                </div>
              </div>
            )}

            {!error && !preview && !loading && (
              <div className="py-6 text-center text-sm text-[color:var(--text-secondary)]">
                Choose your rules and tap <strong className="text-ink">Preview audience</strong> to see who will receive this email and who is excluded by consent.
              </div>
            )}

            {preview && stale && (
              <p
                role="status"
                className="border border-rule-strong bg-bone px-3.5 py-2.5 text-sm text-ink"
                data-testid="segment-preview-stale"
              >
                Your rules changed. Tap <strong>Preview audience</strong> to update these counts.
              </p>
            )}

            {preview && (
              <div
                className={stale ? "space-y-5 opacity-50" : "space-y-5"}
                aria-busy={loading || undefined}
                data-stale={stale ? "true" : undefined}
                data-testid="segment-preview-body"
              >
                {/* 3-up KPI strip */}
                <div className="grid grid-cols-3 border border-rule">
                  <div className="border-r border-rule p-3">
                    <div className="mono-label text-[color:var(--text-tertiary)]">Will receive</div>
                    <div className="numeral mt-1 text-[30px] leading-none text-ink" data-testid="preview-included-count">
                      {preview.count.toLocaleString()}
                    </div>
                  </div>
                  <div className="border-r border-rule p-3">
                    <div className="mono-label text-[color:var(--text-tertiary)]">Matched</div>
                    <div className="numeral mt-1 text-[30px] leading-none text-ink" data-testid="preview-matched-count">
                      {preview.matchedCount.toLocaleString()}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="mono-label text-[color:var(--text-tertiary)]">Excluded</div>
                    <div className="numeral mt-1 text-[30px] leading-none text-[color:var(--text-secondary)]" data-testid="preview-excluded-count">
                      {preview.excludedByConsentCount.toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* Consent exclusion breakdown */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="mono-label text-ink">Consent &amp; suppression exclusions</h3>
                    <button
                      type="button"
                      onClick={() => setShowAllReasons((v) => !v)}
                      className="min-h-[44px] px-2 text-xs font-medium underline underline-offset-4 text-[color:var(--text-secondary)] hover:text-ink"
                    >
                      {showAllReasons ? "Hide zero rows" : "Show all 6 checks"}
                    </button>
                  </div>

                  {preview.excludedByConsentCount === 0 && !showAllReasons ? (
                    <p className="border border-rule bg-bone/60 px-3.5 py-2.5 text-xs text-[color:var(--text-secondary)]">
                      Everyone matching these rules is eligible to receive email.
                    </p>
                  ) : (
                    <ul className="divide-y divide-rule border border-rule" data-testid="consent-exclusion-list">
                      {visibleReasons.map((meta) => {
                        const n = preview.excludedByConsent[meta.key] ?? 0;
                        return (
                          <li key={meta.key} className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-sm">
                            <div className="min-w-0">
                              <div className="font-medium text-ink">{meta.label}</div>
                              <div className="text-xs text-[color:var(--text-secondary)]">{meta.detail}</div>
                            </div>
                            <span
                              className="shrink-0 font-mono text-sm font-semibold tabular-nums text-ink"
                              data-testid={`exclusion-${meta.key}`}
                            >
                              {n.toLocaleString()}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {!preview.interestGuardApplied && (
                    <p className="text-xs text-[color:var(--text-tertiary)]">
                      Note: interest-page consent tables are not active on this database yet, so interest-topic exclusions default to 0.
                    </p>
                  )}

                  {preview.usesPreviewOnlyLeaves && (
                    <p className="text-xs text-[color:var(--text-tertiary)]">
                      Includes preview-only filters (contact status, email consent status, or campus) for quick audience checks.
                    </p>
                  )}
                </div>

                {/* Sample contacts */}
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[color:var(--text-secondary)]" aria-hidden="true" />
                    <h3 className="mono-label text-ink">
                      Sample recipients ({preview.sampleContacts.length} of {preview.count.toLocaleString()})
                    </h3>
                  </div>

                  {preview.sampleContacts.length === 0 ? (
                    <p className="border border-rule bg-bone/60 px-3.5 py-3 text-xs text-[color:var(--text-secondary)]">
                      No eligible recipients match these rules right now.
                    </p>
                  ) : (
                    <ul className="divide-y divide-rule border border-rule">
                      {preview.sampleContacts.map((c) => {
                        const name = [c.firstName, c.lastName].filter(Boolean).join(" ") || "Unnamed contact";
                        return (
                          <li key={c.id}>
                            <Link
                              href={`/contacts/${c.id}`}
                              className="flex min-h-[44px] flex-col justify-center px-3.5 py-2 hover:bg-bone/60"
                            >
                              <span className="truncate text-sm font-medium text-ink">{name}</span>
                              <span className="truncate text-xs text-[color:var(--text-secondary)]">
                                {c.email ?? "—"}
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
