"use client";

/**
 * Per-person WhatsApp request board on a team roster. Names are joined from
 * the roster by pcoPersonId. Renders nothing on a non-200, when enabled is
 * false, or when the selected plan has no items for this team. No send or
 * reminder controls.
 */
import { useEffect, useState } from "react";
import { fetchNotifyBoard, type FetchNotifyBoard } from "./sundays-notify-data";
import {
  groupNotifyItems,
  itemsForTeam,
  joinNotifyName,
  notifyGroupTestId,
  notifyItemLabel,
  requestDeliveryLabel,
  shouldRenderNotify,
  writebackNote,
  type NotifyBoard,
  type NotifyBoardItem,
  type NotifyBoardState,
  type NotifyNameSource,
} from "./sundays-notify-types";
import styles from "./sundays-notify-board.module.css";

const PILL: Record<NotifyBoardState, string> = {
  pending: styles.notifyPillPending,
  messaged: styles.notifyPillMessaged,
  awaiting_reason: styles.notifyPillAwaiting,
  accepted: styles.notifyPillAccepted,
  declined: styles.notifyPillDeclined,
  failed: styles.notifyPillFailed,
};

export function SundaysNotifyBoard({
  planId,
  pcoTeamId,
  members,
  data,
  fetchBoard = fetchNotifyBoard,
}: {
  planId: string;
  pcoTeamId: string;
  members: readonly NotifyNameSource[];
  data?: NotifyBoard | null;
  fetchBoard?: FetchNotifyBoard;
}) {
  const board = useNotifyBoard(planId, data, fetchBoard);
  if (board === undefined) return null;

  const items = itemsForTeam(board?.items ?? [], pcoTeamId, planId);
  if (!shouldRenderNotify(board, items)) return null;

  const groups = groupNotifyItems(items);

  return (
    <section className={styles.notifyBoard} data-testid="sundays-notify-board" aria-labelledby="sundays-notify-title">
      <div className={styles.notifyHead}>
        <h2 id="sundays-notify-title">Requests</h2>
        <p className={styles.notifySub}>WhatsApp request status for this Sunday</p>
      </div>
      {board!.truncated ? <p className={styles.notifyNote}>Showing the latest responses</p> : null}
      {groups.map((group) => (
        <div className={styles.notifyGroup} key={`${group.state}:${group.label}`} data-testid={notifyGroupTestId(group)}>
          <h3 className={styles.notifyGroupTitle}>
            {group.label}
            {group.items.length > 1 ? ` · ${group.items.length}` : ""}
          </h3>
          <div className={styles.notifyList}>
            {group.items.map((item) => (
              <NotifyRow key={item.assignmentId} item={item} members={members} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function NotifyRow({ item, members }: { item: NotifyBoardItem; members: readonly NotifyNameSource[] }) {
  const name = joinNotifyName(item, members);
  const delivery = requestDeliveryLabel(item.request?.status);
  const reason = item.declineReason?.trim();
  const note = writebackNote(item);
  return (
    <article className={styles.notifyRow} data-testid={`notify-item-${item.assignmentId}`} data-state={item.state}>
      <div className={styles.notifyRowTop}>
        <div className={styles.notifyName}>{name}</div>
        <span className={`${styles.notifyPill} ${PILL[item.state]}`}>{notifyItemLabel(item)}</span>
      </div>
      {item.positionName ? <p className={styles.notifyMeta}>{item.positionName}</p> : null}
      {delivery ? <p className={styles.notifyDelivery}>{delivery}</p> : null}
      {reason ? <p className={styles.notifyReason}>Reason: {reason}</p> : null}
      {note ? <p className={styles.notifyWriteback}>{note}</p> : null}
    </article>
  );
}

/** undefined = still loading (render nothing); null = failed or empty payload. */
export function useNotifyBoard(
  planId: string | null | undefined,
  data: NotifyBoard | null | undefined,
  fetchBoard: FetchNotifyBoard
): NotifyBoard | null | undefined {
  const preloaded = data !== undefined;
  const [board, setBoard] = useState<NotifyBoard | null | undefined>(preloaded ? data : undefined);

  useEffect(() => {
    if (preloaded) {
      setBoard(data);
      return;
    }
    let cancelled = false;
    fetchBoard(planId).then((result) => {
      if (!cancelled) setBoard(result);
    });
    return () => {
      cancelled = true;
    };
  }, [planId, preloaded, data, fetchBoard]);

  return board;
}
