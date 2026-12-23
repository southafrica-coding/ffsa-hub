"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, XCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { SectionBar } from "@/components/ffsa";
import {
  fetchCampaignPreflight,
  type PreflightCheck,
  type PreflightResult,
  type PreflightStatus,
} from "@/lib/comms/wave3-api";

const STATUS_BADGE: Record<PreflightStatus, { label: string; cls: string }> = {
  pass: { label: "Ready", cls: "border-grass text-grass-text bg-white" },
  warn: { label: "Review", cls: "border-amber-border text-amber bg-white" },
  fail: { label: "Action needed", cls: "border-destructive text-destructive bg-white" },
};

function StatusIcon({ status }: { status: PreflightStatus }) {
  if (status === "pass") return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />;
  if (status === "warn") return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />;
  return <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />;
}

export function CampaignPreflightPanel({
  campaignId,
  compact = false,
  onResult,
  fetcher = fetch,
}: {
  campaignId: string;
  compact?: boolean;
  onResult?: (result: PreflightResult | null) => void;
  fetcher?: typeof fetch;
}) {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<PreflightResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const res = await fetchCampaignPreflight(campaignId, fetcher);
    setLoading(false);
    if (!res.ok) {
      setResult(null);
      setErrorMsg(res.message);
      onResult?.(null);
      return;
    }
    setResult(res.data);
    onResult?.(res.data);
  }, [campaignId, fetcher, onResult]);

  useEffect(() => {
    void load();
  }, [load]);

  const badge = result ? STATUS_BADGE[result.status] : null;
  const visibleChecks: PreflightCheck[] = result
    ? compact
      ? result.checks.filter((c) => c.status !== "pass").length > 0
        ? result.checks.filter((c) => c.status !== "pass" || c.id === "resend_tracking" || c.id === "audience_consent")
        : result.checks.slice(0, 4)
      : result.checks
    : [];

  return (
    <section className="border border-ink bg-white" data-testid="campaign-preflight">
      {!compact && (
        <SectionBar
          title="Deliverability & consent pre-flight"
          meta={loading ? "Checking…" : result ? (result.canSend ? "Ready to send" : "Fix blockers before sending") : "Unavailable"}
        />
      )}

      <div className={compact ? "space-y-3 p-3.5" : "space-y-4 p-4 sm:p-5"}>
        {compact && (
          <div className="flex items-center justify-between gap-2">
            <span className="mono-label text-ink">Deliverability pre-flight</span>
            {badge && (
              <span className={`border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] ${badge.cls}`}>
                {badge.label}
              </span>
            )}
          </div>
        )}

        {loading && (
          <p className="text-sm text-[color:var(--text-secondary)]">Checking sender, domain DNS, consent, and privacy settings…</p>
        )}

        {!loading && errorMsg && (
          <div className="flex flex-wrap items-center justify-between gap-3 border border-rule bg-bone p-3 text-xs text-[color:var(--text-secondary)]">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex min-h-[44px] items-center gap-1.5 border border-rule bg-white px-3 text-xs font-medium text-ink hover:border-ink"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {!loading && result && (
          <>
            {/* Audience & Privacy summary */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="border border-rule bg-bone/50 px-3 py-2.5">
                <div className="mono-label text-[color:var(--text-tertiary)]">Eligible to send</div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums text-ink">
                  {result.audience.included.toLocaleString()}
                </div>
              </div>
              <div className="border border-rule bg-bone/50 px-3 py-2.5">
                <div className="mono-label text-[color:var(--text-tertiary)]">Excluded by consent</div>
                <div className="mt-0.5 text-lg font-semibold tabular-nums text-[color:var(--text-secondary)]">
                  {result.audience.excludedByConsent.toLocaleString()}
                </div>
              </div>
              <div className="border border-rule bg-bone/50 px-3 py-2.5">
                <div className="mono-label text-[color:var(--text-tertiary)]">Privacy tracking</div>
                {result.tracking.confirmedOff ? (
                  <div className="mt-0.5 flex items-center gap-1.5 text-sm font-medium text-ink" data-testid="preflight-tracking-off">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                    Open &amp; click OFF
                  </div>
                ) : (
                  <div className="mt-0.5 flex items-center gap-1.5 text-sm font-medium text-amber-700" data-testid="preflight-tracking-unconfirmed">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Not confirmed
                  </div>
                )}
              </div>
            </div>

            {/* Individual checks */}
            <ul className="divide-y divide-rule border border-rule">
              {visibleChecks.map((check) => (
                <li key={check.id} className="flex items-start gap-2.5 px-3 py-2.5 text-sm" data-testid={`preflight-check-${check.id}`}>
                  <StatusIcon status={check.status} />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-ink">{check.label}</div>
                    <p className="text-xs text-[color:var(--text-secondary)]">{check.message}</p>
                  </div>
                </li>
              ))}
            </ul>

            {!compact && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--text-tertiary)]">
                <span>Privacy-first delivery: Resend open and click tracking stay off.</span>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 border border-rule bg-white px-3 text-xs font-medium text-ink hover:border-ink"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Re-run check
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
