"use client";

/**
 * The public connect card page's client side: header → form → send → thank-you, the queued
 * state (no signal), and the one closed state for card_closed.
 *
 * Header: GET /api/hulc/connect?token= names the campus and the night. 404 card_closed shows
 * the closed state; 429 the card's own "try again in a minute" copy; no signal shows the form
 * with a plain "HULC" header so a card can still be filled in and queued.
 *
 * Every NEW submit gets a fresh idempotencyKey (and the widget's current, fresh token). The
 * answer takes at least 400 ms by design; the sending state shows meanwhile.
 *   - 201                       -> thank-you
 *   - no signal (offline/network)-> the card is queued (card-outbox.ts: no token stored, 24 h
 *                                  at most) and replayed with the SAME key; the queued screen
 *                                  shows until it sends (thank-you) or is refused (fill in again)
 *   - anything else             -> the widget is reset (the next submit needs a fresh token
 *                                  and gets a fresh key), the error shows by code
 *
 * card_closed, not_found and consent_unavailable all show the one closed state. With no
 * Turnstile site key the card can't be sent at all, so the same closed state shows and no
 * Turnstile script is loaded. The token lives in props and the URL only: never logged or stored.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { HulcConnectBody, HulcConnectCardInfo } from "@/lib/hulc/contract";
import { createHulcApi, type HulcApi } from "./api";
import { createCardOutbox, type CardOutbox, type CardPassResult } from "./card-outbox";
import { ConnectCard } from "./connect-card";
import { ConnectClosed, ConnectQueued, ConnectSent } from "./connect-sent";
import { COMMON, CONNECT } from "./copy";
import type { HulcUiCode } from "./errors";
import { deleteLegacyConnectOutbox, newIdempotencyKey } from "./outbox";
import { ErrorBanner, Masthead } from "./parts";
import type { TurnstileLoader } from "./turnstile-widget";
import styles from "./hulc.module.css";

type Phase = "loading" | "limited" | "form" | "sending" | "sent" | "queued" | "queued_failed" | "closed";

const CLOSED_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["card_closed", "not_found", "consent_unavailable"]);
const NO_SIGNAL: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["offline", "network"]);
/** How often the queued screen tries again while it is open. */
export const CARD_RETRY_EVERY_MS = 15_000;

/** The card's own words for a failed send. Server text is never used. */
export function connectErrorCode(code: HulcUiCode): HulcUiCode {
  if (code === "offline" || code === "network") return "card_no_signal";
  if (code === "rate_limited") return "card_rate_limited";
  return code;
}

function browserOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

export interface ConnectFlowProps {
  /** Null when the link isn't a card link: the closed state shows. */
  token: string | null;
  /** NEXT_PUBLIC_HULC_TURNSTILE_SITE_KEY, read on the server page. Null or blank: the closed state. */
  siteKey: string | null;
  /** Injected in tests and the harness. */
  api?: Pick<HulcApi, "connect" | "connectInfo">;
  /** Injected in tests and the harness (a fake window.turnstile, no network). */
  turnstileLoader?: TurnstileLoader;
  /** Injected in tests. */
  cardOutbox?: CardOutbox;
  newKey?: () => string;
  retryEveryMs?: number | null;
}

export function ConnectFlow({
  token,
  siteKey,
  api: injectedApi,
  turnstileLoader,
  cardOutbox,
  newKey = newIdempotencyKey,
  retryEveryMs = CARD_RETRY_EVERY_MS,
}: ConnectFlowProps) {
  const [api] = useState(() => injectedApi ?? createHulcApi());
  const [outbox] = useState<CardOutbox>(
    () =>
      cardOutbox ??
      createCardOutbox({
        send: async (body) => {
          const result = await api.connect(body);
          return result.ok ? { ok: true } : { ok: false, code: result.code, retryable: result.retryable };
        },
      })
  );
  const key = siteKey?.trim() ? siteKey.trim() : null;
  const [phase, setPhase] = useState<Phase>(token && key ? "loading" : "closed");
  const [header, setHeader] = useState<HulcConnectCardInfo | null>(null);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [fieldKeys, setFieldKeys] = useState<string[] | undefined>(undefined);
  const [sentAs, setSentAs] = useState<{ firstName: string; under18: boolean } | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [formKey, setFormKey] = useState(0);
  /** The idempotencyKey of the card on the queued screen. */
  const queuedId = useRef<string | null>(null);
  /** A send is in flight: a second tap does nothing. */
  const busy = useRef(false);

  const onPass = useCallback((result: CardPassResult) => {
    const id = queuedId.current;
    if (!id) return;
    if (result.sent.includes(id)) {
      queuedId.current = null;
      setPhase("sent");
    } else if (result.dropped.some((d) => d.id === id)) {
      queuedId.current = null;
      setPhase("queued_failed");
    }
  }, []);

  const replay = useCallback(async () => {
    if (!token || !browserOnline()) return;
    try {
      onPass(await outbox.runPass(token));
    } catch {
      // A failed pass leaves everything queued; the next one tries again.
    }
  }, [outbox, token, onPass]);

  const loadHeader = useCallback(async () => {
    if (!token) return;
    setPhase("loading");
    const result = await api.connectInfo(token);
    if (result.ok) {
      setHeader(result.data);
      return setPhase((p) => (p === "loading" ? "form" : p));
    }
    if (CLOSED_CODES.has(result.code)) return setPhase("closed");
    if (result.code === "rate_limited") return setPhase("limited");
    // No signal (or the server's own trouble): the card still works, with a plain header.
    setHeader(null);
    setPhase((p) => (p === "loading" ? "form" : p));
  }, [api, token]);

  useEffect(() => {
    if (!token || !key) return;
    // The first queue kept the token in its items: delete it. Then drop anything over 24 h.
    deleteLegacyConnectOutbox();
    void outbox
      .purgeExpired()
      .catch(() => 0)
      .then(() => replay());
    void loadHeader();
    const online = () => void replay();
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [token, key, outbox, replay, loadHeader]);

  // While the queued screen is open, keep trying (a flaky network doesn't fire "online").
  useEffect(() => {
    if (phase !== "queued" || !retryEveryMs) return;
    const timer = window.setInterval(() => void replay(), retryEveryMs);
    return () => window.clearInterval(timer);
  }, [phase, retryEveryMs, replay]);

  function freshForm() {
    setErrorCode(null);
    setFieldKeys(undefined);
    setTurnstileReset((n) => n + 1);
  }

  async function submit(body: HulcConnectBody) {
    if (!token || busy.current) return;
    busy.current = true;
    // A NEW submit: a fresh key (the widget token is the card's current, fresh one).
    const card = { ...body, idempotencyKey: newKey() };
    setPhase("sending");
    setErrorCode(null);
    setFieldKeys(undefined);
    const result = await api.connect(card);
    busy.current = false;
    if (result.ok) {
      setSentAs({ firstName: body.firstName, under18: !body.isAdult });
      return setPhase("sent");
    }
    if (NO_SIGNAL.has(result.code)) {
      const queued = await outbox.enqueue(token, card).catch(() => false);
      if (queued) {
        queuedId.current = card.idempotencyKey;
        setSentAs({ firstName: body.firstName, under18: !body.isAdult });
        return setPhase("queued");
      }
    }
    // Not queued: the next submit needs a fresh widget token (and gets a fresh key).
    setTurnstileReset((n) => n + 1);
    if (CLOSED_CODES.has(result.code)) return setPhase("closed");
    // Only the check was refused: its own line beside the widget says it all.
    const onlyCheck = result.code === "invalid_input" && result.fieldKeys?.length === 1 && result.fieldKeys[0] === "turnstileToken";
    setErrorCode(onlyCheck ? null : connectErrorCode(result.code));
    setFieldKeys(result.fieldKeys);
    setPhase("form");
  }

  // No site key: the card can't be sent, so it shows as closed (and loads no Turnstile script).
  if (!token || !key || phase === "closed") return <ConnectClosed />;
  if (phase === "sent") return <ConnectSent firstName={sentAs?.firstName} under18={sentAs?.under18} />;
  if (phase === "queued") return <ConnectQueued firstName={sentAs?.firstName} />;
  if (phase === "queued_failed") {
    return (
      <ConnectQueued
        failed
        onAgain={() => {
          freshForm();
          setFormKey((k) => k + 1);
          setPhase("form");
        }}
      />
    );
  }
  if (phase === "loading" || phase === "limited") {
    return (
      <main className={styles.screen} aria-busy={phase === "loading" || undefined} data-testid="card-header-loading">
        <div className={styles.stack}>
          <Masthead eyebrow={CONNECT.eyebrow()} title={CONNECT.title()} />
          {phase === "limited" ? (
            <ErrorBanner code="card_rate_limited" onRetry={() => void loadHeader()} />
          ) : (
            <>
              <p className={styles.visuallyHidden} role="status">
                {COMMON.loading}
              </p>
              <div className={styles.skeleton} />
            </>
          )}
        </div>
      </main>
    );
  }
  return (
    <ConnectCard
      key={formKey}
      token={token}
      siteKey={key}
      header={header}
      onSubmit={(body) => void submit(body)}
      sending={phase === "sending"}
      turnstileReset={turnstileReset}
      turnstileLoader={turnstileLoader}
      submitErrorCode={errorCode ?? undefined}
      serverFieldKeys={fieldKeys}
    />
  );
}
