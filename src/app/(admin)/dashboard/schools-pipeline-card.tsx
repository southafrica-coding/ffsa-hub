"use client";

import Link from "next/link";
import { STAGE_LABELS } from "@/lib/training/stage-counts";
import { useSchoolsAnalytics, type ProgramAnalytics } from "./use-schools-analytics";
import { WidgetShell } from "./widget-shell";

// Where people are between applying and enrolling.
//
// Each person is in one stage only (lib/training/stage-counts), so the bars
// are scaled against everyone at that school (the Total) and add up to it.
// Not each stage normalised to full width, which would make every school look
// identical.
//
// School names wrap instead of being cut short with an ellipsis, which made two
// different "Fire & Fragrance …" schools look like one. On a phone the name takes its own line and the two
// rates sit under it; from 480px they share the row, like the counts card.
export function SchoolsPipelineCard() {
  const state = useSchoolsAnalytics();

  if (state.status !== "ready") return null;
  const { programs, totals } = state.data;
  if (programs.length === 0) return null;

  // Nothing to show a funnel for until at least one person is in the pipeline.
  const withApplications = programs.filter((p) => p.stages.total > 0);
  if (withApplications.length === 0) return null;

  return (
    <WidgetShell title="Pipeline and conversion" href="/schools">
      {totals && (
        <div
          className="grid grid-cols-2"
          style={{
            padding: "1rem 1.5rem",
            borderBottom: "1px solid var(--rule)",
            background: "var(--surface-2)",
            gap: "1rem",
          }}
        >
          <RateCell
            label="Acceptance rate"
            value={totals.acceptanceRate}
            hint="of decided applications"
          />
          <RateCell
            label="Accepted → enrolled"
            value={totals.enrollmentRate}
            hint="of everyone accepted"
          />
        </div>
      )}

      <div>
        {withApplications.map((p) => (
          <Link
            key={p.id}
            href={`/schools/${p.id}`}
            className="block transition-colors duration-150 hover:bg-[color:var(--surface-2)]"
            style={{
              padding: "0.9rem 1.5rem",
              borderBottom: "1px solid var(--surface-2)",
            }}
          >
            <div
              className="flex flex-col gap-x-4 gap-y-1 min-[480px]:flex-row min-[480px]:items-baseline min-[480px]:justify-between"
            >
              <p
                style={{
                  fontSize: "13px",
                  fontWeight: 500,
                  color: "var(--text-primary)",
                  minWidth: 0,
                  overflowWrap: "anywhere",
                }}
              >
                {p.name}
              </p>
              <p
                style={{
                  fontSize: "10px",
                  color: "var(--text-tertiary)",
                  whiteSpace: "nowrap",
                  letterSpacing: "0.05em",
                }}
              >
                {p.acceptanceRate === null ? "—" : `${p.acceptanceRate}% accepted`}
                {" · "}
                {p.enrollmentRate === null ? "—" : `${p.enrollmentRate}% enrolled`}
              </p>
            </div>

            <Funnel program={p} />
          </Link>
        ))}
      </div>
    </WidgetShell>
  );
}

function Funnel({ program: p }: { program: ProgramAnalytics }) {
  const c = p.stages;
  const stages = [
    { label: STAGE_LABELS.applied, value: c.applied, color: "var(--text-tertiary)" },
    { label: STAGE_LABELS.accepted, value: c.accepted, color: "var(--ink)" },
    { label: STAGE_LABELS.enrolled, value: c.enrolled, color: "hsl(160 50% 42%)" },
    // The others only when someone is in them, so the bars add up to Total.
    ...(
      ["waitlisted", "declined", "withdrawn", "left", "other"] as const
    )
      .filter((key) => c[key] > 0)
      .map((key) => ({ label: STAGE_LABELS[key], value: c[key], color: "var(--rule-strong, #bbb)" })),
    { label: "Total", value: c.total, color: "transparent" },
  ];
  const max = Math.max(c.total, 1);

  return (
    <div style={{ marginTop: "0.6rem", display: "grid", gap: "4px" }}>
      {stages.map((s) => (
        <div
          key={s.label}
          className="flex items-center"
          style={{ gap: "0.6rem" }}
        >
          <span
            style={{
              fontSize: "8px",
              letterSpacing: "0.14em",
              fontWeight: 700,
              color: "var(--text-tertiary)",
              textTransform: "uppercase",
              width: "60px",
              flexShrink: 0,
            }}
          >
            {s.label}
          </span>
          <div
            style={{
              flex: 1,
              height: "6px",
              background: "var(--rule)",
              borderRadius: "3px",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${(s.value / max) * 100}%`,
                height: "100%",
                background: s.color,
                borderRadius: "3px",
              }}
            />
          </div>
          <span
            style={{
              fontSize: "11px",
              color: "var(--text-primary)",
              width: "34px",
              textAlign: "right",
              flexShrink: 0,
            }}
          >
            {s.value}
          </span>
        </div>
      ))}
    </div>
  );
}

function RateCell({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | null;
  hint: string;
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
          fontSize: "1.9rem",
          lineHeight: 1,
          color: "var(--ink)",
        }}
      >
        {value === null ? "—" : `${value}`}
        {value !== null && <span style={{ fontSize: "1rem" }}>%</span>}
      </p>
      <p style={{ fontSize: "9px", color: "var(--text-tertiary)", marginTop: "3px" }}>
        {hint}
      </p>
    </div>
  );
}
