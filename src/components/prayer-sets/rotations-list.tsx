"use client";

/** Rotations: list, create, and edit settings (GET / POST / PATCH /api/prayer-sets/rotations). */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { StatusPill } from "@/components/ffsa";
import { call, errorText, fetchRotation, listOf, toRotation, type ApiError } from "./api";
import { STATUS_LABEL, STATUS_TONE, fmtRange, fmtWhen, plural } from "./format";
import { Btn, ColourDot, Empty, Loading, Notice, Panel, Tag } from "./ui";
import { RotationEditor } from "./rotation-editor";
import type { Rotation } from "./types";

export function RotationsList() {
  const [rotations, setRotations] = useState<Rotation[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [editing, setEditing] = useState<Rotation | "new" | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  // The list carries a date count, not the dates; settings need the dates.
  async function openSettings(r: Rotation) {
    setOpening(r.id);
    const full = await fetchRotation(r.id);
    setOpening(null);
    if (full.ok && full.data) setEditing(full.data);
    else setError(full.ok ? { code: "http_404", status: 404 } : full.error);
  }

  const load = useCallback(async () => {
    const r = await call("/api/prayer-sets/rotations");
    if (r.ok) {
      setRotations(
        listOf(r.data, "rotations")
          .map(toRotation)
          .filter((x): x is Rotation => !!x)
          .sort((a, b) => b.start_date.localeCompare(a.start_date))
      );
      setError(null);
    } else {
      setError(r.error);
      setRotations((x) => x ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <p className="max-w-[560px] text-[14px] leading-[1.55] text-[color:var(--text-secondary)]">
          A rotation is one run of Blue and Red weeks. Open its form, build the teams, then hand the final version to
          Jaden&rsquo;s AI.
        </p>
        <Btn onClick={() => setEditing("new")} className="w-full md:w-auto">
          New rotation
        </Btn>
      </div>

      {flash && <Notice tone="ok">{flash}</Notice>}
      {error && <Notice tone="error">{errorText(error, "rotations")}</Notice>}

      <Panel title="Rotations" meta={rotations ? plural(rotations.length, "rotation") : undefined}>
        {rotations === null ? (
          <Loading what="Loading rotations" />
        ) : rotations.length === 0 ? (
          <div className="p-4 md:p-5">
            <Empty title="No rotations yet">Create one with its dates, Blue/Red weeks and form window.</Empty>
          </div>
        ) : (
          <ul className="divide-y divide-surface-4">
            {rotations.map((r) => {
              return (
                <li key={r.id} className="space-y-3 px-4 py-4 md:px-5">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-display text-[20px] font-black uppercase leading-[1.05] text-ink [overflow-wrap:anywhere]">
                        {r.name}
                      </p>
                      <p className="mt-1 text-[13px] text-[color:var(--text-tertiary)]">{fmtRange(r.start_date, r.end_date)}</p>
                    </div>
                    <StatusPill tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</StatusPill>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-[color:var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1.5">
                      <ColourDot colour={r.week1_colour} /> Week 1 {r.week1_colour === "blue" ? "Blue" : "Red"}
                    </span>
                    <span>{plural(r.date_count, "set date")}</span>
                    {r.form_closes_at && <span>Form closes {fmtWhen(r.form_closes_at)}</span>}
                    {r.gate_enabled ? <Tag tone="warn">Form required</Tag> : <Tag>Form optional</Tag>}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 md:flex md:justify-end">
                    <Btn tone="outline" onClick={() => void openSettings(r)} disabled={opening === r.id}>
                      {opening === r.id ? "Opening…" : "Settings"}
                    </Btn>
                    <Link
                      href={`/prayer-room/scheduling/${r.id}`}
                      className="inline-flex min-h-11 items-center justify-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white hover:bg-[var(--ink-bg-hover)] hover:text-white"
                    >
                      Open →
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <RotationEditor
        rotation={editing}
        onClose={() => setEditing(null)}
        onSaved={(msg) => {
          setEditing(null);
          setFlash(msg);
          void load();
        }}
      />
    </div>
  );
}
