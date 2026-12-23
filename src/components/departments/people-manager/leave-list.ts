import type { LeaveStatus } from "@/components/departments/people-manager/types";

/** A leave request row as GET /people-manager/requests returns it (shapeRequest: the type is `type`). */
export interface LeaveRequestRow {
  id: string;
  status?: string;
  start_date?: string;
  end_date?: string;
  created_at?: string;
  type?: { label?: string | null } | null;
}

/** Leave type name from the API row, with a plain fallback. */
export function leaveTypeLabel(row: Pick<LeaveRequestRow, "type">): string {
  const label = row.type?.label?.trim();
  return label ? label : "Time off";
}

function isOpenStatus(status: string | undefined): boolean {
  return status === "pending";
}

/**
 * The viewer's own leave worth showing in a short list:
 * - drops cancelled requests, and declined requests whose dates have passed;
 * - drops approved requests that already ended;
 * - pending first, then by start date, newest first;
 * - then the first `limit` rows.
 * `today` is an ISO date (Africa/Johannesburg).
 */
export function pickRecentLeaveRequests<T extends LeaveRequestRow>(rows: readonly T[], today: string, limit: number): T[] {
  const kept = rows.filter((r) => {
    const status = r.status ?? "pending";
    if (status === "cancelled") return false;
    const end = r.end_date ?? r.start_date ?? "";
    if (status === "declined" && end && end < today) return false;
    if (status === "approved" && end && end < today) return false;
    return true;
  });
  kept.sort((a, b) => {
    const rank = (isOpenStatus(a.status) ? 0 : 1) - (isOpenStatus(b.status) ? 0 : 1);
    if (rank !== 0) return rank;
    const byStart = (b.start_date ?? "").localeCompare(a.start_date ?? "");
    if (byStart !== 0) return byStart;
    return (b.created_at ?? "").localeCompare(a.created_at ?? "");
  });
  return kept.slice(0, Math.max(0, limit));
}

export function isLeaveStatus(value: string): value is LeaveStatus {
  return value === "pending" || value === "approved" || value === "declined" || value === "cancelled";
}

/** Today's date in South Africa as YYYY-MM-DD. */
export function todayInSa(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
