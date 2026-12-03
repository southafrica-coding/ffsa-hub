"use client";

// Base map — the small forms (migration 464). Phone first: 44px targets.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { Msg, field, label, useSend } from "../ops-forms";

export type RoomOption = { id: string; code: string; group: string };

// ── "Match requests to rooms" ───────────────────────────────
export function LinkRoomsButton() {
  const { busy, error, done, send } = useSend();
  const [result, setResult] = useState<string | null>(null);
  return (
    <div>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setResult(null);
          const r = await send("/api/operations/rooms/link", "POST", {});
          if (r) {
            setResult(
              r.linked
                ? `${r.linked} matched to a room.${r.left ? ` ${r.left} weren't clear: pick their room on the request's page.` : ""}`
                : r.left
                  ? `None were clear enough to match. Pick their room on the request's page.`
                  : "Nothing to match."
            );
          }
        }}
      >
        {busy ? "Matching…" : "Match to rooms"}
      </Button>
      {result && <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">{result}</p>}
      <Msg error={error} done={done} />
    </div>
  );
}

// ── Which room an item is in (the item's page) ──────────────
export function RoomPicker({ itemId, roomId, rooms }: { itemId: string; roomId: string | null; rooms: RoomOption[] }) {
  const { busy, error, done, send } = useSend();
  const [value, setValue] = useState(roomId ?? "");
  const groups = [...new Set(rooms.map((r) => r.group))];
  return (
    <form
      className="grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        await send(`/api/operations/items/${itemId}/room`, "PATCH", { room_id: value || null }, "Saved.");
      }}
    >
      <label>
        <span className={label}>Room on the base map</span>
        <select className={field} value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">Somewhere else</option>
          {groups.map((g) => (
            <optgroup key={g} label={g}>
              {rooms
                .filter((r) => r.group === g)
                .map((r) => (
                  <option key={r.id} value={r.id}>{r.code}</option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div>
        <Button type="submit" variant="outline" disabled={busy || value === (roomId ?? "")}>{busy ? "Saving…" : "Save room"}</Button>
      </div>
      <Msg error={error} done={done} />
    </form>
  );
}

// ── "Something needs fixing" on a room's page ───────────────
export function NeedsFixingForm({ roomId, roomCode }: { roomId: string; roomCode: string }) {
  const { busy, error, done, send } = useSend();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");

  if (!open) return <Button onClick={() => setOpen(true)}>Something needs fixing</Button>;
  return (
    <form
      className="grid gap-3 border border-ink bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await send("/api/operations/items", "POST", { area: "maintenance", title, details, room_id: roomId }, "Added. It's on the maintenance list.");
        if (r) {
          setTitle("");
          setDetails("");
          setOpen(false);
        }
      }}
    >
      <label>
        <span className={label}>What needs fixing in {roomCode}</span>
        <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={200} autoFocus />
      </label>
      <label>
        <span className={label}>Details (optional)</span>
        <textarea className={cn(field, "min-h-20")} value={details} onChange={(e) => setDetails(e.target.value)} maxLength={4000} />
      </label>
      <p className="text-[13px] text-[color:var(--text-tertiary)]">
        It goes on the maintenance list like a request from Slack, and the Hub sets how urgent it is.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Add"}</Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <Msg error={error} done={done} />
    </form>
  );
}

// ── Print / save as PDF (the report) ────────────────────────
export function PrintButton() {
  return (
    <Button type="button" onClick={() => window.print()}>
      Print or save as PDF
    </Button>
  );
}
