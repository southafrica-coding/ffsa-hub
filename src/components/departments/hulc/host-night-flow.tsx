"use client";

/**
 * The host's night page, client side: counter → add a guest → finish (gaps, close).
 *
 *   GET  nights/:id              the night, counts and gap lines
 *   GET  nights/:id/guests       tonight's added people, first names only
 *   POST nights/:id/counts       a live tap: {kind, delta}, no key. With no signal the taps are
 *                                saved on this phone, summed per counter, and sent as one
 *                                {kind, delta, idempotencyKey} change (tapCounter, outbox)
 *   POST nights/:id/guests       straight away; on no signal, through the outbox
 *   POST nights/:id/gaps         explain a gap
 *   POST nights/:id/close        close; 409 gap_unresolved re-renders the gaps
 *   GET / POST nights/:id/connect-link   the night's QR (host-qr.tsx); rotate for captains
 *   GET  nights/:id/held-captures        captains: held answers (held-captures.tsx)
 *   GET  campuses                        can.assign on the night's campus decides rotate and
 *                                        held answers (captain / national / FFSA admin)
 *
 * Host add 403 with fieldErrors.whatsapp (only a host of the night, a captain or an admin may
 * add a number): "Check this number." under the WhatsApp field. It is NOT access lost.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  HulcAddGuestResult,
  HulcCloseResult,
  HulcCountKind,
  HulcCounts,
  HulcExplainGapBody,
  HulcGapKind,
  HulcNightDetail,
  HulcNightGuest,
} from "@/lib/hulc/contract";
import { AccessLost, useHulcAccess } from "./access";
import { createHulcApi, type HulcApi } from "./api";
import { AddGuest, type AddGuestState } from "./add-guest";
import { CloseNight, mergeGapLines, type CloseNightState } from "./close-night";
import { COMMON, HOST } from "./copy";
import type { HulcUiCode } from "./errors";
import { HeldCaptures } from "./held-captures";
import { HostCounter } from "./host-counter";
import { HostQr } from "./host-qr";
import {
  HULC_HOST_OUTBOX_DB,
  createIdbOutboxStore,
  createOutbox,
  deleteLegacyConnectOutbox,
  isQueuedCounterFor,
  newIdempotencyKey,
  sendWithApi,
  tapCounter,
  type DroppedItem,
  type Outbox,
  type OutboxItem,
  type QueuedGuestBody,
} from "./outbox";
import { ErrorBanner, Masthead } from "./parts";
import type { ClearFn } from "./session-binding";
import styles from "./hulc.module.css";
import { useOutboxCount } from "./use-outbox";

type Api = Pick<
  HulcApi,
  | "getNight"
  | "listGuests"
  | "bumpCount"
  | "addGuest"
  | "explainGap"
  | "closeNight"
  | "listCampuses"
  | "getConnectLink"
  | "createConnectLink"
  | "listHeldCaptures"
  | "attachHeldCapture"
>;

/** A host-add 403 that names the WhatsApp field: our own sentence under that field. */
export function isNumberRefusal(result: { status?: number; fieldKeys?: readonly string[] }): boolean {
  return result.status === 403 && !!result.fieldKeys?.includes("whatsapp");
}

export interface HostNightFlowProps {
  nightId: string;
  /** The signed-in user (from the server page). The outbox only replays this user's items. */
  userId: string;
  /** Injected in tests and the harness. */
  api?: Api;
  outbox?: Outbox;
  /** Injected in tests: what runs when access is lost (defaults to clearHulcData). */
  clear?: ClearFn;
}

/** No signal (or the server's own trouble): the guest waits in the outbox. 429 does not. */
const QUEUE_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["offline", "network", "server_error", "busy"]);

type Screen = "counter" | "guest" | "close";

/** The server's counts with this night's not-yet-sent taps (summed deltas) on top, floored at 0. */
export function overlayCounts(counts: HulcCounts, items: readonly OutboxItem[], nightId: string): HulcCounts {
  const out = { ...counts };
  for (const item of items) {
    if (item.kind === "counter" && item.payload.nightId === nightId) {
      out[item.payload.kind] = Math.max(0, out[item.payload.kind] + item.payload.delta);
    }
  }
  return out;
}

export function HostNightFlow({ nightId, userId, api: injectedApi, outbox: injectedOutbox, clear }: HostNightFlowProps) {
  const { api, accessLost } = useHulcAccess<Api>(injectedApi, () => createHulcApi(), { clear });
  const [outbox] = useState<Outbox>(
    () =>
      injectedOutbox ??
      createOutbox({ store: createIdbOutboxStore(HULC_HOST_OUTBOX_DB), send: sendWithApi(api), ownerUserId: userId })
  );
  const { pending, online } = useOutboxCount(outbox, { retryEveryMs: 15_000 });

  // The connect card's first queue (it kept tokens) may still be on this phone: delete it.
  useEffect(() => {
    deleteLegacyConnectOutbox();
  }, []);

  /** Captain / national / FFSA admin on this night's campus: rotate the QR, see held answers. */
  const [canManage, setCanManage] = useState(false);

  const [night, setNight] = useState<HulcNightDetail | null>(null);
  const [counts, setCountsState] = useState<HulcCounts | null>(null);
  /** What the screen shows right now, for a failed tap to queue (state lags a render behind). */
  const shown = useRef<HulcCounts | null>(null);
  /** Live taps still waiting for an answer, per counter. */
  const inflight = useRef<Partial<Record<HulcCountKind, number>>>({});
  const [loadError, setLoadError] = useState<HulcUiCode | null>(null);
  /** Outbox items refused for good (or expired), every night, until the host dismisses them. */
  const [failures, setFailures] = useState<DroppedItem[]>([]);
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
  const [guestFieldCodes, setGuestFieldCodes] = useState<Record<string, HulcUiCode> | undefined>(undefined);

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
    setFailures(outbox.dropped());
  }, [api, outbox, nightId, loadGuests, showCounts]);

  useEffect(() => {
    void load();
  }, [load]);

  const campusId = night?.campusId ?? null;
  useEffect(() => {
    if (!campusId) return;
    let active = true;
    void api.listCampuses().then((result) => {
      if (active) setCanManage(result.ok && result.data.some((c) => c.id === campusId && c.can.assign));
    });
    return () => {
      active = false;
    };
  }, [api, campusId]);

  // Spot anything the outbox refused (any night) after each change. When everything has sent,
  // take the server's numbers again.
  const hadPending = useRef(false);
  useEffect(() => {
    setFailures(outbox.dropped());
    if (pending > 0) {
      hadPending.current = true;
      return;
    }
    if (hadPending.current && night) {
      hadPending.current = false;
      void load();
    }
  }, [pending, night, outbox, load]);

  function dismissFailure(id: string) {
    outbox.dismissDropped(id);
    setFailures(outbox.dropped());
  }

  /**
   * A tap shows the new number at once, then sends {kind, delta} live. With no signal the delta
   * joins this counter's batch on the phone (summed, sent later as one change with a key). Once
   * the last live tap on a counter lands and nothing is waiting for it, the screen takes the
   * server's number (other hosts' taps).
   */
  function tap(kind: HulcCountKind, step: 1 | -1) {
    const current = shown.current;
    if (!current) return;
    const next = Math.max(0, current[kind] + step);
    if (next === current[kind]) return;
    showCounts({ ...current, [kind]: next });
    inflight.current[kind] = (inflight.current[kind] ?? 0) + 1;
    void tapCounter({ api, outbox, nightId, kind, delta: next - current[kind] }).then(async (result) => {
      const left = (inflight.current[kind] = Math.max(0, (inflight.current[kind] ?? 1) - 1));
      if (result.via === "outbox") return void outbox.flush();
      if (!result.ok) {
        setTapFailed((n) => n + 1);
        return void load();
      }
      if (left > 0) return;
      const queued = (await outbox.list()).some((item) => isQueuedCounterFor(item, nightId, kind));
      if (!queued && shown.current && (inflight.current[kind] ?? 0) === 0) showCounts({ ...shown.current, [kind]: result.value });
    });
  }

  /**
   * Sends straight away. No signal (or the server's own trouble): the outbox keeps it, with its
   * idempotency key, until it sends. 429 (60 an hour per host) is not queued: the host is told.
   * Only the first name stays on screen afterwards; the body isn't kept here.
   */
  async function saveGuest(body: QueuedGuestBody) {
    setGuestState("saving");
    setGuestError(null);
    setGuestFields(undefined);
    setGuestFieldCodes(undefined);
    setGuestName(body.firstName);
    const result = await api.addGuest(nightId, body);
    if (result.ok) {
      setGuestResult(result.data);
      return setGuestState("saved");
    }
    if (QUEUE_CODES.has(result.code)) {
      await outbox.enqueueGuest(nightId, body);
      return setGuestState("queued");
    }
    if (isNumberRefusal(result)) {
      // Not access lost (api.ts isAccessLost): only this number was refused.
      setGuestFields(["whatsapp"]);
      setGuestFieldCodes({ whatsapp: "check_number" });
      return setGuestState("editing");
    }
    setGuestError(result.code === "rate_limited" ? "guest_rate_limited" : result.code);
    setGuestFields(result.fieldKeys);
    setGuestState("editing");
  }

  function resetGuest() {
    setGuestKey(newIdempotencyKey());
    setGuestResult(null);
    setGuestError(null);
    setGuestFields(undefined);
    setGuestFieldCodes(undefined);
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

  if (accessLost) return <AccessLost />;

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
        serverFieldCodes={guestFieldCodes}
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
      failedCount={tapFailed}
      failures={failures}
      nightId={nightId}
      onDismissFailure={dismissFailure}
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
      qr={<HostQr nightId={nightId} canRotate={canManage} api={api} />}
      held={canManage ? <HeldCaptures nightId={nightId} campusId={night.campusId} api={api} /> : null}
    />
  );
}
