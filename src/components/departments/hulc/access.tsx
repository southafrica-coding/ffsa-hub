"use client";

/**
 * Role loss on the signed-in follow-up screens. Every HULC API call goes through
 * withAccessLost: the first 401, or 403 forbidden / not_authenticated, clears HULC's data on
 * this phone (clearHulcData "role_lost") and the screen is replaced by plain copy. Other 403
 * codes (cannot_grant_self) are ordinary refusals and don't count.
 *
 * Note: a captain-only action answered "forbidden" for core team counts as lost access too.
 */
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { HULC_FOLLOW_UP_HREF } from "@/lib/hulc/contract";
import { HulcAgreementContext, withAgreementRequired } from "./agreement";
import { withAccessLost } from "./api";
import { clearHulcData } from "./clear-data";
import { hulcErrorMessage } from "./errors";
import { Masthead } from "./parts";
import { HOME } from "./copy";
import styles from "./hulc.module.css";
import type { ClearFn } from "./session-binding";

export interface HulcAccessOptions {
  /** Injected in tests. Defaults to clearHulcData. */
  clear?: ClearFn;
}

/**
 * The flow's API (the injected fake, or a real one from `make`), wrapped so access loss is
 * noticed, plus whether it has happened.
 */
export function useHulcAccess<A extends object>(
  injected: A | undefined,
  make: () => A,
  { clear }: HulcAccessOptions = {}
): { api: A; accessLost: boolean } {
  const [accessLost, setAccessLost] = useState(false);
  const clearRef = useRef<ClearFn>(clear ?? ((args) => clearHulcData(args)));
  const lose = useCallback(() => {
    setAccessLost(true);
    void clearRef.current({ reason: "role_lost" }).catch(() => undefined);
  }, []);
  // 403 agreement_required from any call: the AgreementGate above shows the agreement screen.
  const agreement = useContext(HulcAgreementContext);
  const agreementRef = useRef(agreement);
  useEffect(() => {
    agreementRef.current = agreement;
  }, [agreement]);
  const [api] = useState<A>(() =>
    withAgreementRequired(withAccessLost(injected ?? make(), lose), () => agreementRef.current?.required())
  );
  return { api, accessLost };
}

/** What shows instead of a screen once access is lost. No data, no actions. */
export function AccessLost() {
  return (
    <main className={styles.screen} data-testid="access-lost">
      <div className={styles.stack}>
        <Masthead eyebrow={HOME.eyebrow} title={HOME.title} />
        <p className={styles.banner} role="alert">
          {hulcErrorMessage("access_lost")}
        </p>
        <a className={styles.secondary} href={HULC_FOLLOW_UP_HREF}>
          {HOME.reload}
        </a>
      </div>
    </main>
  );
}
