"use client";

/**
 * Wraps the signed-in follow-up flows (home, night, person, team). The public connect card
 * never uses it.
 *
 * The gate is ON by default whenever follow-up is on. On mount it ALWAYS GETs the agreement
 * (HulcAgreementStatus); the server's answer decides:
 *   - required && !accepted  -> the agreement screen; "I agree" POSTs, then children
 *   - otherwise              -> children (the server says the gate is off, or it's accepted)
 *   - POST 400 invalid_input -> refresh the version from the body (or re-GET) and show
 *                               the agreement again. Not 409 agreement_outdated.
 *   - GET version "" and required false -> no gate
 *   - GET failure            -> children: never blocked forever. The server still refuses
 *                               data with 403 agreement_required, which lands below.
 *
 * `required` (from the server page: a HULC user who skips the staff profile gate) is only a
 * hint for what to show while that GET is in flight. True: NOTHING from HULC renders until it
 * is settled, so no data fetch runs first. False: the children render at once, and the screen
 * still replaces them if the GET says required && !accepted.
 * Whatever `required` says, a 403 agreement_required from ANY HULC data call (through
 * useHulcAccess) unmounts the children and shows the screen.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HulcAgreementContext, createAgreementClient, type AgreementClient } from "./agreement";
import { AgreementScreen } from "./agreement-screen";
import { COMMON } from "./copy";
import type { HulcUiCode } from "./errors";
import styles from "./hulc.module.css";

type GateState =
  | { kind: "checking" }
  | { kind: "open" }
  | { kind: "needed"; version: string | null; saving: boolean; errorCode: HulcUiCode | null };

export interface AgreementGateProps {
  /** Hint only (see above): hold the children back until the GET answers. */
  required: boolean;
  children: ReactNode;
  /** Injected in tests. */
  client?: AgreementClient;
}

export function AgreementGate({ required, children, client: injected }: AgreementGateProps) {
  const [client] = useState<AgreementClient>(() => injected ?? createAgreementClient());
  const [state, setState] = useState<GateState>(required ? { kind: "checking" } : { kind: "open" });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /**
   * GET the agreement. On mount the screen shows only when required && !accepted; a failure
   * opens the gate. After a data call said agreement_required (`demanded`), the screen shows
   * whatever version the server names (nothing known: the "ask your captain" state).
   */
  const check = useCallback(
    async (demanded: boolean) => {
      const status = await client.get();
      if (!alive.current) return;
      if (status.kind === "ok") {
        const version = status.version || null;
        const needs = status.required && !status.accepted && version !== null;
        if (!demanded && !needs) {
          // Leave a screen that a data call put up meanwhile (a 403 wins over a stale GET).
          return setState((current) => (current.kind === "checking" ? { kind: "open" } : current));
        }
        return setState({ kind: "needed", version, saving: false, errorCode: null });
      }
      if (!demanded) return setState((current) => (current.kind === "checking" ? { kind: "open" } : current));
      setState({ kind: "needed", version: null, saving: false, errorCode: null });
    },
    [client]
  );

  useEffect(() => {
    void check(false);
  }, [check]);

  const demand = useCallback(() => {
    setState((current) => (current.kind === "open" ? { kind: "checking" } : current));
    void check(true);
  }, [check]);

  const context = useMemo(() => ({ required: demand }), [demand]);

  async function agree(version: string) {
    setState({ kind: "needed", version, saving: true, errorCode: null });
    const result = await client.accept(version);
    if (!alive.current) return;
    if (result.kind === "ok") return setState({ kind: "open" });
    if (result.kind === "stale") {
      if (result.version) return setState({ kind: "needed", version: result.version, saving: false, errorCode: null });
      return void check(true);
    }
    setState({ kind: "needed", version, saving: false, errorCode: result.code });
  }

  if (state.kind === "checking") {
    return (
      <main className={styles.screen} aria-busy="true" data-testid="agreement-checking">
        <p className={styles.visuallyHidden} role="status">
          {COMMON.loading}
        </p>
      </main>
    );
  }
  if (state.kind === "needed") {
    return (
      <AgreementScreen
        version={state.version}
        saving={state.saving}
        errorCode={state.errorCode ?? undefined}
        onAgree={(version) => void agree(version)}
      />
    );
  }
  return <HulcAgreementContext.Provider value={context}>{children}</HulcAgreementContext.Provider>;
}
