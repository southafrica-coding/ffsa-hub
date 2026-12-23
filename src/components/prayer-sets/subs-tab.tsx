"use client";

/**
 * Subs: who could cover a position on a date (cleared + free that day), and
 * the open sub requests with Claim / Resolve. A manager can also open a
 * request for someone who has messaged that they can't make it.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusPill } from "@/components/ffsa";
import { call, errorText, listOf, toCandidate, toGrid, toSubRequest, type ApiError } from "./api";
import { DEFAULT_POSITIONS, THURSDAY_POSITIONS, fmtDay, plural, positionLabel } from "./format";
import { Btn, ColourDot, Empty, Field, LevelBadge, Loading, Notice, Panel, Tag, Toggle } from "./ui";
import type { Grid, Rotation, SubCandidate, SubRequest } from "./types";

const STATUS_TEXT: Record<SubRequest["status"], string> = { open: "Open", claimed: "Claimed", filled: "Filled", cancelled: "Cancelled" };

export function SubsTab({ rotation }: { rotation: Rotation }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
  const firstUpcoming = rotation.dates.find((d) => d.set_date >= today) ?? rotation.dates[0];
  const [dateId, setDateId] = useState(firstUpcoming?.id ?? "");
  const [positionId, setPositionId] = useState("worship_leader");
  const [candidates, setCandidates] = useState<SubCandidate[] | null>(null);
  const [candError, setCandError] = useState<ApiError | null>(null);
  const [requests, setRequests] = useState<SubRequest[] | null>(null);
  const [reqError, setReqError] = useState<ApiError | null>(null);
  const [grid, setGrid] = useState<Grid | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [claimPerson, setClaimPerson] = useState("");
  const [claimList, setClaimList] = useState<SubCandidate[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const date = rotation.dates.find((d) => d.id === dateId) ?? null;
  const positions = DEFAULT_POSITIONS.filter((p) => date?.weekday !== "thu" || THURSDAY_POSITIONS.has(p.id));

  const loadCandidates = useCallback(async (day: string, pos: string) => {
    const r = await call(`/api/prayer-sets/rotations/${rotation.id}/subs?date=${encodeURIComponent(day)}&position=${encodeURIComponent(pos)}`);
    if (!r.ok) return { error: r.error, list: [] as SubCandidate[] };
    return {
      error: null,
      list: listOf(r.data, "candidates", "people", "subs")
        .map(toCandidate)
        .filter((c): c is SubCandidate => !!c)
        .sort((a, b) => Number(a.training) - Number(b.training) || a.display_name.localeCompare(b.display_name)),
    };
  }, [rotation.id]);

  useEffect(() => {
    if (!date) return;
    let live = true;
    setCandidates(null);
    void loadCandidates(date.set_date, positionId).then((r) => {
      if (!live) return;
      setCandidates(r.list);
      setCandError(r.error);
    });
    return () => {
      live = false;
    };
  }, [date, positionId, loadCandidates]);

  const loadRequests = useCallback(async () => {
    const [r, g] = await Promise.all([
      call(`/api/prayer-sets/sub-requests?rotation_id=${rotation.id}`),
      call(`/api/prayer-sets/rotations/${rotation.id}/grid`),
    ]);
    if (r.ok) {
      setRequests(listOf(r.data, "requests", "sub_requests").map(toSubRequest).filter((x): x is SubRequest => !!x));
      setReqError(null);
    } else {
      setReqError(r.error);
      setRequests((x) => x ?? []);
    }
    if (g.ok) setGrid(toGrid(g.data));
  }, [rotation.id]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  // Requests carry slot ids; fill in date / position / person from the grid when the API leaves them out.
  const describe = useCallback(
    (q: SubRequest) => {
      const slot = grid?.slots.find((s) => s.id === q.slot_id);
      const d = slot ? (grid?.dates.length ? grid.dates : rotation.dates).find((x) => x.id === slot.date_id) : null;
      const person = slot?.person_name ?? (slot?.person_id ? grid?.people.find((p) => p.id === slot.person_id)?.display_name : null);
      return {
        day: q.set_date ?? d?.set_date ?? null,
        position: q.position_id ?? slot?.position_id ?? null,
        person: q.person_name ?? person ?? null,
      };
    },
    [grid, rotation.dates]
  );

  const active = useMemo(() => (requests ?? []).filter((q) => q.status === "open" || q.status === "claimed"), [requests]);
  const assigned = useMemo(
    () => (grid && date ? grid.slots.filter((s) => s.date_id === date.id && s.position_id === positionId && s.person_id) : []),
    [grid, date, positionId]
  );

  async function startClaim(q: SubRequest) {
    const info = describe(q);
    setClaiming(q.id);
    setClaimPerson("");
    setClaimList([]);
    if (info.day && info.position) {
      const r = await loadCandidates(info.day, info.position);
      setClaimList(r.list);
    }
  }

  async function claim(q: SubRequest) {
    if (!claimPerson) return;
    setBusy(q.id);
    const r = await call(`/api/prayer-sets/sub-requests/${q.id}/claim`, { method: "POST", body: { person_id: claimPerson } });
    setBusy(null);
    if (!r.ok) return setFlash({ tone: "error", text: errorText(r.error, "that request") });
    setClaiming(null);
    setFlash({ tone: "ok", text: "Claimed. Mark it filled once it's sorted in Planning Center." });
    void loadRequests();
  }

  async function resolve(q: SubRequest, status: "filled" | "cancelled") {
    setBusy(q.id);
    const r = await call(`/api/prayer-sets/sub-requests/${q.id}/resolve`, {
      method: "POST",
      body: { action: status === "filled" ? "fill" : "cancel" },
    });
    setBusy(null);
    if (!r.ok) return setFlash({ tone: "error", text: errorText(r.error, "that request") });
    setFlash({ tone: "ok", text: status === "filled" ? "Marked filled." : "Request cancelled." });
    void loadRequests();
  }

  async function ask(slotId: string) {
    setBusy(slotId);
    const r = await call("/api/prayer-sets/sub-requests", {
      method: "POST",
      body: { slot_id: slotId, reason: reason.trim() || null },
    });
    setBusy(null);
    if (!r.ok) return setFlash({ tone: "error", text: errorText(r.error, "the request") });
    setAsking(null);
    setReason("");
    setFlash({ tone: "ok", text: "Sub request opened." });
    void loadRequests();
  }

  if (rotation.dates.length === 0) return <Empty title="No set dates">Add dates in the rotation settings first.</Empty>;

  return (
    <div className="space-y-5">
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}

      <Panel title="Who can sub" meta={date ? fmtDay(date.set_date).toUpperCase() : undefined}>
        <div className="space-y-3.5 border-b border-surface-4 px-4 py-4">
          <Field label="Date" htmlFor="ps-sub-date">
            <select
              id="ps-sub-date"
              value={dateId}
              onChange={(e) => {
                const next = rotation.dates.find((d) => d.id === e.target.value);
                setDateId(e.target.value);
                if (next?.weekday === "thu" && !THURSDAY_POSITIONS.has(positionId)) setPositionId("worship_leader");
              }}
              className="min-h-11 w-full"
            >
              {rotation.dates.map((d) => (
                <option key={d.id} value={d.id}>
                  {fmtDay(d.set_date)} · {d.colour === "blue" ? "Blue" : "Red"}
                </option>
              ))}
            </select>
          </Field>
          <div role="group" aria-label="Position" className="flex flex-wrap gap-1.5">
            {positions.map((p) => (
              <Toggle key={p.id} on={positionId === p.id} onClick={() => setPositionId(p.id)}>
                {p.label}
              </Toggle>
            ))}
          </div>
        </div>
        {candError ? (
          <div className="p-4">
            <Notice tone="error">{errorText(candError, "who can sub")}</Notice>
          </div>
        ) : candidates === null ? (
          <Loading what="Finding people" />
        ) : candidates.length === 0 ? (
          <p className="px-4 py-5 text-[13.5px] text-[color:var(--text-tertiary)]">
            No one else is free and cleared for {positionLabel(positionId)} that day.
          </p>
        ) : (
          <ul className="divide-y divide-surface-4">
            {candidates.map((c) => (
              <li key={c.person_id} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0 truncate text-[14.5px] text-ink">{c.display_name}</span>
                <span className="flex shrink-0 gap-1">
                  <LevelBadge level={c.evaluation_level} />
                  {c.training && <Tag tone="warn">Training</Tag>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {/* Sub requests are for final rotations only (Hub Backend returns 409 otherwise). */}
        {rotation.status === "final" && assigned.length > 0 && (
          <div className="space-y-2.5 border-t border-surface-4 px-4 py-4">
            {assigned.map((s) => {
              const who = s.person_name ?? grid?.people.find((p) => p.id === s.person_id)?.display_name ?? "this person";
              return asking === s.id ? (
                <div key={s.id} className="space-y-2.5">
                  <Field label={`Why can't ${who} make it? (optional)`} htmlFor="ps-sub-reason">
                    <input id="ps-sub-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="w-full" />
                  </Field>
                  <div className="grid grid-cols-2 gap-2.5">
                    <Btn tone="quiet" onClick={() => setAsking(null)}>
                      Cancel
                    </Btn>
                    <Btn onClick={() => void ask(s.id)} disabled={busy === s.id}>
                      Open request
                    </Btn>
                  </div>
                </div>
              ) : (
                <Btn key={s.id} tone="outline" block className="min-w-0" onClick={() => setAsking(s.id)}>
                  <span className="min-w-0 truncate">Ask for a sub for {who}</span>
                </Btn>
              );
            })}
          </div>
        )}
      </Panel>

      <Panel title="Sub requests" meta={requests ? `${active.length} open` : undefined}>
        {reqError && (
          <div className="p-4">
            <Notice tone="error">{errorText(reqError, "sub requests")}</Notice>
          </div>
        )}
        {requests === null ? (
          <Loading what="Loading requests" />
        ) : active.length === 0 ? (
          <p className="px-4 py-5 text-[13.5px] text-[color:var(--text-tertiary)]">No open sub requests.</p>
        ) : (
          <ul className="divide-y divide-surface-4">
            {active.map((q) => {
              const info = describe(q);
              const d = rotation.dates.find((x) => x.set_date === info.day);
              return (
                <li key={q.id} className="space-y-2.5 px-4 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                        {d && <ColourDot colour={d.colour} />}
                        {info.position ? positionLabel(info.position) : "Position"} · {fmtDay(info.day)}
                      </p>
                      <p className="mt-0.5 text-[13px] text-[color:var(--text-tertiary)]">
                        {info.person ? `${info.person} can't make it` : "Needs a sub"}
                        {q.claimed_by_name ? ` · ${q.claimed_by_name} is covering` : ""}
                      </p>
                    </div>
                    <StatusPill tone={q.status === "open" ? "warn" : "good"}>{STATUS_TEXT[q.status]}</StatusPill>
                  </div>
                  {q.reason && <p className="border-l-2 border-yellow pl-2.5 text-[13px] text-[color:var(--text-secondary)]">{q.reason}</p>}
                  {claiming === q.id ? (
                    <div className="space-y-2.5">
                      <Field label="Who is covering?" htmlFor={`ps-claim-${q.id}`}>
                        <select
                          id={`ps-claim-${q.id}`}
                          value={claimPerson}
                          onChange={(e) => setClaimPerson(e.target.value)}
                          className="min-h-11 w-full"
                        >
                          <option value="">Choose someone</option>
                          {claimList.map((c) => (
                            <option key={c.person_id} value={c.person_id}>
                              {c.display_name}
                              {c.training ? " · Training" : ""}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <div className="grid grid-cols-2 gap-2.5">
                        <Btn tone="quiet" onClick={() => setClaiming(null)}>
                          Cancel
                        </Btn>
                        <Btn onClick={() => void claim(q)} disabled={!claimPerson || busy === q.id}>
                          Claim
                        </Btn>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      {q.status === "open" ? (
                        <Btn tone="outline" onClick={() => void startClaim(q)}>
                          Claim
                        </Btn>
                      ) : (
                        <Btn tone="outline" onClick={() => void resolve(q, "filled")} disabled={busy === q.id}>
                          Mark filled
                        </Btn>
                      )}
                      <Btn tone="quiet" onClick={() => void resolve(q, "cancelled")} disabled={busy === q.id}>
                        Cancel request
                      </Btn>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {requests && requests.length > active.length && (
          <p className="border-t border-surface-4 px-4 py-2.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
            {plural(requests.length - active.length, "closed request")}
          </p>
        )}
      </Panel>
    </div>
  );
}
