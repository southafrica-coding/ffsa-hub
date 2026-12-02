"use client";

/**
 * The public connect card page's client side: form → send → thank-you, with the outbox for
 * no signal and the one closed state for card_closed.
 *
 * Sends straight away first. A retryable failure (offline, network, 429, 5xx) puts the card
 * in the outbox under its idempotency key and shows "waiting to send"; the outbox sends it
 * when signal returns (a repeat is answered 201 by the server, so it is never saved twice).
 *
 * card_closed, not_found and consent_unavailable (no active consent text yet) all show the
 * one friendly closed state.
 */
import { useEffect, useState } from "react";
import type { HulcConnectBody } from "@/lib/hulc/contract";
import { createHulcApi, type HulcApi } from "./api";
import { ConnectCard } from "./connect-card";
import { ConnectClosed, ConnectSent } from "./connect-sent";
import type { HulcUiCode } from "./errors";
import { createIdbOutboxStore, createOutbox, newIdempotencyKey, sendWithApi, type Outbox } from "./outbox";
import { useOutboxCount } from "./use-outbox";

type Phase = "form" | "sending" | "sent" | "queued" | "closed";

const CLOSED_CODES: ReadonlySet<HulcUiCode | undefined> = new Set<HulcUiCode | undefined>([
  "card_closed",
  "not_found",
  "consent_unavailable",
]);

export interface ConnectFlowProps {
  /** Null when the link isn't a card link: the closed state shows. */
  token: string | null;
  /** Injected in tests and the harness. */
  api?: Pick<HulcApi, "connect" | "addGuest" | "setCount">;
  outbox?: Outbox;
}

function defaultOutbox(api: Pick<HulcApi, "connect" | "addGuest" | "setCount">): Outbox {
  return createOutbox({ store: createIdbOutboxStore("hulc-connect-outbox"), send: sendWithApi(api) });
}

export function ConnectFlow({ token, api: injectedApi, outbox: injectedOutbox }: ConnectFlowProps) {
  const [api] = useState(() => injectedApi ?? createHulcApi());
  const [outbox] = useState(() => injectedOutbox ?? defaultOutbox(api));
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [phase, setPhase] = useState<Phase>(token ? "form" : "closed");
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [fieldKeys, setFieldKeys] = useState<string[] | undefined>(undefined);
  const [sentAs, setSentAs] = useState<{ firstName: string; under18: boolean } | null>(null);
  const { pending } = useOutboxCount(outbox);

  // A queued card has left the outbox: either it was sent, or it failed for good.
  useEffect(() => {
    if (phase !== "queued" || pending > 0) return;
    let active = true;
    void outbox.list().then((items) => {
      if (!active) return;
      const mine = items.find((item) => item.id === idempotencyKey);
      if (!mine) return setPhase("sent");
      if (mine.status !== "failed") return;
      void outbox.discard(mine.id);
      if (CLOSED_CODES.has(mine.lastErrorCode)) return setPhase("closed");
      setErrorCode(mine.lastErrorCode ?? "unknown");
      setIdempotencyKey(newIdempotencyKey());
      setPhase("form");
    });
    return () => {
      active = false;
    };
  }, [phase, pending, outbox, idempotencyKey]);

  async function submit(body: HulcConnectBody) {
    if (phase === "sending") return;
    setPhase("sending");
    setErrorCode(null);
    setFieldKeys(undefined);
    setSentAs({ firstName: body.firstName, under18: !body.isAdult });
    const result = await api.connect(body);
    if (result.ok) return setPhase("sent");
    if (CLOSED_CODES.has(result.code)) return setPhase("closed");
    if (result.retryable) {
      await outbox.enqueueConnect(body);
      return setPhase("queued");
    }
    setErrorCode(result.code);
    setFieldKeys(result.fieldKeys);
    setPhase("form");
  }

  if (!token || phase === "closed") return <ConnectClosed />;
  if (phase === "sent" || phase === "queued") {
    return <ConnectSent variant={phase} firstName={sentAs?.firstName} under18={sentAs?.under18} />;
  }
  return (
    <ConnectCard
      token={token}
      idempotencyKey={idempotencyKey}
      onSubmit={submit}
      sending={phase === "sending"}
      submitErrorCode={errorCode ?? undefined}
      serverFieldKeys={fieldKeys}
    />
  );
}
