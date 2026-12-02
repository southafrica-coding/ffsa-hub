"use client";

/**
 * The host's night page, client side: counter → add a guest → finish (gaps, close).
 *
 *   GET  nights/:id              the night, counts and gap lines
 *   POST nights/:id/counts       through the outbox, ABSOLUTE value, latest per counter
 *   POST nights/:id/guests       straight away; on no signal, through the outbox
 *   POST nights/:id/gaps         explain a gap
 *   POST nights/:id/close        close; 409 gap_unresolved re-renders the gaps
 */
import { useCallback, useEffect, useState } from "react";
import type {
  HulcAddGuestBody,
  HulcAddGuestResult,
  HulcCloseResult,
  HulcCountKind,
  HulcCounts,
  HulcExplainGapBody,
  HulcGapKind,
  HulcNightDetail,
} from "@/lib/hulc/contract";
import { createHulcApi, type HulcApi } from "./api";
import { AddGuest, type AddGuestState } from "./add-guest";
import { CloseNight, mergeGapLines, type CloseNightState } from "./close-night";
import { COMMON, HOST } from "./copy";
import type { HulcUiCode } from "./errors";
import { HostCounter } from "./host-counter";
import { createIdbOutboxStore, createOutbox, newIdempotencyKey, sendWithApi, type Outbox, type OutboxItem } from "./outbox";
import { ErrorBanner, Masthead } from "./parts";
import styles from "./hulc.module.css";
import { useOutboxCount } from "./use-outbox";

type Api = Pick<HulcApi, "getNight" | "setCount" | "addGuest" | "explainGap" | "closeNight" | "connect">;

export interface HostNightFlowProps {
  nightId: string;
  /** Injected in tests and the harness. */
  api?: Api;
  outbox?: Outbox;
}

type Screen = "counter" | "guest" | "close";

/** The server's counts with this night's newer, not-yet-sent taps on top. */
export function overlayCounts(counts: HulcCounts, items: readonly OutboxItem[], nightId: string): HulcCounts {
  const out = { ...counts };
  for (const item of items) {
    if (item.kind === "counter" && item.payload.nightId === nightId && item.status === "pending") {
      out[item.payload.kind] = item.payload.value;
    }
  }
  return out;
}

function countFailures(items: readonly OutboxItem[], nightId: string): number {
  return items.filter(
    (item) => item.status === "failed" && (item.kind === "counter" || item.kind === "add_guest") && item.payload.nightId === nightId
  ).length;
}

export function HostNightFlow({ nightId, api: injectedApi, outbox: injectedOutbox }: HostNightFlowProps) {
  const [api] = useState<Api>(() => injectedApi ?? createHulcApi());
  const [outbox] = useState<Outbox>(
    () => injectedOutbox ?? createOutbox({ store: createIdbOutboxStore("hulc-host-outbox"), send: sendWithApi(api) })
  );
  const { pending, online } = useOutboxCount(outbox, { retryEveryMs: 15_000 });

  const [night, setNight] = useState<HulcNightDetail | null>(null);
  const [counts, setCounts] = useState<HulcCounts | null>(null);
  const [loadError, setLoadError] = useState<HulcUiCode | null>(null);
  const [failed, setFailed] = useState(0);
  const [screen, setScreen] = useState<Screen>("counter");

  // Add a guest
  const [guestState, setGuestState] = useState<AddGuestState>("editing");
  const [guestKey, setGuestKey] = useState(newIdempotencyKey);
  const [guestResult, setGuestResult] = useState<HulcAddGuestResult | null>(null);
  const [guestName, setGuestName] = useState("");
  const [guestError, setGuestError] = useState<HulcUiCode | null>(null);
  const [guestFields, setGuestFields] = useState<string[] | undefined>(undefined);

  // Close
  const [closeState, setCloseState] = useState<CloseNightState>("open");
  const [closed, setClosed] = useState<HulcCloseResult | null>(null);
  const [closeError, setCloseError] = useState<HulcUiCode | null>(null);
  const [explaining, setExplaining] = useState<HulcGapKind | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const [result, items] = await Promise.all([api.getNight(nightId), outbox.list()]);
    if (!result.ok) return setLoadError(result.code);
    setNight(result.data);
    setCounts(overlayCounts(result.data.counts, items, nightId));
    setFailed(countFailures(items, nightId));
  }, [api, outbox, nightId]);

  useEffect(() => {
    void load();
  }, [load]);

  // When everything has sent, take the server's numbers again (and spot anything that failed).
  useEffect(() => {
    if (pending !== 0 || !night) return;
    let active = true;
    void outbox.list().then((items) => {
      if (active) setFailed(countFailures(items, nightId));
    });
    return () => {
      active = false;
    };
  }, [pending, night, outbox, nightId]);

  function setCount(kind: HulcCountKind, value: number) {
    setCounts((current) => (current ? { ...current, [kind]: value } : current));
    void outbox.enqueueCounter(nightId, kind, value).then(() => outbox.flush());
  }

  async function saveGuest(body: HulcAddGuestBody) {
    setGuestState("saving");
    setGuestError(null);
    setGuestFields(undefined);
    setGuestName(body.firstName);
    const result = await api.addGuest(nightId, body);
    if (result.ok) {
      setGuestResult(result.data);
      return setGuestState("saved");
    }
    if (result.retryable) {
      await outbox.enqueueGuest(nightId, body);
      return setGuestState("queued");
    }
    setGuestError(result.code);
    setGuestFields(result.fieldKeys);
    setGuestState("editing");
  }

  function resetGuest() {
    setGuestKey(newIdempotencyKey());
    setGuestResult(null);
    setGuestError(null);
    setGuestFields(undefined);
    setGuestState("editing");
  }

  async function openClose() {
    setCloseError(null);
    setScreen("close");
    await outbox.flush();
    await load();
  }

  async function explain(body: HulcExplainGapBody): Promise<boolean> {
    setExplaining(body.kind);
    setCloseError(null);
    const result = await api.explainGap(nightId, body);
    setExplaining(null);
    if (result.ok) {
      setNight(result.data);
      // "Counted by mistake" lowers the counter on the server.
      setCounts(overlayCounts(result.data.counts, await outbox.list(), nightId));
      return true;
    }
    setCloseError(result.code);
    return false;
  }

  async function closeNight() {
    setCloseState("closing");
    setCloseError(null);
    const result = await api.closeNight(nightId);
    if (result.ok) {
      setNight(result.data.night);
      setClosed(result.data.closed);
      return setCloseState("closed");
    }
    setCloseState("open");
    setCloseError(result.code);
    if (result.code === "gap_unresolved" && result.gaps) {
      const fresh = result.gaps;
      setNight((current) => (current ? { ...current, gaps: mergeGapLines(current.gaps, fresh), canClose: false } : current));
    }
  }

  if (!night || !counts) {
    return (
      <main className={styles.screen} aria-busy={!loadError || undefined}>
        <div className={styles.stack}>
          <Masthead eyebrow={HOST.eyebrow("")} title={HOST.title} />
          {loadError ? (
            <ErrorBanner code={loadError} onRetry={() => void load()} />
          ) : (
            <>
              <p className={styles.visuallyHidden} role="status">
                {COMMON.loading}
              </p>
              <div className={styles.skeleton} />
              <div className={styles.skeleton} />
            </>
          )}
        </div>
      </main>
    );
  }

  if (screen === "guest") {
    return (
      <AddGuest
        key={guestKey}
        state={guestState}
        idempotencyKey={guestKey}
        result={guestResult}
        savedName={guestName}
        errorCode={guestError ?? undefined}
        serverFieldKeys={guestFields}
        onSave={(body) => void saveGuest(body)}
        onAddAnother={resetGuest}
        onBack={() => {
          resetGuest();
          setScreen("counter");
          void load();
        }}
      />
    );
  }

  if (screen === "close") {
    return (
      <CloseNight
        night={night}
        state={closeState}
        closed={closed}
        pendingCount={pending}
        explaining={explaining}
        errorCode={closeError ?? undefined}
        onAddNow={() => {
          resetGuest();
          setScreen("guest");
        }}
        onExplain={explain}
        onClose={() => void closeNight()}
        onBack={() => {
          setScreen("counter");
          void load();
        }}
      />
    );
  }

  return (
    <HostCounter
      night={night}
      counts={counts}
      pendingCount={pending}
      failedCount={failed}
      online={online}
      onSet={setCount}
      onAddGuest={() => {
        resetGuest();
        setScreen("guest");
      }}
      onFinish={() => void openClose()}
    />
  );
}
