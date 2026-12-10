"use client";

import Link from "next/link";
import { STAGE_KEYS, STAGE_LABELS, type StageCounts } from "@/lib/training/stage-counts";
import { useSchoolsAnalytics } from "./use-schools-analytics";
import { WidgetShell, WidgetEmpty } from "./widget-shell";

// "How many people are applied, accepted and enrolled at each school."
// Each person is in one stage only (lib/training/stage-counts), so Applied +
// Accepted + Enrolled + the other stages (declined, withdrawn, ...) add up to
// Total. The other stages are shown under the numbers so Total visibly adds up.
// On a phone each school stacks: name on its own line, the four numbers below.
// Self-hides for anyone the analytics endpoint refuses — the same belt-and-
// braces the other permission-scoped cards use.
export function SchoolsCountsCard() {
  const state = useSchoolsAnalytics();

  if (state.status !== "ready") return null;
  const { programs, totals } = state.data;
  if (programs.length === 0) return null;

  return (
    <WidgetShell title="Applications and enrolment" href="/schools">
      {/* Aggregate strip — only present for viewers scoped to every school. */}
      {totals && (
        <div
          style={{
            padding: "1rem 1.5rem",
            borderBottom: "1px solid var(--rule)",
            background: "var(--surface-2)",
          }}
        >
          <div className="grid grid-cols-4 gap-x-4">
            <TotalCell label="Applied" value={totals.stages.applied} />
            <TotalCell label="Accepted" value={totals.stages.accepted} accent />
            <TotalCell label="Enrolled" value={totals.stages.enrolled} />
            <TotalCell label="Total" value={totals.stages.total} />
          </div>
          {otherStages(totals.stages) && (
            <p
              style={{
                fontSize: "11px",
                color: "var(--text-tertiary)",
                marginTop: "0.6rem",
                letterSpacing: "0.02em",
              }}
            >
              Total also includes {otherStages(totals.stages)}
            </p>
          )}
        </div>
      )}

      <div>
        {programs.map((p) => (
          <Link
            key={p.id}
            href={`/schools/${p.id}`}
            className="grid grid-cols-4 items-center gap-x-2.5 gap-y-2.5 transition-colors duration-150 hover:bg-[color:var(--surface-2)] min-[480px]:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]"
            style={{
              padding: "0.85rem 1.5rem",
              borderBottom: "1px solid var(--surface-2)",
            }}
          >
            <div className="col-span-4 min-[480px]:col-span-1" style={{ minWidth: 0 }}>
              <p
                style={{
                  fontSize: "13px",
                  fontWeight: 500,
                  color: "var(--text-primary)",
                  overflowWrap: "anywhere",
                }}
              >
                {p.name}
              </p>
              <p
                style={{
                  fontSize: "10px",
                  color: "var(--text-tertiary)",
                  marginTop: "2px",
                  letterSpacing: "0.08em",
                }}
              >
                {p.code}
                {p.stages.applied > 0 && (
                  <span style={{ color: "var(--ink)" }}>
                    {" · "}
                    {p.stages.applied} awaiting decision
                  </span>
                )}
              </p>
              {otherStages(p.stages) && (
                <p
                  style={{
                    fontSize: "10px",
                    color: "var(--text-tertiary)",
                    marginTop: "2px",
                    letterSpacing: "0.04em",
                  }}
                >
                  Total also includes {otherStages(p.stages)}
                </p>
              )}
            </div>
            <Count label="Applied" value={p.stages.applied} />
            <Count label="Accepted" value={p.stages.accepted} accent />
            <Count label="Enrolled" value={p.stages.enrolled} />
            <Count label="Total" value={p.stages.total} />
          </Link>
        ))}
      </div>

      {programs.length === 0 && <WidgetEmpty>No schools are active.</WidgetEmpty>}
    </WidgetShell>
  );
}

/** Declined, withdrawn and the rest, only when there are any. Not in the three headline numbers, but in Total. */
function otherStages(stages: StageCounts): string | null {
  const parts = STAGE_KEYS.filter(
    (key) => !["applied", "accepted", "enrolled"].includes(key) && stages[key] > 0
  ).map((key) => `${stages[key]} ${STAGE_LABELS[key].toLowerCase()}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function Count({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: number;
  accent?: boolean;
}) {
  return (
    <div className="text-left min-[480px]:text-right" style={{ minWidth: "44px" }}>
      <p
        style={{
          fontFamily: "var(--font-condensed)", fontWeight: 900, textTransform: "uppercase",
          fontSize: "1.35rem",
          lineHeight: 1,
          color: accent ? "var(--ink)" : "var(--text-primary)",
        }}
      >
        {value}
      </p>
      <p
        style={{
          fontSize: "8px",
          letterSpacing: "0.16em",
          fontWeight: 700,
          color: "var(--text-tertiary)",
          textTransform: "uppercase",
          marginTop: "3px",
        }}
      >
        {label}
      </p>
    </div>
  );
}

function TotalCell({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: number;
  accent?: boolean;
}) {
  return (
    <div>
      <p
        style={{
          fontSize: "9px",
          letterSpacing: "0.18em",
          fontWeight: 700,
          color: "var(--text-tertiary)",
          textTransform: "uppercase",
          marginBottom: "3px",
        }}
      >
        {label}
      </p>
      <p
        style={{
          fontFamily: "var(--font-condensed)", fontWeight: 900, textTransform: "uppercase",
          fontSize: "clamp(1.45rem, 6.4vw, 1.9rem)",
          lineHeight: 1,
          color: accent ? "var(--ink)" : "var(--text-primary)",
        }}
      >
        {value}
      </p>
    </div>
  );
}
