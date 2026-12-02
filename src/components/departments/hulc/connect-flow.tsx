"use client";

/**
 * The public connect card page's client side: form → send → thank-you, and the one closed
 * state for card_closed.
 *
 * There is NO offline queue for the card: each send needs a fresh Cloudflare Turnstile token,
 * so a stored card could never be replayed. On no signal the form stays filled in (in memory
 * only), the check resets, and the person is asked to try again.
 *
 * After EVERY send (sent, refused, failed) the widget is reset, so the next send carries a
 * fresh token.
 *
 * card_closed, not_found and consent_unavailable (no active consent text yet) all show the
 * one friendly closed state. With no Turnstile site key the card can't be sent at all, so the
 * same closed state shows (same copy) and no Turnstile script is loaded.
 *
 * Nothing typed on the card (name, number, prayer need) is ever stored: it lives in React
 * state only. On load, the old connect queue's database (from before the queue was removed)
 * is deleted, best effort.
 */
import { useEffect, useState } from "react";
import type { HulcConnectBody } from "@/lib/hulc/contract";
import { createHulcApi, type HulcApi } from "./api";
import { ConnectCard } from "./connect-card";
import { ConnectClosed, ConnectSent } from "./connect-sent";
import type { HulcUiCode } from "./errors";
import { deleteLegacyConnectOutbox } from "./outbox";
import type { TurnstileLoader } from "./turnstile-widget";

type Phase = "form" | "sending" | "sent" | "closed";

const CLOSED_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["card_closed", "not_found", "consent_unavailable"]);

/** The card's own words for a failed send. Server text is never used. */
export function connectErrorCode(code: HulcUiCode): HulcUiCode {
  if (code === "offline" || code === "network") return "card_no_signal";
  if (code === "rate_limited") return "card_rate_limited";
  return code;
}

export interface ConnectFlowProps {
  /** Null when the link isn't a card link: the closed state shows. */
  token: string | null;
  /** NEXT_PUBLIC_HULC_TURNSTILE_SITE_KEY, read on the server page. Null or blank: the closed state. */
  siteKey: string | null;
  /** Injected in tests and the harness. */
  api?: Pick<HulcApi, "connect">;
  /** Injected in tests and the harness (a fake window.turnstile, no network). */
  turnstileLoader?: TurnstileLoader;
}

export function ConnectFlow({ token, siteKey, api: injectedApi, turnstileLoader }: ConnectFlowProps) {
  const [api] = useState(() => injectedApi ?? createHulcApi());
  const [phase, setPhase] = useState<Phase>(token ? "form" : "closed");
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [fieldKeys, setFieldKeys] = useState<string[] | undefined>(undefined);
  const [sentAs, setSentAs] = useState<{ firstName: string; under18: boolean } | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const key = siteKey?.trim() ? siteKey.trim() : null;

  useEffect(() => {
    deleteLegacyConnectOutbox();
  }, []);

  async function submit(body: HulcConnectBody) {
    if (phase === "sending") return;
    setPhase("sending");
    setErrorCode(null);
    setFieldKeys(undefined);
    const result = await api.connect(body);
    // One token per send, whatever happened.
    setTurnstileReset((n) => n + 1);
    if (result.ok) {
      setSentAs({ firstName: body.firstName, under18: !body.isAdult });
      return setPhase("sent");
    }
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
  return (
    <ConnectCard
      token={token}
      siteKey={key}
      onSubmit={(body) => void submit(body)}
      sending={phase === "sending"}
      turnstileReset={turnstileReset}
      turnstileLoader={turnstileLoader}
      submitErrorCode={errorCode ?? undefined}
      serverFieldKeys={fieldKeys}
    />
  );
}
