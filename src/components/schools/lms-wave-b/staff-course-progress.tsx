"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Search, Users } from "lucide-react";
import { Kpi, KpiStrip, StatusPill } from "@/components/ffsa";
import {
  CourseWaveBHeader,
  WaveBErrorNotice,
  WaveBLoadingSkeleton,
  WaveBUnavailableBanner,
} from "./wave-b-shell";
import {
  classifyStudentTrackStatus,
  getStaffCourseProgressApi,
  listCourseModulesApi,
  type CourseModule,
  type StaffCourseProgressSummary,
  type TrackStatus,
} from "@/lib/schools/lms-wave-b-client";

const TRACK_LABELS: Record<TrackStatus, { label: string; tone: "good" | "warn" | "bad" | "quiet" }> = {
  completed: { label: "Completed", tone: "good" },
  on_track: { label: "On track", tone: "good" },
  behind: { label: "Behind", tone: "warn" },
  not_started: { label: "Not started", tone: "quiet" },
};

function formatLastActivity(iso: string | null): string {
  if (!iso) return "No activity yet";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "No activity yet";
  return d.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
}

export function StaffCourseProgress({
  slug,
  courseId,
  courseTitle = "Student progress",
  initialProgress,
  initialModules,
}: {
  slug: string;
  courseId: string;
  courseTitle?: string;
  initialProgress?: StaffCourseProgressSummary;
  initialModules?: CourseModule[];
}) {
  const [progress, setProgress] = useState<StaffCourseProgressSummary | null>(
    initialProgress ?? null
  );
  const [modules, setModules] = useState<CourseModule[]>(initialModules ?? []);
  const [loading, setLoading] = useState(initialProgress === undefined);
  const [unavailable, setUnavailable] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [trackFilter, setTrackFilter] = useState<"all" | TrackStatus>("all");

  const loadProgress = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setUnavailable(false);
    const [pRes, mRes] = await Promise.all([
      getStaffCourseProgressApi(courseId),
      listCourseModulesApi(courseId),
    ]);
    if (!pRes.ok) {
      if (pRes.error.isUnavailable) setUnavailable(true);
      else setErrorMsg(pRes.error.message);
      setLoading(false);
      return;
    }
    setProgress(pRes.data);
    if (mRes.ok) setModules(mRes.data.modules);
    setLoading(false);
  }, [courseId]);

  useEffect(() => {
    if (initialProgress === undefined) void loadProgress();
  }, [initialProgress, loadProgress]);

  const enriched = useMemo(() => {
    return (progress?.students ?? []).map((row) => ({
      ...row,
      track: classifyStudentTrackStatus(row),
    }));
  }, [progress]);

  const behindCount = useMemo(
    () => enriched.filter((r) => r.track === "behind" || r.track === "not_started").length,
    [enriched]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((row) => {
      if (trackFilter !== "all" && row.track !== trackFilter) return false;
      if (!q) return true;
      return (
        row.displayName.toLowerCase().includes(q) ||
        (row.email ?? "").toLowerCase().includes(q)
      );
    });
  }, [enriched, search, trackFilter]);

  return (
    <div className="ffsa-screen overflow-x-hidden">
      <CourseWaveBHeader
        slug={slug}
        courseId={courseId}
        active="progress"
        context="Training · Student progress"
        title={courseTitle}
      />

      {unavailable ? (
        <WaveBUnavailableBanner featureName="Student progress tracker" onRetry={loadProgress} />
      ) : loading ? (
        <WaveBLoadingSkeleton label="Loading student progress..." />
      ) : (
        <div className="pb-12">
          <KpiStrip>
            <Kpi label="Enrolled" value={String(progress?.summary.enrolledStudents ?? 0)} />
            <Kpi label="Completed" value={String(progress?.summary.completedStudents ?? 0)} />
            <Kpi
              label="Avg completion"
              value={`${Math.round(progress?.summary.averageCompletionPct ?? 0)}%`}
            />
            <Kpi label="Needs check-in" value={String(behindCount)} />
          </KpiStrip>

          {errorMsg ? <WaveBErrorNotice message={errorMsg} onRetry={loadProgress} /> : null}

          {/* Search & Status Filters */}
          <section className="mx-5 mt-6 flex flex-col gap-3 md:mx-8 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--text-secondary)]"
                aria-hidden
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search student by name or email..."
                aria-label="Search students"
                className="min-h-11 w-full border border-rule bg-bone pl-9 pr-3 py-2 text-sm text-ink focus:border-ink focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(["all", "on_track", "behind", "completed", "not_started"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTrackFilter(key)}
                  className={
                    trackFilter === key
                      ? "inline-flex min-h-11 items-center border border-ink bg-ink px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                      : "inline-flex min-h-11 items-center border border-rule bg-bone px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink hover:border-ink"
                  }
                >
                  {key === "all" ? "All" : TRACK_LABELS[key].label}
                </button>
              ))}
            </div>
          </section>

          {/* Student List: Cards on mobile (390px), Table on desktop (1280px) */}
          <section className="mx-5 mt-5 md:mx-8" aria-label="Student progress list">
            {filtered.length === 0 ? (
              <div className="border border-dashed border-rule bg-bone p-8 text-center">
                <Users className="mx-auto h-6 w-6 text-[color:var(--text-secondary)]" aria-hidden />
                <h2 className="mt-3 text-base font-bold text-ink">No matching students</h2>
                <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                  Try clearing your search or switching the status filter above.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="space-y-3 md:hidden">
                  {filtered.map((row) => {
                    const meta = TRACK_LABELS[row.track];
                    const pct = Math.min(100, Math.max(0, Math.round(row.completionPct)));
                    return (
                      <article key={row.enrollmentId} className="border border-ink bg-white p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-base font-bold text-ink break-words">
                              {row.displayName}
                            </h3>
                            {row.email ? (
                              <p className="text-xs text-[color:var(--text-secondary)] break-all">
                                {row.email}
                              </p>
                            ) : null}
                          </div>
                          <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-xs font-semibold text-ink">
                            <span>
                              {row.completedLessons} / {row.totalLessons} lessons
                            </span>
                            <span className="font-mono">{pct}%</span>
                          </div>
                          <div className="mt-1.5 h-2 w-full bg-bone-2">
                            <div className="h-full bg-ink" style={{ width: `${pct}%` }} />
                          </div>
                        </div>

                        <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                          Last activity: {formatLastActivity(row.lastActivityAt)}
                        </p>
                      </article>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden overflow-x-auto border border-ink bg-white md:block">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink bg-bone font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                        <th className="px-4 py-3">Student</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Completion</th>
                        <th className="px-4 py-3">Lessons</th>
                        <th className="px-4 py-3">Last activity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rule">
                      {filtered.map((row) => {
                        const meta = TRACK_LABELS[row.track];
                        const pct = Math.min(100, Math.max(0, Math.round(row.completionPct)));
                        return (
                          <tr key={row.enrollmentId} className="hover:bg-bone/60">
                            <td className="px-4 py-3">
                              <div className="font-semibold text-ink">{row.displayName}</div>
                              {row.email ? (
                                <div className="text-xs text-[color:var(--text-secondary)]">
                                  {row.email}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-4 py-3">
                              <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-3">
                                <div className="h-2 w-28 bg-bone-2">
                                  <div className="h-full bg-ink" style={{ width: `${pct}%` }} />
                                </div>
                                <span className="font-mono text-xs font-bold text-ink">{pct}%</span>
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-ink">
                              {row.completedLessons} / {row.totalLessons}
                            </td>
                            <td className="px-4 py-3 text-xs text-[color:var(--text-secondary)]">
                              {formatLastActivity(row.lastActivityAt)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* Module Breakdown */}
          {modules.length > 0 ? (
            <section className="mx-5 mt-8 md:mx-8" aria-label="Course module breakdown">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[color:var(--text-secondary)]" aria-hidden />
                <h2 className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                  Course modules ({modules.length})
                </h2>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {modules.map((mod, i) => (
                  <div key={mod.id} className="border border-rule bg-bone p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        Module {i + 1}
                      </span>
                      <StatusPill tone={mod.published ? "good" : "quiet"}>
                        {mod.published ? "Published" : "Draft"}
                      </StatusPill>
                    </div>
                    <h3 className="text-sm font-bold text-ink">{mod.title}</h3>
                    <p className="text-xs text-[color:var(--text-secondary)]">
                      {mod.lessons.filter((l) => l.published).length} published ·{" "}
                      {mod.lessons.length} total lessons
                    </p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
