"use client";

/**
 * The person page, client side.
 *
 *   GET  people/:id                  HulcPersonDetail (the server logs the view)
 *   POST people/:id/stage            {stage, sideState?}: left out keeps it, "clear" clears it;
 *                                    409 opt_out_locked for someone who opted out
 *   POST people/:id/next-step        {nextStep, nextStepAt?}
 *   POST people/:id/contact-log      {channel, note?, markContacted?} → 201
 *   POST people/:id/reverse-opt-out  {reason}: captains / national admins only
 *   POST people/:id/unassign         {}: captains / national / FFSA admins, or the current owner
 *                                    (shown only to them; the server decides). Reloads after,
 *                                    because the viewer's access may drop to 'inbox'.
 *
 * Writes answer with HulcPersonState; it is merged into the detail on screen rather than
 * reloading (each GET writes another access-log row). Undoing an opt-out reloads, because
 * only the server can give back the WhatsApp link.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  HULC_FOLLOW_UP_HREF,
  type HulcContactLogBody,
  type HulcNextStepBody,
  type HulcPersonDetail,
  type HulcPersonState,
  type HulcStageBody,
  type HulcTimelineEntry,
} from "@/lib/hulc/contract";
import { AccessLost, useHulcAccess } from "./access";
import { createHulcApi, type ApiResult, type HulcApi } from "./api";
import { COMMON, PERSON } from "./copy";
import type { HulcUiCode } from "./errors";
import { ErrorBanner, Masthead } from "./parts";
import { PersonScreen } from "./person-screen";
import type { ClearFn } from "./session-binding";
import styles from "./hulc.module.css";

type Api = Pick<HulcApi, "getPerson" | "setStage" | "setNextStep" | "logContact" | "reverseOptOut" | "unassign">;

export interface PersonFlowProps {
  personId: string;
  /** Captain, national admin or FFSA admin. Decided on the server; only the boolean comes here. */
  isCaptain: boolean;
  /** The signed-in user, so the current owner sees Unassign. */
  userId?: string | null;
  /** Injected in tests and the harness. */
  api?: Api;
  /** Injected in tests: what runs when access is lost (defaults to clearHulcData). */
  clear?: ClearFn;
}

/**
 * 404 on this person (loading it, or undoing an opt-out) means the viewer can't see them. One
 * neutral sentence: nothing hints whether the person exists.
 */
export function personErrorCode(code: HulcUiCode): HulcUiCode {
  return code === "not_found" ? "cannot_open_person" : code;
}

/** The new state on top of the detail. An opted-out person loses the WhatsApp link at once. */
export function mergePersonState(detail: HulcPersonDetail, state: HulcPersonState): HulcPersonDetail {
  const optedOut = state.sideState === "opted_out";
  return {
    ...detail,
    stage: state.stage,
    sideState: state.sideState,
    ownerUserId: state.ownerUserId,
    nextStep: state.nextStep,
    nextStepAt: state.nextStepAt,
    // A new owner's name comes only from a fresh GET.
    ownerName: state.ownerUserId === detail.ownerUserId ? detail.ownerName : null,
    optedOut,
    whatsappLink: optedOut ? null : detail.whatsappLink,
  };
}

function storyEntry(kind: string, from: string | null, to: string | null, at: string): HulcTimelineEntry {
  return { kind, from, to, at, actorName: null, fromName: null, toName: null };
}

/**
 * "Their story" is the person's timeline, which write responses don't return. After a save,
 * add the matching story entries locally so the story updates straight away, without a
 * second GET (each GET writes an access-log row). Newest first, like the server's order.
 */
export function appendStoryEntries(
  detail: HulcPersonDetail,
  entries: HulcTimelineEntry[]
): HulcPersonDetail {
  if (!detail.timeline || entries.length === 0) return detail;
  return { ...detail, timeline: [...entries].reverse().concat(detail.timeline) };
}

export function stageStoryEntries(before: HulcPersonDetail, body: HulcStageBody, at: string): HulcTimelineEntry[] {
  const entries: HulcTimelineEntry[] = [];
  if (body.stage !== before.stage) entries.push(storyEntry("stage_changed", before.stage, body.stage, at));
  if (body.sideState !== undefined && body.sideState !== null) {
    const next = body.sideState === "clear" ? null : body.sideState;
    if (next !== before.sideState) entries.push(storyEntry("side_state_changed", before.sideState, next, at));
  }
  return entries;
}

export function nextStepStoryEntries(before: HulcPersonDetail, body: HulcNextStepBody, at: string): HulcTimelineEntry[] {
  const nextStep = body.nextStep ?? null;
  const nextAt = body.nextStepAt ?? null;
  if ((nextStep ?? "") === (before.nextStep ?? "") && (nextAt ?? null) === (before.nextStepAt ?? null)) return [];
  return [storyEntry("next_step_changed", before.nextStep, nextStep, at)];
}

export function contactStoryEntries(before: HulcPersonDetail, after: HulcPersonState, body: HulcContactLogBody, at: string): HulcTimelineEntry[] {
  const entries: HulcTimelineEntry[] = [storyEntry("contact_logged", null, body.channel, at)];
  if (after.stage !== before.stage) entries.push(storyEntry("stage_changed", before.stage, after.stage, at));
  return entries;
}

export function PersonFlow({ personId, isCaptain, userId = null, api: injected, clear }: PersonFlowProps) {
  const { api, accessLost } = useHulcAccess<Api>(injected, () => createHulcApi(), { clear });
  const [person, setPerson] = useState<HulcPersonDetail | null>(null);
  const [loadError, setLoadError] = useState<HulcUiCode | null>(null);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const result = await api.getPerson(personId);
    if (result.ok) setPerson(result.data);
    else setLoadError(personErrorCode(result.code));
  }, [api, personId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(
    run: () => Promise<ApiResult<HulcPersonState | null>>,
    mapCode: (code: HulcUiCode) => HulcUiCode = (code) => code,
    story?: (before: HulcPersonDetail, after: HulcPersonState, at: string) => HulcTimelineEntry[]
  ): Promise<boolean> {
    setErrorCode(null);
    setNotice(null);
    const before = person;
    const result = await run();
    if (!result.ok) {
      setErrorCode(mapCode(result.code));
      return false;
    }
    const next = result.data;
    const at = new Date().toISOString();
    if (next) {
      setPerson((current) => {
        if (!current) return current;
        const merged = mergePersonState(current, next);
        return story ? appendStoryEntries(merged, story(before ?? current, next, at)) : merged;
      });
    }
    setNotice(PERSON.saved);
    return true;
  }

  if (accessLost) return <AccessLost />;

  if (!person) {
    return (
      <main className={styles.screen} aria-busy={!loadError || undefined}>
        <div className={styles.stack}>
          <Masthead eyebrow={PERSON.eyebrow} title={COMMON.loading} />
          {loadError ? (
            <>
              <ErrorBanner code={loadError} onRetry={loadError === "cannot_open_person" ? undefined : () => void load()} />
              <Link className={styles.secondary} href={HULC_FOLLOW_UP_HREF}>
                {COMMON.back}
              </Link>
            </>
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

  return (
    <PersonScreen
      person={person}
      isCaptain={isCaptain}
      viewerUserId={userId}
      errorCode={errorCode ?? undefined}
      notice={notice}
      onStage={(body) =>
        act(
          () => api.setStage(personId, body),
          (code) => code,
          (before, _after, at) => stageStoryEntries(before, body, at)
        )
      }
      onNextStep={(body) =>
        act(
          () => api.setNextStep(personId, body),
          (code) => code,
          (before, _after, at) => nextStepStoryEntries(before, body, at)
        )
      }
      onLogContact={(body) =>
        act(
          async () => {
            const result = await api.logContact(personId, body);
            return result.ok ? { ok: true, data: result.data.person } : result;
          },
          (code) => code,
          (before, after, at) => contactStoryEntries(before, after, body, at)
        )
      }
      onReverseOptOut={async (reason) => {
        // 409 opt_out_locked keeps its own copy; 404 is the neutral "can't open".
        const done = await act(() => api.reverseOptOut(personId, { reason }), personErrorCode);
        if (done) await load();
        return done;
      }}
      onUnassign={async () => {
        setErrorCode(null);
        setNotice(null);
        const result = await api.unassign(personId);
        if (!result.ok) {
          setErrorCode(personErrorCode(result.code));
          return false;
        }
        setNotice(PERSON.unassigned);
        // Refresh from the response ({ id, ownerUserId, stage }): stage can go back to "new".
        // No second GET. next_step is kept; next_step_at is cleared (not in the response).
        setPerson((current) =>
          current
            ? {
                ...current,
                ownerUserId: result.data.ownerUserId,
                ownerName: result.data.ownerUserId === current.ownerUserId ? current.ownerName : null,
                stage: result.data.stage,
                nextStepAt: null,
              }
            : current
        );
        return true;
      }}
    />
  );
}
