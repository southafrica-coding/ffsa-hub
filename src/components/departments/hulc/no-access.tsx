/**
 * A follow-up page for a signed-in viewer who has no HULC access (any more). Clears what HULC
 * left on this phone (HulcSessionGuard with canUseHulcFollowUp false) and says so plainly.
 * No HULC data is read or shown.
 */
import { HOME } from "./copy";
import { hulcErrorMessage } from "./errors";
import { Masthead } from "./parts";
import { HulcSessionGuard } from "./session-guard";
import styles from "./hulc.module.css";

export function HulcNoAccess({ userId }: { userId: string }) {
  return (
    <main className={styles.screen} data-testid="no-access">
      <div className={styles.stack}>
        <Masthead eyebrow={HOME.eyebrow} title={HOME.title} />
        <p className={styles.banner} role="status">
          {hulcErrorMessage("access_lost")}
        </p>
      </div>
      <HulcSessionGuard userId={userId} canUseHulcFollowUp={false} />
    </main>
  );
}
