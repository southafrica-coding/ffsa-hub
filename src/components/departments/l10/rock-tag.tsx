import type { L10Rock } from "./types";
import styles from "./l10.module.css";

export function rockTag(rock: Pick<L10Rock, "status">) {
  if (rock.status === "off_track") return <span className={styles.tagOff}>Off track</span>;
  if (rock.status === "done") return <span className={styles.tagSolved}>Done</span>;
  return <span className={styles.tagOn}>On track</span>;
}
