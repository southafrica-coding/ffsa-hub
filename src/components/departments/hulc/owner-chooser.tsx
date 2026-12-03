"use client";

/**
 * Pick who follows a person up, from HulcInbox.owners. Core team at the cap (atCap from the
 * server) show Full and can't be picked. Captains are never Full. An under-18 can only go to
 * a captain. Only viewers the server lets assign others see this (canAssignOthers).
 */
import type { HulcOwnerOption } from "@/lib/hulc/contract";
import { CHOOSER, COMMON, ROLE_LABEL } from "./copy";
import { Pill, Sheet } from "./parts";
import { eligibleOwners, isOwnerFull, ownerCapacity } from "./roles";
import styles from "./hulc.module.css";

export interface OwnerChooserProps {
  personName: string;
  options: readonly HulcOwnerOption[];
  isMinor: boolean;
  /** The viewer's own user id, to mark their row "You". */
  viewerUserId?: string | null;
  onPick: (owner: HulcOwnerOption) => void;
  onClose: () => void;
}

export function ownerLoadLabel(option: Pick<HulcOwnerOption, "role" | "activeCount">): string {
  const cap = ownerCapacity(option.role);
  return cap === null ? CHOOSER.active(option.activeCount) : CHOOSER.activeOf(option.activeCount, cap);
}

export function OwnerChooser({ personName, options, isMinor, viewerUserId, onPick, onClose }: OwnerChooserProps) {
  const eligible = eligibleOwners(options, isMinor);
  return (
    <Sheet title={CHOOSER.title(personName)} onClose={onClose}>
      <div className={styles.stackTight}>
        {isMinor ? <p className={styles.banner}>{CHOOSER.under18Note}</p> : null}
        {eligible.length === 0 ? <p className={styles.muted}>{CHOOSER.empty}</p> : null}
        <ul className={styles.list} aria-label={CHOOSER.title(personName)}>
          {eligible.map((option) => {
            const full = isOwnerFull(option);
            const you = !!viewerUserId && option.userId === viewerUserId;
            return (
              <li key={option.userId}>
                <button
                  type="button"
                  className={styles.option}
                  disabled={full}
                  data-owner={option.userId}
                  data-full={full ? "true" : undefined}
                  onClick={() => onPick(option)}
                >
                  <span className={styles.rowMain}>
                    <span className={styles.rowName}>
                      {option.name}
                      {you ? ` (${COMMON.you})` : ""}
                    </span>
                    <span className={styles.rowMeta}>
                      {ROLE_LABEL[option.role]} · {ownerLoadLabel(option)}
                    </span>
                  </span>
                  {full ? <Pill tone="missing">{CHOOSER.full}</Pill> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}
