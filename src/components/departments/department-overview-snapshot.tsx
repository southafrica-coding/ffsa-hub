"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { StatusPill, type Tone } from "@/components/ffsa";
import { l10Pages } from "@/components/departments/l10/api";
import { pmPaths } from "@/components/departments/people-manager/client";
import { rangeLabel, statusLabel } from "@/components/departments/people-manager/format";
import type { LeaveStatus } from "@/components/departments/people-manager/types";
import { leaveTypeLabel, pickRecentLeaveRequests, todayInSa } from "@/components/departments/people-manager/leave-list";

interface LiveL10Team {
  id: string;
  name: string;
}

interface LiveLeaveRequest {
  id: string;
  status: LeaveStatus;
  start_date: string;
  end_date: string;
  created_at?: string;
  type?: { label?: string | null } | null;
}

async function readJson(url: string, signal: AbortSignal): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function leaveTone(status: string): Tone {
  if (status === "approved") return "good";
  if (status === "pending") return "warn";
  if (status === "declined") return "bad";
  return "quiet";
}

export function LiveL10Summary({ slug, enabled }: { slug: string; enabled: boolean }) {
  const [teams, setTeams] = useState<LiveL10Team[]>([]);

  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    void readJson("/api/departments/" + encodeURIComponent(slug) + "/l10", ac.signal).then((data) => {
      if (ac.signal.aborted || !Array.isArray(data?.teams)) return;
      setTeams(
        (data.teams as unknown[])
          .map((t) => {
            const row = t as { id?: unknown; name?: unknown; team?: { id?: unknown; name?: unknown } };
            const id = typeof row.id === "string" ? row.id : typeof row.team?.id === "string" ? row.team.id : null;
            const name = typeof row.name === "string" ? row.name : typeof row.team?.name === "string" ? row.team.name : null;
            return id && name ? { id, name } : null;
          })
          .filter((t): t is LiveL10Team => t !== null)
          .slice(0, 4)
      );
    });
    return () => ac.abort();
  }, [slug, enabled]);

  if (!enabled || teams.length === 0) return null;

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {teams.map((team) => (
        <Link
          key={team.id}
          href={l10Pages(slug).team(team.id)}
          className="inline-flex min-h-11 items-center gap-2 border border-border bg-bone px-3 py-2 text-xs font-medium text-ink hover:border-ink"
        >
          <span>{team.name}</span>
          <span aria-hidden="true">→</span>
        </Link>
      ))}
    </div>
  );
}

export function LiveRequestsLeaveCard({
  slug,
  canUse,
  canRequest,
  canManage,
}: {
  slug: string;
  canUse: boolean;
  canRequest: boolean;
  canManage: boolean;
}) {
  const paths = pmPaths(slug);
  const [pendingCount, setPendingCount] = useState<number | null>(null);
  const [myRequests, setMyRequests] = useState<LiveLeaveRequest[]>([]);

  useEffect(() => {
    if (!canUse) return;
    const ac = new AbortController();
    const base = "/api/departments/" + encodeURIComponent(slug) + "/people-manager/requests";
    if (canManage) {
      void readJson(base + "?scope=pending", ac.signal).then((data) => {
        if (!ac.signal.aborted && Array.isArray(data?.requests)) setPendingCount(data.requests.length);
      });
    }
    if (canRequest) {
      void readJson(base + "?scope=mine", ac.signal).then((data) => {
        if (!ac.signal.aborted && Array.isArray(data?.requests)) setMyRequests(pickRecentLeaveRequests(data.requests as LiveLeaveRequest[], todayInSa(), 3));
      });
    }
    return () => ac.abort();
  }, [slug, canUse, canRequest, canManage]);

  return (
    <div className="grid gap-3 px-5 py-4 md:grid-cols-2 md:px-8">
      {canUse ? (
        <div className="flex flex-col justify-between border border-border bg-white p-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-ink">Time off &amp; leave</h3>
              {canManage && pendingCount !== null ? (
                <StatusPill tone={pendingCount > 0 ? "warn" : "good"}>
                  {pendingCount > 0 ? pendingCount + " waiting on you" : "All caught up"}
                </StatusPill>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-[color:var(--text-secondary)]">Ask for time off, see who&apos;s away, and block out dates.</p>
            {myRequests.length > 0 ? (
              <ul className="mt-3 space-y-1.5 border-t border-border pt-2.5 text-xs text-[color:var(--text-secondary)]">
                {myRequests.map((req) => (
                  <li key={req.id} className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={paths.mineFocus(req.id)} className="inline-flex min-h-11 items-center font-medium text-ink underline-offset-4 hover:underline">
                      {leaveTypeLabel(req) + " · " + rangeLabel(req.start_date, req.end_date)}
                    </Link>
                    <StatusPill tone={leaveTone(req.status)}>{statusLabel(req.status)}</StatusPill>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {canRequest ? (
              <Link
                href={paths.request}
                className="inline-flex min-h-11 items-center border border-ink bg-ink px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-white"
              >
                Request time off
              </Link>
            ) : null}
            <Link
              href={canManage ? paths.home : paths.mine}
              className="inline-flex min-h-11 items-center border border-border bg-white px-3.5 py-2 text-xs font-medium text-ink hover:border-ink"
            >
              {canManage ? "Review leave requests" : "My time off"}
            </Link>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col justify-between border border-border bg-white p-4">
        <div>
          <h3 className="text-base font-semibold text-ink">Need something from another team?</h3>
          <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
            Book a room or vehicle, hire gear, or open any base-wide service from one place.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href="/services"
            className="inline-flex min-h-11 items-center border border-ink bg-white px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink hover:bg-bone"
          >
            Browse services
          </Link>
        </div>
      </div>
    </div>
  );
}
