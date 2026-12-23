"use client";

import { useCallback, useEffect, useState } from "react";
import {
  getPcoFallbackCopy,
  type PcoPlanItem,
  type PcoScheduleResponse,
  type PcoServiceKey,
  type PcoTeamAssignment,
} from "@/lib/prayer-worship/wave4-types";
import { fetchPcoSchedule } from "@/lib/prayer-worship/wave4-api";

interface PcoSchedulePanelProps {
  initialSchedule?: PcoScheduleResponse;
}

function formatDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) return "";
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function assignmentStatusClass(status: PcoTeamAssignment["status"]): string {
  switch (status) {
    case "confirmed":
      return "border-emerald-700/30 bg-emerald-50 text-emerald-900";
    case "unconfirmed":
      return "border-amber-700/30 bg-amber-50 text-amber-900";
    case "declined":
      return "border-rose-700/30 bg-rose-50 text-rose-900";
    default:
      return "border-border bg-bone text-[color:var(--text-secondary)]";
  }
}

function itemTypeLabel(type: PcoPlanItem["itemType"]): string {
  switch (type) {
    case "song":
      return "Song";
    case "header":
      return "Section";
    case "media":
      return "Media";
    default:
      return "Item";
  }
}

export default function PcoSchedulePanel({ initialSchedule }: PcoSchedulePanelProps) {
  const [service, setService] = useState<"all" | PcoServiceKey>("all");
  const [schedule, setSchedule] = useState<PcoScheduleResponse | null>(initialSchedule ?? null);
  const [loading, setLoading] = useState<boolean>(initialSchedule === undefined);
  const [error, setError] = useState<string | null>(null);
  const [expandedPlanIds, setExpandedPlanIds] = useState<Record<string, boolean>>({});

  const loadSchedule = useCallback(async (selectedService: "all" | PcoServiceKey) => {
    setLoading(true);
    setError(null);
    const res = await fetchPcoSchedule({ service: selectedService, limit: 6, includeTeam: true, includeItems: true });
    setLoading(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setSchedule(res.data);
  }, []);

  useEffect(() => {
    if (initialSchedule === undefined) {
      void loadSchedule(service);
    }
  }, [initialSchedule, loadSchedule, service]);

  const handleFilterChange = (next: "all" | PcoServiceKey) => {
    setService(next);
    void loadSchedule(next);
  };

  const toggleItems = (planId: string) => {
    setExpandedPlanIds((prev) => ({ ...prev, [planId]: !prev[planId] }));
  };

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-ink">Planning Center Schedule</h2>
          <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
            Read-only view of upcoming Prayer Room and Ministry Nights plans synced from Planning Center.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSchedule(service)}
          disabled={loading}
          className="inline-flex min-h-11 shrink-0 items-center border border-border bg-white px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink hover:bg-bone disabled:opacity-50"
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter Planning Center services">
        {(
          [
            { key: "all", label: "All services" },
            { key: "prayer_room", label: "Prayer Room" },
            { key: "ministry_nights", label: "Ministry Nights" },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => handleFilterChange(item.key)}
            className={`min-h-11 border px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] ${
              service === item.key ? "border-ink bg-ink text-white" : "border-border bg-white text-ink hover:bg-bone"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error ? (
        <div role="alert" className="border border-rose-700/30 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2" aria-busy="true">
          <div className="h-44 animate-pulse border border-border bg-bone" />
          <div className="h-44 animate-pulse border border-border bg-bone" />
        </div>
      ) : schedule && schedule.status !== "ok" ? (
        <section className="border border-border bg-bone p-5">
          <h3 className="text-base font-semibold text-ink">{getPcoFallbackCopy(schedule.status).title}</h3>
          <p className="mt-1.5 max-w-prose text-sm text-[color:var(--text-secondary)]">
            {getPcoFallbackCopy(schedule.status).description}
          </p>
        </section>
      ) : !schedule || schedule.plans.length === 0 ? (
        <section className="border border-border bg-bone p-5">
          <h3 className="text-base font-semibold text-ink">No upcoming plans found</h3>
          <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
            There are no upcoming Prayer Room or Ministry Nights plans scheduled in Planning Center right now.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {schedule.plans.map((plan) => {
            const expanded = Boolean(expandedPlanIds[plan.id]);
            const songsAndItems = plan.items ?? [];
            return (
              <article key={plan.id} className="min-w-0 border border-border bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
                  <div className="min-w-0">
                    <span className="inline-block border border-border bg-bone px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-secondary)]">
                      {plan.serviceTypeName}
                    </span>
                    <h3 className="mt-1.5 text-base font-semibold text-ink">
                      {plan.title || plan.seriesTitle || plan.dates}
                    </h3>
                    <p className="text-sm text-[color:var(--text-secondary)]">{plan.dates}</p>
                  </div>
                </div>

                <div className="mt-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[color:var(--text-secondary)]">
                    Scheduled team ({plan.assignments.length})
                  </p>
                  {plan.assignments.length === 0 ? (
                    <p className="mt-1 text-sm text-[color:var(--text-secondary)]">No team members assigned yet.</p>
                  ) : (
                    <ul className="mt-2 space-y-1.5">
                      {plan.assignments.map((member) => (
                        <li key={member.id} className="flex items-center justify-between gap-2 text-sm">
                          <div className="min-w-0">
                            <span className="font-medium text-ink">{member.personName}</span>
                            <span className="block truncate text-xs text-[color:var(--text-secondary)]">
                              {member.positionName} · {member.teamName}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 border px-2 py-0.5 text-[11px] font-medium capitalize ${assignmentStatusClass(
                              member.status
                            )}`}
                          >
                            {member.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {songsAndItems.length > 0 ? (
                  <div className="mt-4 border-t border-border pt-3">
                    <button
                      type="button"
                      onClick={() => toggleItems(plan.id)}
                      aria-expanded={expanded}
                      className="inline-flex min-h-11 w-full items-center justify-between border border-border bg-bone px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink hover:bg-white"
                    >
                      <span>Order of service ({songsAndItems.length})</span>
                      <span>{expanded ? "Hide" : "Show"}</span>
                    </button>
                    {expanded ? (
                      <ol className="mt-2.5 space-y-1.5 text-sm">
                        {songsAndItems.map((item) => (
                          <li
                            key={item.id}
                            className={`flex items-baseline justify-between gap-2 ${
                              item.itemType === "header"
                                ? "pt-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[color:var(--text-secondary)]"
                                : "text-ink"
                            }`}
                          >
                            <span className="min-w-0 break-words">
                              {item.itemType !== "header" ? (
                                <span className="mr-1.5 text-xs text-[color:var(--text-secondary)]">
                                  [{itemTypeLabel(item.itemType)}]
                                </span>
                              ) : null}
                              {item.title}
                              {item.keyName ? (
                                <span className="ml-1.5 font-mono text-xs text-[color:var(--text-secondary)]">
                                  ({item.keyName})
                                </span>
                              ) : null}
                            </span>
                            {item.lengthSeconds ? (
                              <span className="shrink-0 font-mono text-xs text-[color:var(--text-secondary)]">
                                {formatDuration(item.lengthSeconds)}
                              </span>
                            ) : null}
                          </li>
                        ))}
                      </ol>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
