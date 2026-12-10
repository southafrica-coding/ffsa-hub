"use client";

import { useId, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { InterestClient } from "@/lib/interest/client";
import { interestErrorCopy } from "@/lib/interest/errors";
import { ActionButton, FieldError, FieldHint, FieldLabel, Panel } from "./ui";

export type LabelOption = { id: string; name: string; color: string | null };

const MAX_SHOWN = 40;

/** Step 1: pick the label everyone on this page gets, or create a new one. */
export function LabelStep({
  labels,
  selectedId,
  onSelect,
  canCreate,
  client,
  onCreated,
}: {
  labels: LabelOption[];
  selectedId: string;
  onSelect: (id: string) => void;
  canCreate: boolean;
  client: InterestClient;
  onCreated: (l: LabelOption) => void;
}) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [createHidden, setCreateHidden] = useState(false);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? labels.filter((l) => l.name.toLowerCase().includes(s)) : labels;
    const sel = labels.find((l) => l.id === selectedId);
    const top = list.slice(0, MAX_SHOWN);
    return sel && !top.some((l) => l.id === sel.id) ? [sel, ...top] : top;
  }, [labels, q, selectedId]);

  async function create() {
    const n = name.trim();
    if (!n) return setErr("Type a name for the new label.");
    const existing = labels.find((l) => l.name.toLowerCase() === n.toLowerCase());
    if (existing) {
      onSelect(existing.id);
      setName("");
      return setErr(null);
    }
    setBusy(true);
    setErr(null);
    const res = await client.createLabel(n);
    setBusy(false);
    if (res.ok) {
      onCreated({ id: res.data.id, name: res.data.name, color: null });
      onSelect(res.data.id);
      setName("");
      return;
    }
    if (res.error.kind === "forbidden") setCreateHidden(true);
    setErr(interestErrorCopy(res.error, "label_create"));
  }

  return (
    <div className="space-y-5">
      <Panel title="Step 1 · Pick or create a label">
        <div className="space-y-3 p-4">
          <p className="text-[13px] leading-snug text-[color:var(--text-secondary)]">
            Everyone who signs up on this page is listed under this label, so you can message them later.
          </p>
          <div>
            <FieldLabel htmlFor={`${uid}-q`}>Search labels</FieldLabel>
            <input id={`${uid}-q`} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Send Night" className="min-h-11 w-full" />
          </div>
          <div role="radiogroup" aria-label="Labels" className="space-y-1.5">
            {filtered.length === 0 && <p className="px-1 py-3 text-[13px] text-[color:var(--text-tertiary)]">No labels match “{q}”.</p>}
            {filtered.map((l) => {
              const on = l.id === selectedId;
              return (
                <button key={l.id} type="button" role="radio" aria-checked={on} onClick={() => onSelect(l.id)}
                  className={cn("flex min-h-12 w-full items-center gap-3 border px-3 py-2 text-left normal-case tracking-normal", on ? "border-ink bg-bone" : "border-rule-strong bg-white hover:border-ink")}
                  style={{ fontFamily: "inherit", fontWeight: 500 }}>
                  <span aria-hidden className={cn("flex h-5 w-5 shrink-0 items-center justify-center border", on ? "border-ink bg-ink" : "border-rule-strong bg-white")}>
                    {on && <span className="h-2 w-2 bg-yellow" />}
                  </span>
                  <span aria-hidden className="h-2.5 w-2.5 shrink-0" style={{ background: l.color || "var(--rule-strong)" }} />
                  <span className="min-w-0 flex-1 break-words text-[14px] text-ink">{l.name}</span>
                </button>
              );
            })}
            {labels.length > MAX_SHOWN && !q && <FieldHint>Showing {MAX_SHOWN} of {labels.length}. Search to find others.</FieldHint>}
          </div>
        </div>
      </Panel>

      {canCreate && !createHidden && (
        <Panel title="Or create a new label">
          <div className="p-4">
            <FieldLabel htmlFor={`${uid}-new`}>New label name</FieldLabel>
            <div className="flex gap-2">
              <input id={`${uid}-new`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Send Night Durban 2026 Interest" className="min-h-11 min-w-0 flex-1"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void create(); } }} />
              <ActionButton tone="outline" onClick={create} disabled={busy} aria-label="Create label">
                <Plus className="h-3.5 w-3.5" aria-hidden /> {busy ? "…" : "Create"}
              </ActionButton>
            </div>
            <FieldError>{err}</FieldError>
          </div>
        </Panel>
      )}
      {(!canCreate || createHidden) && err && <FieldError>{err}</FieldError>}
    </div>
  );
}
