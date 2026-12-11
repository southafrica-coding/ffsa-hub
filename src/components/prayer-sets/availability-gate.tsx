"use client";

/**
 * The prayer set availability gate. FAILS OPEN.
 *
 * Mounted by ProfileCompletionGate only after the profile, family and consent
 * gates have all passed. It asks GET /api/prayer-sets/availability/pending
 * (prayer_set_pending_availability(), migration 517) and blocks ONLY when that
 * answers 200 with at least one well-formed pending rotation: the caller is on
 * the eligible list, the rotation's form is open with the gate switched on,
 * and they haven't answered yet.
 *
 * Anything else lets the page through: a network error, a timeout, any non-200
 * (including 404 while the endpoint doesn't exist yet), or a body we can't
 * read. Nobody is ever trapped by this gate. The form itself and the auth
 * routes are exempt, and the overlay carries the usual Sign out escape.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { GateOverlay } from "@/components/profile/gate-overlay";
import { toPending } from "./api";
import { ANSWERED_EVENT } from "./events";
import { fmtRange, fmtWhen } from "./format";
import type { PendingRotation } from "./types";

const ENDPOINT = "/api/prayer-sets/availability/pending";
const FORM_PREFIX = "/prayer-room/scheduling/availability";
const EXEMPT_PREFIXES = [FORM_PREFIX, "/auth", "/login", "/logout", "/onboarding"];
const TIMEOUT_MS = 8000;
const UUIDISH = /^[0-9a-f-]{8,64}$/i;

export function isExemptPath(pathname: string | null): boolean {
  if (!pathname) return true;
  return EXEMPT_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Fetch the caller's pending rotations. Returns [] on ANY failure (fail open). */
export async function fetchPending(signal?: AbortSignal): Promise<PendingRotation[]> {
  try {
    const res = await fetch(ENDPOINT, { cache: "no-store", signal, headers: { accept: "application/json" } });
    if (res.status !== 200) return [];
    const body: unknown = await res.json();
    return toPending(body).filter((p) => UUIDISH.test(p.rotation_id));
  } catch {
    return [];
  }
}

function GatePanel({ pending }: { pending: PendingRotation[] }) {
  const first = pending[0];
  const more = pending.length - 1;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="ps-gate-title" className="w-full max-w-md border border-ink bg-white">
      <div className="flex items-center gap-2.5 bg-ink px-5 py-3">
        <span className="h-[3px] w-4 bg-yellow" aria-hidden />
        <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.2em] text-yellow">Prayer sets</span>
      </div>
      <div className="space-y-3 px-5 py-6">
        <h2 id="ps-gate-title" className="font-display text-[26px] font-black uppercase leading-[1.05] text-ink">
          When can you serve?
        </h2>
        <p className="text-[14.5px] leading-[1.55] text-[color:var(--text-secondary)]">
          Jaden is building the prayer set teams for <strong className="text-ink">{first.rotation_name}</strong>
          {first.start_date && first.end_date ? ` (${fmtRange(first.start_date, first.end_date)})` : ""}. Answer the
          availability form to carry on using the Hub. It takes about two minutes.
        </p>
        {first.form_closes_at && (
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
            Closes {fmtWhen(first.form_closes_at)}
          </p>
        )}
        {more > 0 && (
          <p className="text-[13px] text-[color:var(--text-tertiary)]">
            And {more} more rotation{more === 1 ? "" : "s"} after this one.
          </p>
        )}
      </div>
      <div className="border-t border-ink px-5 py-4">
        <Link
          href={`${FORM_PREFIX}/${encodeURIComponent(first.rotation_id)}`}
          className="flex min-h-12 w-full items-center justify-center border border-ink bg-ink px-4 font-mono text-[10.5px] font-bold uppercase tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)] hover:text-white"
        >
          Answer the form →
        </Link>
      </div>
    </div>
  );
}

export function AvailabilityGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [pending, setPending] = useState<PendingRotation[]>([]);
  const checked = useRef(false);

  const check = useCallback(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    void fetchPending(ctrl.signal).then((rows) => {
      clearTimeout(timer);
      setPending(rows);
    });
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, []);

  // Ask once per page load, and again on navigation only while something is
  // pending (so answering the form and moving on releases the gate).
  useEffect(() => {
    if (checked.current && pending.length === 0) return;
    checked.current = true;
    return check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    const onAnswered = (e: Event) => {
      const id = (e as CustomEvent<{ rotationId?: string }>).detail?.rotationId;
      setPending((rows) => (id ? rows.filter((r) => r.rotation_id !== id) : []));
    };
    window.addEventListener(ANSWERED_EVENT, onAnswered);
    return () => window.removeEventListener(ANSWERED_EVENT, onAnswered);
  }, []);

  const blocked = pending.length > 0 && !isExemptPath(pathname);

  // The wrapper stays the same element either way (display: contents when
  // open), so the page underneath never remounts when the gate comes or goes.
  return (
    <>
      <div className={blocked ? "pointer-events-none select-none" : "contents"} aria-hidden={blocked || undefined}>
        {children}
      </div>
      {blocked && (
        <GateOverlay>
          <GatePanel pending={pending} />
        </GateOverlay>
      )}
    </>
  );
}
