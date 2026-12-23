"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BURN_SLOT_MINUTE_OPTIONS,
  MAX_BURN_NOTES_LENGTH,
  PRAYER_BURN_STATUSES,
  burnStatusLabel,
  canEditBurnSlotNotes,
  validateCreateBurnInput,
  type BurnSlotRole,
  type PrayerBurnDto,
  type PrayerBurnSlotDto,
  type PrayerBurnStatus,
} from "@/lib/prayer-worship/wave4-types";
import {
  claimOrReleaseBurnSlot,
  createPrayerBurn,
  fetchPrayerBurnDetail,
  fetchPrayerBurns,
  updateBurnSlotNotes,
  updatePrayerBurnStatus,
} from "@/lib/prayer-worship/wave4-api";

interface PrayerBurnPanelProps {
  viewerId: string;
  isStaff?: boolean;
  /** Optional preloaded state for server rendering or tests. */
  initialBurns?: PrayerBurnDto[];
  initialSelectedBurn?: PrayerBurnDto | null;
  initialSlots?: PrayerBurnSlotDto[];
  initialCanManage?: boolean;
}

function formatDayHeading(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Watch schedule";
  return d.toLocaleDateString("en-ZA", {
    weekday: "long",
    day: "numeric",
    month: "short",
  });
}

function formatTimeRange(startsAt: string, endsAt: string): string {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return "";
  const opts: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hour12: false };
  return `${s.toLocaleTimeString("en-ZA", opts)} – ${e.toLocaleTimeString("en-ZA", opts)}`;
}

function formatDateSpan(startsAt: string, endsAt: string): string {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return "";
  const dOpts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
  return `${s.toLocaleDateString("en-ZA", dOpts)} – ${e.toLocaleDateString("en-ZA", dOpts)}`;
}

function statusPillClass(status: PrayerBurnStatus): string {
  switch (status) {
    case "live":
      return "border-emerald-700/30 bg-emerald-50 text-emerald-900";
    case "open":
      return "border-amber-700/30 bg-amber-50 text-amber-900";
    case "draft":
      return "border-border bg-bone text-[color:var(--text-secondary)]";
    case "completed":
      return "border-border bg-white text-[color:var(--text-secondary)]";
    case "cancelled":
      return "border-rose-700/30 bg-rose-50 text-rose-900";
  }
}

export default function PrayerBurnPanel({
  viewerId,
  isStaff = false,
  initialBurns,
  initialSelectedBurn,
  initialSlots,
  initialCanManage,
}: PrayerBurnPanelProps) {
  const [burns, setBurns] = useState<PrayerBurnDto[]>(initialBurns ?? []);
  const [canManage, setCanManage] = useState<boolean>(initialCanManage ?? isStaff);
  const [selectedBurnId, setSelectedBurnId] = useState<string | null>(
    initialSelectedBurn?.id ?? initialBurns?.[0]?.id ?? null
  );
  const [selectedBurn, setSelectedBurn] = useState<PrayerBurnDto | null>(
    initialSelectedBurn ?? initialBurns?.[0] ?? null
  );
  const [slots, setSlots] = useState<PrayerBurnSlotDto[]>(initialSlots ?? []);
  const [loadingList, setLoadingList] = useState<boolean>(initialBurns === undefined);
  const [loadingSlots, setLoadingSlots] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [preMigration, setPreMigration] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busySlotKey, setBusySlotKey] = useState<string | null>(null);
  const [slotFilter, setSlotFilter] = useState<"all" | "open" | "mine">("all");

  // Manager-only create burn form state
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [slotMinutes, setSlotMinutes] = useState<number>(60);
  const [status, setStatus] = useState<PrayerBurnStatus>("open");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Manager-only slot notes editor state
  const [editingNoteSlotId, setEditingNoteSlotId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<string>("");
  const [savingNote, setSavingNote] = useState(false);

  const loadBurnDetail = useCallback(async (burnId: string) => {
    setLoadingSlots(true);
    setError(null);
    const res = await fetchPrayerBurnDetail(burnId);
    setLoadingSlots(false);
    if (!res.ok) {
      setError(res.error.message);
      setPreMigration(res.error.isPreMigration);
      return;
    }
    setCanManage(res.data.canManage);
    setSelectedBurn(res.data.burn);
    setSlots(res.data.slots);
  }, []);

  const loadBurns = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    setPreMigration(false);
    const res = await fetchPrayerBurns();
    setLoadingList(false);
    if (!res.ok) {
      setError(res.error.message);
      setPreMigration(res.error.isPreMigration);
      return;
    }
    setCanManage(res.data.canManage);
    setBurns(res.data.burns);
    const first = res.data.burns.find((b) => b.status === "live" || b.status === "open") ?? res.data.burns[0] ?? null;
    if (first) {
      setSelectedBurnId(first.id);
      setSelectedBurn(first);
      void loadBurnDetail(first.id);
    } else {
      setSelectedBurnId(null);
      setSelectedBurn(null);
      setSlots([]);
    }
  }, [loadBurnDetail]);

  useEffect(() => {
    if (initialBurns === undefined) {
      void loadBurns();
    }
  }, [initialBurns, loadBurns]);

  const handleSelectBurn = (burn: PrayerBurnDto) => {
    setSelectedBurnId(burn.id);
    setSelectedBurn(burn);
    setNotice(null);
    setEditingNoteSlotId(null);
    void loadBurnDetail(burn.id);
  };

  const handleClaimToggle = async (slot: PrayerBurnSlotDto, role: BurnSlotRole) => {
    if (!selectedBurnId) return;
    const isMine = role === "worship_leader" ? slot.worshipLeaderId === viewerId : slot.intercessorId === viewerId;
    const action = isMine ? "release" : "claim";
    const key = `${slot.id}:${role}`;
    setBusySlotKey(key);
    setError(null);
    setNotice(null);

    const res = await claimOrReleaseBurnSlot(selectedBurnId, slot.id, { role, action });
    setBusySlotKey(null);
    if (!res.ok) {
      setError(res.error.message);
      if (res.error.status === 409) {
        void loadBurnDetail(selectedBurnId);
      }
      return;
    }
    setSlots((prev) => prev.map((s) => (s.id === slot.id ? res.data.slot : s)));
    setNotice(
      action === "claim"
        ? `Signed you up as ${role === "worship_leader" ? "Worship Leader" : "Intercessor"} for ${formatTimeRange(slot.startsAt, slot.endsAt)}.`
        : `Released your ${role === "worship_leader" ? "Worship Leader" : "Intercessor"} seat.`
    );
  };

  const handleCreateBurn = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const startIso = startsAt ? new Date(startsAt).toISOString() : "";
    const endIso = endsAt ? new Date(endsAt).toISOString() : "";
    const check = validateCreateBurnInput({
      title,
      startsAt: startIso,
      endsAt: endIso,
      slotMinutes,
      status,
    });
    if (!check.ok) {
      setFormError(check.error);
      return;
    }
    setCreating(true);
    const res = await createPrayerBurn({
      title: title.trim(),
      startsAt: startIso,
      endsAt: endIso,
      slotMinutes,
      status,
    });
    setCreating(false);
    if (!res.ok) {
      setFormError(res.error.message);
      return;
    }
    setShowCreate(false);
    setTitle("");
    setStartsAt("");
    setEndsAt("");
    setSlotMinutes(60);
    setStatus("open");
    setBurns((prev) => [res.data.burn, ...prev]);
    setSelectedBurnId(res.data.burn.id);
    setSelectedBurn(res.data.burn);
    setSlots(res.data.slots);
    setNotice(`Created "${res.data.burn.title}" with ${res.data.slots.length} watch slots.`);
  };

  const handleStatusChange = async (nextStatus: PrayerBurnStatus) => {
    if (!selectedBurn) return;
    setError(null);
    const res = await updatePrayerBurnStatus(selectedBurn.id, nextStatus);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setSelectedBurn(res.data.burn);
    setBurns((prev) => prev.map((b) => (b.id === res.data.burn.id ? res.data.burn : b)));
    setNotice(`Updated burn status to ${burnStatusLabel(nextStatus)}.`);
  };

  const handleSaveSlotNote = async (slotId: string) => {
    if (!selectedBurnId || !canEditBurnSlotNotes(canManage)) return;
    setSavingNote(true);
    setError(null);
    const res = await updateBurnSlotNotes(selectedBurnId, slotId, noteDraft);
    setSavingNote(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setSlots((prev) => prev.map((s) => (s.id === slotId ? res.data.slot : s)));
    setEditingNoteSlotId(null);
    setNoteDraft("");
    setNotice("Watch slot note saved.");
  };

  const filteredSlots = useMemo(() => {
    return slots.filter((slot) => {
      if (slotFilter === "open") return !slot.worshipLeaderId || !slot.intercessorId;
      if (slotFilter === "mine") return slot.worshipLeaderId === viewerId || slot.intercessorId === viewerId;
      return true;
    });
  }, [slots, slotFilter, viewerId]);

  const groupedByDay = useMemo(() => {
    const map = new Map<string, PrayerBurnSlotDto[]>();
    for (const slot of filteredSlots) {
      const key = formatDayHeading(slot.startsAt);
      const list = map.get(key) ?? [];
      list.push(slot);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [filteredSlots]);

  const totalSlots = slots.length;
  const filledBoth = slots.filter((s) => s.worshipLeaderId && s.intercessorId).length;
  const openCount = slots.filter((s) => !s.worshipLeaderId || !s.intercessorId).length;
  const myCount = slots.filter((s) => s.worshipLeaderId === viewerId || s.intercessorId === viewerId).length;
  const canEditNotes = canEditBurnSlotNotes(canManage);
  const burnAcceptsClaims = selectedBurn ? selectedBurn.status === "open" || selectedBurn.status === "live" : false;

  if (loadingList) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-20 animate-pulse border border-border bg-bone" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="h-36 animate-pulse border border-border bg-bone" />
          <div className="h-36 animate-pulse border border-border bg-bone" />
        </div>
      </div>
    );
  }

  if (preMigration) {
    return (
      <section className="border border-border bg-bone p-5">
        <h2 className="text-base font-semibold text-ink">Prayer burns are getting ready</h2>
        <p className="mt-1.5 max-w-prose text-sm text-[color:var(--text-secondary)]">
          {error ?? "Prayer burns aren't set up yet. Check back soon to claim 24/7 watch slots."}
        </p>
      </section>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-ink">24/7 Prayer Burns</h2>
          <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
            Each watch has two seats: a Worship Leader and an Intercessor. Tap any open seat below to claim it in one step.
          </p>
        </div>
        {canManage ? (
          <button
            type="button"
            onClick={() => {
              setShowCreate((v) => !v);
              setFormError(null);
            }}
            className="inline-flex min-h-11 shrink-0 items-center justify-center border border-ink bg-ink px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-white hover:opacity-90"
          >
            {showCreate ? "Close form" : "New prayer burn"}
          </button>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="border border-rose-700/30 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="border border-emerald-700/30 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      ) : null}

      {showCreate && canManage ? (
        <form onSubmit={handleCreateBurn} className="space-y-4 border border-border bg-bone p-4 sm:p-5">
          <div>
            <h3 className="text-base font-semibold text-ink">Create a prayer burn</h3>
            <p className="mt-0.5 text-sm text-[color:var(--text-secondary)]">
              Watch slots are generated automatically in 15-minute increments between your start and end times.
            </p>
          </div>
          {formError ? (
            <p role="alert" className="border border-rose-700/30 bg-rose-50 px-3 py-2 text-sm text-rose-900">
              {formError}
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">Burn title</span>
              <input
                type="text"
                required
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. 48-Hour Easter Prayer Burn"
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">Starts</span>
              <input
                type="datetime-local"
                required
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">Ends</span>
              <input
                type="datetime-local"
                required
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">
                Slot length (15-min increments)
              </span>
              <select
                value={slotMinutes}
                onChange={(e) => setSlotMinutes(Number(e.target.value))}
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              >
                {BURN_SLOT_MINUTE_OPTIONS.map((mins) => (
                  <option key={mins} value={mins}>
                    {mins} minutes
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold uppercase tracking-[0.08em] text-ink">Initial status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PrayerBurnStatus)}
                className="mt-1.5 min-h-11 w-full border border-border bg-white px-3 py-2 text-sm text-ink"
              >
                {PRAYER_BURN_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {burnStatusLabel(s)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={creating}
              className="inline-flex min-h-11 items-center justify-center border border-ink bg-ink px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-white disabled:opacity-50"
            >
              {creating ? "Creating..." : "Create burn & generate slots"}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="inline-flex min-h-11 items-center justify-center border border-border bg-white px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-ink"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {burns.length === 0 ? (
        <section className="border border-border bg-bone p-5">
          <h3 className="text-base font-semibold text-ink">No prayer burns scheduled yet</h3>
          <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
            When the Prayer Room team opens a 24/7 prayer burn, you&apos;ll see all available watch slots here.
          </p>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Prayer burns">
            {burns.map((burn) => {
              const active = burn.id === selectedBurnId;
              return (
                <button
                  key={burn.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectBurn(burn)}
                  className={`min-h-11 min-w-0 max-w-full border px-3.5 py-2 text-left transition-colors ${
                    active ? "border-ink bg-ink text-white" : "border-border bg-white text-ink hover:bg-bone"
                  }`}
                >
                  <span className="block truncate text-sm font-medium">{burn.title}</span>
                  <span className={`block text-xs ${active ? "text-white/80" : "text-[color:var(--text-secondary)]"}`}>
                    {formatDateSpan(burn.startsAt, burn.endsAt)} · {burnStatusLabel(burn.status)}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedBurn ? (
            <div className="space-y-4">
              <div className="border border-border bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-ink">{selectedBurn.title}</h3>
                      <span
                        className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium ${statusPillClass(
                          selectedBurn.status
                        )}`}
                      >
                        {burnStatusLabel(selectedBurn.status)}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
                      {formatDateSpan(selectedBurn.startsAt, selectedBurn.endsAt)} · {selectedBurn.slotMinutes}-minute watches
                    </p>
                  </div>

                  {canManage ? (
                    <label className="flex min-w-0 flex-col gap-1">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-secondary)]">
                        Burn status
                      </span>
                      <select
                        aria-label="Burn status"
                        value={selectedBurn.status}
                        onChange={(e) => void handleStatusChange(e.target.value as PrayerBurnStatus)}
                        className="min-h-11 border border-border bg-bone px-3 py-2 text-sm text-ink"
                      >
                        {PRAYER_BURN_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {burnStatusLabel(s)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border pt-3 text-center sm:text-left">
                  <div>
                    <p className="text-xs text-[color:var(--text-secondary)]">Fully covered</p>
                    <p className="text-base font-semibold text-ink">
                      {filledBoth} / {totalSlots}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[color:var(--text-secondary)]">Open watches</p>
                    <p className="text-base font-semibold text-ink">{openCount}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[color:var(--text-secondary)]">Your watches</p>
                    <p className="text-base font-semibold text-ink">{myCount}</p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { key: "all", label: `All watches (${totalSlots})` },
                    { key: "open", label: `Needs coverage (${openCount})` },
                    { key: "mine", label: `My watches (${myCount})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setSlotFilter(f.key)}
                    className={`min-h-11 border px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] ${
                      slotFilter === f.key
                        ? "border-ink bg-ink text-white"
                        : "border-border bg-white text-ink hover:bg-bone"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {loadingSlots ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-busy="true">
                  <div className="h-36 animate-pulse border border-border bg-bone" />
                  <div className="h-36 animate-pulse border border-border bg-bone" />
                </div>
              ) : groupedByDay.length === 0 ? (
                <div className="border border-border bg-bone p-5 text-sm text-[color:var(--text-secondary)]">
                  No watch slots match this filter.
                </div>
              ) : (
                <div className="space-y-6">
                  {groupedByDay.map(([dayLabel, daySlots]) => (
                    <section key={dayLabel} className="space-y-3">
                      <h4 className="text-xs font-semibold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                        {dayLabel}
                      </h4>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {daySlots.map((slot) => {
                          const worshipIsMine = slot.worshipLeaderId === viewerId;
                          const intercessorIsMine = slot.intercessorId === viewerId;
                          const worshipBusy = busySlotKey === `${slot.id}:worship_leader`;
                          const intercessorBusy = busySlotKey === `${slot.id}:intercessor`;
                          const isEditingNote = editingNoteSlotId === slot.id;

                          return (
                            <article key={slot.id} className="min-w-0 border border-border bg-white p-4">
                              <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
                                <span className="font-mono text-sm font-semibold text-ink">
                                  {formatTimeRange(slot.startsAt, slot.endsAt)}
                                </span>
                                <span className="text-xs text-[color:var(--text-secondary)]">
                                  {slot.worshipLeaderId && slot.intercessorId ? "Covered" : "Open seat"}
                                </span>
                              </div>

                              <div className="mt-3 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-secondary)]">
                                      Worship Leader
                                    </p>
                                    <p className="truncate text-sm text-ink">
                                      {slot.worshipLeaderName ?? (slot.worshipLeaderId ? "Claimed" : "Open seat")}
                                    </p>
                                  </div>
                                  {burnAcceptsClaims && (!slot.worshipLeaderId || worshipIsMine) ? (
                                    <button
                                      type="button"
                                      disabled={worshipBusy}
                                      onClick={() => void handleClaimToggle(slot, "worship_leader")}
                                      className={`inline-flex min-h-11 shrink-0 items-center justify-center border px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] disabled:opacity-50 ${
                                        worshipIsMine
                                          ? "border-border bg-bone text-ink hover:bg-white"
                                          : "border-ink bg-ink text-white hover:opacity-90"
                                      }`}
                                    >
                                      {worshipBusy ? "Saving..." : worshipIsMine ? "Release" : "Claim"}
                                    </button>
                                  ) : null}
                                </div>

                                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-secondary)]">
                                      Intercessor
                                    </p>
                                    <p className="truncate text-sm text-ink">
                                      {slot.intercessorName ?? (slot.intercessorId ? "Claimed" : "Open seat")}
                                    </p>
                                  </div>
                                  {burnAcceptsClaims && (!slot.intercessorId || intercessorIsMine) ? (
                                    <button
                                      type="button"
                                      disabled={intercessorBusy}
                                      onClick={() => void handleClaimToggle(slot, "intercessor")}
                                      className={`inline-flex min-h-11 shrink-0 items-center justify-center border px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] disabled:opacity-50 ${
                                        intercessorIsMine
                                          ? "border-border bg-bone text-ink hover:bg-white"
                                          : "border-ink bg-ink text-white hover:opacity-90"
                                      }`}
                                    >
                                      {intercessorBusy ? "Saving..." : intercessorIsMine ? "Release" : "Claim"}
                                    </button>
                                  ) : null}
                                </div>
                              </div>

                              {slot.notes || canEditNotes ? (
                                <div className="mt-3 border-t border-border/60 pt-2.5">
                                  {isEditingNote && canEditNotes ? (
                                    <div className="space-y-2">
                                      <label className="block">
                                        <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                                          Coordinator note ({noteDraft.length}/{MAX_BURN_NOTES_LENGTH})
                                        </span>
                                        <textarea
                                          rows={2}
                                          maxLength={MAX_BURN_NOTES_LENGTH}
                                          value={noteDraft}
                                          onChange={(e) => setNoteDraft(e.target.value)}
                                          className="mt-1 min-h-11 w-full border border-border bg-bone px-2.5 py-2 text-sm text-ink"
                                          placeholder="Focus, handover cue, or room note..."
                                        />
                                      </label>
                                      <div className="flex flex-wrap gap-2">
                                        <button
                                          type="button"
                                          disabled={savingNote}
                                          onClick={() => void handleSaveSlotNote(slot.id)}
                                          className="inline-flex min-h-11 items-center border border-ink bg-ink px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-white"
                                        >
                                          {savingNote ? "Saving..." : "Save note"}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingNoteSlotId(null);
                                            setNoteDraft("");
                                          }}
                                          className="inline-flex min-h-11 items-center border border-border bg-white px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="flex items-start justify-between gap-2">
                                      <p className="min-w-0 break-words text-xs text-[color:var(--text-secondary)]">
                                        {slot.notes ? `Note: ${slot.notes}` : "No coordinator note yet."}
                                      </p>
                                      {canEditNotes ? (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingNoteSlotId(slot.id);
                                            setNoteDraft(slot.notes ?? "");
                                          }}
                                          className="inline-flex min-h-11 shrink-0 items-center border border-border bg-bone px-3 py-2 text-xs font-medium text-ink hover:bg-white"
                                        >
                                          {slot.notes ? "Edit note" : "Add note"}
                                        </button>
                                      ) : null}
                                    </div>
                                  )}
                                </div>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
