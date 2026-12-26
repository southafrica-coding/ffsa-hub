"use client";

// r10: the phone page at /alarm. Arm, Stay and Disarm only, for the areas
// this person may control. Every press goes through the SAME hook and route
// as the OPS alarm screen (useAccess → POST /api/operations/access,
// action "alarm"), so the server's permission check, the 20 s Olarm slot and
// the log are exactly the ones already there. Nothing alarm-side is new.

import Link from "next/link";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { MAIN_OPS_CONTACT } from "@/lib/operations/building-access/config";
import { COMMAND_LABEL } from "@/lib/operations/building-access/labels";
import {
  A2HS_HINT_KEY,
  QUICK_COMMANDS,
  QUICK_STATE_WORDS,
  quickAlarmBody,
  quickAlarmView,
  shouldShowA2hsHint,
  type QuickCommand,
} from "@/lib/operations/building-access/quick";
import type { Snapshot } from "@/lib/operations/building-access/types";
import { ACCESS_ALARM_FULL_SCREEN, HUB_HOME_PATH } from "@/lib/operations/building-access/paths";
import { DemoBanner, fmtWhen } from "./ui";
import { useAccess, type AccessMode } from "./use-access";

export const QUICK_ALARM_FULL_SCREEN = ACCESS_ALARM_FULL_SCREEN;

export function QuickAlarmFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="ffsa-screen mx-auto flex min-h-dvh w-full min-w-0 max-w-xl flex-col bg-white">
      <header className="flex items-center justify-between gap-3 bg-ink px-4 py-3 text-white" style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}>
        <span className="font-mono text-[12px] font-bold uppercase tracking-[0.18em]">FFSA Alarm</span>
        <Link href={HUB_HOME_PATH} className="flex min-h-11 items-center px-2 font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-white underline-offset-4 hover:underline" data-testid="alarm-back">
          ← Hub
        </Link>
      </header>
      <main className="flex-1 min-w-0">{children}</main>
    </div>
  );
}

export function QuickNotice({ title, children, testId }: { title: string; children: React.ReactNode; testId: string }) {
  return (
    <section data-testid={testId} className="px-5 py-8">
      <h1 className="text-[22px] font-semibold text-ink">{title}</h1>
      <div className="mt-2 text-[15px] leading-relaxed text-[color:var(--text-secondary)]">{children}</div>
    </section>
  );
}

export function QuickNoAccess({ reason }: { reason?: "not_on_list" | "not_onboarded" }) {
  return (
    <QuickNotice testId="alarm-no-access" title="No alarm access">
      <p>
        {reason === "not_onboarded"
          ? "You're on the access list, but your alarm permission isn't on yet: the conditions, the lockup walkthrough and face enrolment all need to be done."
          : "Only people on the building access list, fully onboarded, can use the alarm from the Hub."}
      </p>
      <p className="mt-3">Use the keypad, or ask {MAIN_OPS_CONTACT}.</p>
      <p className="mt-5">
        <Link href={HUB_HOME_PATH} className="font-semibold text-ink underline underline-offset-4">
          Back to the Hub
        </Link>
      </p>
    </QuickNotice>
  );
}

export function QuickAlarm({ mode, initial, offline }: { mode: AccessMode; initial: Snapshot; offline?: boolean }) {
  const api = useAccess({ mode, initial, offline });
  const { snap } = api;
  const view = quickAlarmView(snap);
  const [pending, setPending] = useState<{ command: QuickCommand; area: number } | null>(null);

  const run = async (command: QuickCommand, area: number) => {
    // Same body and success words as the OPS alarm screen.
    const ok = await api.act("alarm", quickAlarmBody(command, area), `${COMMAND_LABEL[command]}: done. The alarm confirmed it.`);
    if (ok) setPending(null);
  };
  const ask = (command: QuickCommand, area: number) => {
    api.setError(null);
    setPending({ command, area });
  };

  return (
    <QuickAlarmFrame>
      {mode === "demo" && <DemoBanner persona={snap.demo?.persona ?? "admin"} onPersona={api.setPersona} onReset={api.resetDemo} />}

      {view.kind === "no_access" && <QuickNoAccess reason={view.reason} />}

      {view.kind === "not_connected" && (
        <QuickNotice testId="alarm-not-connected" title="Alarm not connected yet">
          <p>
            The Hub can&apos;t reach the alarm on this site yet. Use the keypad, or call {MAIN_OPS_CONTACT}.
          </p>
        </QuickNotice>
      )}

      {view.kind !== "no_access" && <A2hsHint />}

      {view.kind === "ready" && (
        <div data-testid="alarm-ready">
          {snap.alarmHealth === "needs_attention" && (
            <div role="alert" data-testid="alarm-needs-attention" className="border-b-2 border-destructive px-5 py-3">
              <p className="text-[16px] font-semibold text-ink">Alarm connection needs attention</p>
              <p className="mt-1 text-[14px] text-[color:var(--text-secondary)]">
                Olarm turned the Hub&apos;s key down. Use the keypad, and tell {MAIN_OPS_CONTACT}. The state below is the last one the Hub saw.
              </p>
            </div>
          )}
          {snap.alarmHealth === "unreachable" && (
            <p className="border-b border-rule px-5 py-3 text-[14px] text-[color:var(--text-secondary)]">
              The alarm didn&apos;t answer just now. The state below is the last one the Hub saw.
            </p>
          )}

          {api.error && (
            <div role="alert" data-testid="alarm-error" className="border-b-2 border-destructive bg-[color:var(--destructive-bg,#fdecea)] px-5 py-4">
              <p className="text-[16px] font-semibold text-ink">{api.error}</p>
            </div>
          )}
          {api.done && !api.error && (
            <div role="status" data-testid="alarm-done" className="border-b-2 border-grass-text px-5 py-4">
              <p className="text-[16px] font-semibold text-grass-text">{api.done}</p>
            </div>
          )}

          {view.areas.length === 0 && (
            <QuickNotice testId="alarm-no-areas" title="No areas to control">
              <p>No alarm area is set up for the Hub here. Use the keypad.</p>
            </QuickNotice>
          )}

          {view.areas.map((a) => {
            const asking = pending?.area === a.area ? pending : null;
            return (
              <section key={a.area} aria-label={a.label} data-testid={`alarm-area-${a.area}`} className="border-b border-rule px-5 py-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="min-w-0 text-[20px] font-semibold text-ink">{a.label}</h2>
                  <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-tertiary)]">Area {a.area}</span>
                </div>
                <p className="mt-1 text-[16px] text-ink" data-testid={`alarm-state-${a.area}`}>
                  Now:{" "}
                  <span className={cn("font-semibold", a.state === "disarmed" || a.state === "notready" ? "text-amber" : a.state === "alarm" ? "text-destructive" : "text-ink")}>
                    {QUICK_STATE_WORDS[a.state] ?? a.state}
                  </span>
                  {a.updatedAt && <span className="text-[13px] text-[color:var(--text-tertiary)]"> · as of {fmtWhen(a.updatedAt)}</span>}
                </p>

                {!asking && (
                  <div className="mt-4 grid grid-cols-3 gap-2">
                    {QUICK_COMMANDS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        data-command={c}
                        disabled={!!api.busy}
                        onClick={() => ask(c, a.area)}
                        className={cn(
                          "min-h-16 min-w-0 border-2 px-2 font-mono text-[13px] font-bold uppercase tracking-[0.12em] disabled:opacity-50",
                          c === "arm" && "border-ink bg-ink text-white",
                          c === "stay" && "border-ink bg-white text-ink",
                          c === "disarm" && "border-destructive bg-destructive text-white"
                        )}
                      >
                        {COMMAND_LABEL[c]}
                      </button>
                    ))}
                  </div>
                )}

                {asking && (
                  <div
                    role="alertdialog"
                    aria-label={`Confirm ${COMMAND_LABEL[asking.command].toLowerCase()}`}
                    data-testid="alarm-confirm"
                    className={cn("mt-4 border-2 p-4", asking.command === "disarm" ? "border-destructive" : "border-ink")}
                  >
                    <p className="text-[18px] font-semibold text-ink">
                      {COMMAND_LABEL[asking.command]} {a.label}?
                    </p>
                    <p className="mt-1 text-[14px] text-[color:var(--text-secondary)]">
                      {asking.command === "disarm"
                        ? "The alarm goes off for this area. It's logged under your name. Only disarm when you're at the building."
                        : "Do the lockup checklist first: doors, windows, lights. It's logged under your name."}
                    </p>
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        data-testid="alarm-confirm-yes"
                        disabled={!!api.busy}
                        onClick={() => run(asking.command, a.area)}
                        className={cn(
                          "min-h-14 min-w-0 border-2 px-2 font-mono text-[12px] font-bold uppercase tracking-[0.12em] text-white disabled:opacity-50",
                          asking.command === "disarm" ? "border-destructive bg-destructive" : "border-ink bg-ink"
                        )}
                      >
                        {api.busy === "alarm" ? "Sending…" : `Yes, ${COMMAND_LABEL[asking.command].toLowerCase()}`}
                      </button>
                      <button
                        type="button"
                        data-testid="alarm-confirm-cancel"
                        onClick={() => setPending(null)}
                        className="min-h-14 min-w-0 border-2 border-ink bg-white px-2 font-mono text-[12px] font-bold uppercase tracking-[0.12em] text-ink"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </section>
            );
          })}

          <p className="px-5 py-4 text-[13px] text-[color:var(--text-tertiary)]">
            {view.control === "mock" ? "Mock alarm: no real Olarm call is made. " : ""}
            Every press is checked on the server and logged under your name. One alarm call per 20 seconds for everyone.{" "}
            <Link href={QUICK_ALARM_FULL_SCREEN} className="inline-flex min-h-11 items-center text-ink underline underline-offset-4">
              Full alarm screen
            </Link>
          </p>
        </div>
      )}
    </QuickAlarmFrame>
  );
}

/** iPhone Safari only: how to put /alarm on the home screen. Dismissed for good with ×. */
export function A2hsHint({ force }: { force?: boolean }) {
  const [show, setShow] = useState(!!force);
  useEffect(() => {
    if (force) return;
    try {
      const nav = window.navigator as Navigator & { standalone?: boolean };
      setShow(
        shouldShowA2hsHint({
          userAgent: nav.userAgent,
          standalone: nav.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true,
          dismissed: window.localStorage.getItem(A2HS_HINT_KEY) === "1",
          touchMac: nav.platform === "MacIntel" && nav.maxTouchPoints > 1,
        })
      );
    } catch {
      setShow(false);
    }
  }, [force]);
  if (!show) return null;
  const dismiss = () => {
    try {
      window.localStorage.setItem(A2HS_HINT_KEY, "1");
    } catch {
      // Blocked storage: hide it for this visit only.
    }
    setShow(false);
  };
  return (
    <aside data-testid="alarm-a2hs-hint" aria-label="Add to Home Screen" className="flex items-start gap-3 border-b-2 border-ink bg-yellow px-5 py-3">
      <p className="min-w-0 flex-1 text-[14px] text-ink">
        <strong>Put the alarm on your Home Screen.</strong> Tap <span aria-label="Share">Share</span>{" "}
        <svg aria-hidden viewBox="0 0 24 24" className="inline h-4 w-4 align-[-2px]" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M12 3v12M8 7l4-4 4 4M5 12v8h14v-8" />
        </svg>{" "}
        then <strong>Add to Home Screen</strong>. It opens straight to this page as &ldquo;FFSA Alarm&rdquo;.
      </p>
      <button type="button" onClick={dismiss} aria-label="Dismiss" data-testid="alarm-a2hs-dismiss" className="-mr-2 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center text-[22px] leading-none text-ink">
        ×
      </button>
    </aside>
  );
}
