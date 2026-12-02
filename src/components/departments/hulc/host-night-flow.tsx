"use client";

/**
 * The host's night page, client side: counter → add a guest → finish (gaps, close).
 *
 *   GET  nights/:id              the night, counts and gap lines
 *   GET  nights/:id/guests       tonight's added people, first names only
 *   POST nights/:id/counts       a live tap: {kind, delta}. With no signal, the shown number
 *                                goes in the outbox and is replayed as {kind, value} (tapCounter)
 *   POST nights/:id/guests       straight away; on no signal, through the outbox
 *   POST nights/:id/gaps         explain a gap
 *   POST nights/:id/close        close; 409 gap_unresolved re-renders the gaps
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  HulcAddGuestBody,
  HulcAddGuestResult,
  HulcCloseResult,
  HulcCountKind,
  HulcCounts,
  HulcExplainGapBody,
  HulcGapKind,
  HulcNightDetail,
  HulcNightGuest,
} from "@/lib/hulc/contract";
import { createHulcApi, type HulcApi } from "./api";
import { AddGuest, type AddGuestState } from "./add-guest";
import { CloseNight, mergeGapLines, type CloseNightState } from "./close-night";
import { COMMON, HOST } from "./copy";
import type { HulcUiCode } from "./errors";
import { HostCounter } from "./host-counter";
import {
  counterItemId,
  createIdbOutboxStore,
  createOutbox,
  newIdempotencyKey,
  sendWithApi,
  tapCounter,
  type Outbox,
  type OutboxItem,
} from "./outbox";
import { ErrorBanner, Masthead } from "./parts";
import styles from "./hulc.module.css";
import { useOutboxCount } from "./use-outbox";

type Api = Pick<
  HulcApi,
  "getNight" | "listGuests" | "setCount" | "bumpCount" | "addGuest" | "explainGap" | "closeNight" | "connect"
>;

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
  const [counts, setCountsState] = useState<HulcCounts | null>(null);
  /** What the screen shows right now, for a failed tap to queue (state lags a render behind). */
  const shown = useRef<HulcCounts | null>(null);
  /** Live taps still waiting for an answer, per counter. */
  const inflight = useRef<Partial<Record<HulcCountKind, number>>>({});
  const [loadError, setLoadError] = useState<HulcUiCode | null>(null);
  const [failed, setFailed] = useState(0);
  /** Live taps the server refused for good (night_closed, forbidden). */
  const [tapFailed, setTapFailed] = useState(0);
  const [guests, setGuests] = useState<HulcNightGuest[] | null>(null);
  const [guestsError, setGuestsError] = useState<HulcUiCode | null>(null);
  const [screen, setScreen] = useState<Screen>("counter");

  const showCounts = useCallback((next: HulcCounts | null) => {
    shown.current = next;
    setCountsState(next);
  }, []);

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

  const loadGuests = useCallback(async () => {
    setGuestsError(null);
    const result = await api.listGuests(nightId);
    if (result.ok) setGuests(result.data);
    else {
      setGuests(null);
      setGuestsError(result.code);
    }
  }, [api, nightId]);

  const load = useCallback(async () => {
    setLoadError(null);
    const [result, items] = await Promise.all([api.getNight(nightId), outbox.list(), loadGuests()]);
    if (!result.ok) return setLoadError(result.code);
    setNight(result.data);
    showCounts(overlayCounts(result.data.counts, items, nightId));
    setFailed(countFailures(items, nightId));
  }, [api, outbox, nightId, loadGuests, showCounts]);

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

  /**
   * A tap shows the new number at once, then sends {kind, delta} live. With no signal the shown
   * number is queued instead (as a value, never the delta). Once the last live tap on a counter
   * lands and nothing is queued for it, the screen takes the server's number (other hosts' taps).
   */
  function tap(kind: HulcCountKind, step: 1 | -1) {
    const current = shown.current;
    if (!current) return;
    const next = Math.max(0, current[kind] + step);
    if (next === current[kind]) return;
    showCounts({ ...current, [kind]: next });
    inflight.current[kind] = (inflight.current[kind] ?? 0) + 1;
    void tapCounter({
      api,
      outbox,
      nightId,
      kind,
      delta: next - current[kind],
      shownValue: () => shown.current?.[kind] ?? next,
    }).then(async (result) => {
      const left = (inflight.current[kind] = Math.max(0, (inflight.current[kind] ?? 1) - 1));
      if (result.via === "outbox") return void outbox.flush();
      if (!result.ok) {
        setTapFailed((n) => n + 1);
        return void load();
      }
      if (left > 0) return;
      const queued = (await outbox.list()).some((item) => item.id === counterItemId(nightId, kind) && item.status === "pending");
      if (!queued && shown.current && (inflight.current[kind] ?? 0) === 0) showCounts({ ...shown.current, [kind]: result.value });
    });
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
      showCounts(overlayCounts(result.data.counts, await outbox.list(), nightId));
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
      failedCount={failed + tapFailed}
      online={online}
      guests={guests}
      guestsErrorCode={guestsError ?? undefined}
      onRetryGuests={() => void loadGuests()}
      onTap={tap}
      onAddGuest={() => {
        resetGuest();
        setScreen("guest");
      }}
      onFinish={() => void openClose()}
    />
  );
}
