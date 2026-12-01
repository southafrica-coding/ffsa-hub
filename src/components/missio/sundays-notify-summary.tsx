"use client";

/**
 * Names-free request summary for the next plan on /missio/sundays. Counts per
 * state, and per team when we have a team id or name, with links to the team
 * pages. Renders nothing on a non-200, when enabled is false, or when the
 * plan has no items. No send or reminder controls.
 */
import Link from "next/link";
import { fetchNotifyBoard, type FetchNotifyBoard } from "./sundays-notify-data";
import { useNotifyBoard } from "./sundays-notify-board";
import { teamDisplayName, teamHref, type PcoSundayTeam } from "./sundays-types";
import {
  countByState,
  countByTeam,
  formatNotifyCountLabel,
  itemsForPlan,
  notifyStateLabel,
  shouldRenderNotify,
  type NotifyBoard,
} from "./sundays-notify-types";
import styles from "./sundays-notify-board.module.css";

export function SundaysNotifySummary({
  planId,
  teams = [],
  data,
  fetchBoard = fetchNotifyBoard,
  canOpenRoster = false,
}: {
  planId: string;
  teams?: readonly Pick<PcoSundayTeam, "pcoTeamId" | "name" | "hubTeamId" | "publicKey">[];
  data?: NotifyBoard | null;
  fetchBoard?: FetchNotifyBoard;
  canOpenRoster?: boolean;
}) {
  const board = useNotifyBoard(planId, data, fetchBoard);
  if (board === undefined) return null;

  const items = itemsForPlan(board?.items ?? [], planId);
  if (!shouldRenderNotify(board, items)) return null;

  const totals = countByState(items);
  const byTeam = countByTeam(items);

  return (
    <section className={styles.notifyBoard} data-testid="sundays-notify-summary" aria-labelledby="sundays-notify-summary-title">
      <div className={styles.notifyHead}>
        <h2 id="sundays-notify-summary-title">Requests</h2>
        <p className={styles.notifySub}>WhatsApp request status for this Sunday</p>
      </div>
      {board!.truncated ? <p className={styles.notifyNote}>Showing the latest responses</p> : null}
      <p className={styles.notifyCounts}>{formatCounts(totals)}</p>
      {byTeam.length > 0 ? (
        <div className={styles.notifyTeams}>
          {byTeam.map((row) => {
            const team = row.pcoTeamId ? teams.find((item) => item.pcoTeamId === row.pcoTeamId) : undefined;
            const label = team
              ? teamDisplayName(team)
              : row.pcoTeamName?.trim() || "Unknown team";
            const counts = formatCounts(row.byState);
            const testId = row.pcoTeamId ? `notify-summary-team-${row.pcoTeamId}` : "notify-summary-team-unknown";
            if (row.pcoTeamId && canOpenRoster) {
              return (
                <Link
                  key={row.pcoTeamId}
                  href={teamHref(row.pcoTeamId, planId)}
                  className={styles.notifyTeamLink}
                  data-testid={testId}
                >
                  <span className={styles.notifyTeamName}>{label}</span>
                  <span className={styles.notifyTeamCounts}>{counts}</span>
                </Link>
              );
            }
            return (
              <div key={`name:${row.pcoTeamName ?? ""}`} className={styles.notifyTeamRow} data-testid={testId}>
                <span className={styles.notifyTeamName}>{label}</span>
                <span className={styles.notifyTeamCounts}>{counts}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function formatCounts(rows: Array<{ state: Parameters<typeof notifyStateLabel>[0]; label?: string; count: number }>): string {
  return rows.map((row) => `${row.count} ${formatNotifyCountLabel(row.label ?? notifyStateLabel(row.state))}`).join(" · ");
}
