"use client";

// Who lives in a room, who's in charge, and messaging a room (migration
// 465). Operations team and Hospitality. Phone first: 44px targets.

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { Msg, field, label, useSend } from "../ops-forms";

export type Person = { id: string; name: string; slack: boolean };
export type Living = { id: string; name: string; role: string; from_on: string | null; to_on: string | null; source: string; slack: boolean; current: boolean };
export type Target = { name: string; why: string; slack: boolean };

const dateWords = (d: string | null) =>
  d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null;

// ── Living here ─────────────────────────────────────────────
export function LivingHere({ roomId, isKitchen, people, hub }: { roomId: string; isKitchen: boolean; people: Living[]; hub: Person[] }) {
  return (
    <div>
      {people.length === 0 ? (
        <p className="px-5 py-5 text-[14px] text-[color:var(--text-tertiary)] md:px-8">
          {isKitchen ? "No kitchen parents listed yet." : "Nobody is listed in this room yet."}
        </p>
      ) : (
        <ul className="divide-y divide-rule">
          {people.map((p) => (
            <PersonRow key={p.id} p={p} />
          ))}
        </ul>
      )}
      <div className="border-t border-rule px-5 py-4 md:px-8">
        <AddPerson roomId={roomId} isKitchen={isKitchen} hub={hub} />
      </div>
    </div>
  );
}

function PersonRow({ p }: { p: Living }) {
  const { busy, error, send } = useSend();
  const [editing, setEditing] = useState(false);
  const [from, setFrom] = useState(p.from_on ?? "");
  const [to, setTo] = useState(p.to_on ?? "");
  const when = [p.from_on && `from ${dateWords(p.from_on)}`, p.to_on && `until ${dateWords(p.to_on)}`].filter(Boolean).join(" ");
  return (
    <li className={cn("px-5 py-3 md:px-8", !p.current && "opacity-60")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 text-[15px] font-semibold text-ink">{p.name}</span>
        <span className="font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
          {[p.role === "kitchen_parent" ? "Kitchen parent" : null, p.slack ? null : "Not on Slack", p.source === "mastersheet" ? "From the Mastersheet" : "Added in the Hub", !p.current ? "Not living here now" : null]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {when && <div className="text-[13px] text-[color:var(--text-secondary)]">{when}</div>}
      {editing ? (
        <form
          className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await send(`/api/operations/rooms/people/${p.id}`, "PATCH", { from_on: from || null, to_on: to || null })) setEditing(false);
          }}
        >
          <label>
            <span className={label}>Moved in</span>
            <input className={field} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            <span className={label}>Leaving</span>
            <input className={field} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <Button type="submit" variant="outline" disabled={busy}>Save</Button>
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="mt-1 flex flex-wrap gap-2">
          <button type="button" className="min-h-11 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink underline" onClick={() => setEditing(true)}>
            Dates
          </button>
          <button
            type="button"
            className="min-h-11 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-destructive underline"
            disabled={busy}
            onClick={async () => {
              const again = p.source === "mastersheet" ? " They're in the Mastersheet, so the next update from it puts them back unless the sheet changes too." : "";
              if (window.confirm(`Take ${p.name} off this room?${again}`)) await send(`/api/operations/rooms/people/${p.id}`, "DELETE", {});
            }}
          >
            Not here any more
          </button>
        </div>
      )}
      <Msg error={error} done={null} />
    </li>
  );
}

function AddPerson({ roomId, isKitchen, hub }: { roomId: string; isKitchen: boolean; hub: Person[] }) {
  const { busy, error, done, send } = useSend();
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState("");
  const [role, setRole] = useState(isKitchen ? "kitchen_parent" : "resident");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const byName = useMemo(() => {
    const m = new Map<string, Person[]>();
    for (const p of hub) m.set(p.name.toLowerCase(), [...(m.get(p.name.toLowerCase()) ?? []), p]);
    return m;
  }, [hub]);
  const hits = byName.get(who.trim().toLowerCase()) ?? [];
  const match = hits.length === 1 ? hits[0] : null;

  if (!open) return <Button variant="outline" onClick={() => setOpen(true)}>{isKitchen ? "Add a kitchen parent" : "Add someone"}</Button>;
  return (
    <form
      className="grid gap-3 border border-ink bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await send(`/api/operations/rooms/${roomId}/people`, "POST", { user_id: match?.id ?? null, name: match?.name ?? who, role, from_on: from || null, to_on: to || null }, "Added.");
        if (r) {
          setWho("");
          setFrom("");
          setTo("");
          setOpen(false);
        }
      }}
    >
      <label>
        <span className={label}>Who</span>
        <input className={field} list={`hub-people-${roomId}`} value={who} onChange={(e) => setWho(e.target.value)} required maxLength={120} autoFocus placeholder="Start typing a name" />
        <datalist id={`hub-people-${roomId}`}>
          {hub.map((p) => (
            <option key={p.id} value={p.name} />
          ))}
        </datalist>
        <span className="mt-1 block text-[12px] text-[color:var(--text-tertiary)]">
          {!who.trim()
            ? "Pick their Hub account so a room message reaches them on Slack."
            : match
              ? match.slack
                ? "Linked to their Hub account and Slack."
                : "Linked to their Hub account, but their Slack isn't linked: messages will go to the person in charge instead."
              : hits.length > 1
                ? "Two Hub accounts have this name: they'll be listed by name only."
                : "No Hub account with this name: they'll be listed by name, and messages go to the person in charge instead."}
        </span>
      </label>
      {isKitchen && (
        <label>
          <span className={label}>As</span>
          <select className={field} value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="kitchen_parent">Kitchen parent</option>
            <option value="resident">Lives in this space</option>
          </select>
        </label>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
        <label>
          <span className={label}>Moved in (optional)</span>
          <input className={field} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span className={label}>Leaving (optional)</span>
          <input className={field} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <p className="text-[12px] text-[color:var(--text-tertiary)]">While the Housing Mastersheet is still used, add them there too: the next update from it wins.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Add"}</Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <Msg error={error} done={done} />
    </form>
  );
}

// ── Who's in charge ─────────────────────────────────────────
export function InChargePicker({ roomId, current, fallback, people }: { roomId: string; current: string | null; fallback: string | null; people: Person[] }) {
  const { busy, error, done, send } = useSend();
  const [value, setValue] = useState(current ?? "");
  return (
    <form
      className="grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        await send(`/api/operations/rooms/${roomId}`, "PATCH", { in_charge_user_id: value || null }, "Saved.");
      }}
    >
      <label>
        <span className={label}>Hospitality person in charge</span>
        <select className={field} value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">{fallback ? `The person over all buildings (${fallback})` : "The person over all buildings (not set)"}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>
      <div>
        <Button type="submit" variant="outline" disabled={busy || value === (current ?? "")}>{busy ? "Saving…" : "Save"}</Button>
      </div>
      <Msg error={error} done={done} />
    </form>
  );
}

// ── Message everyone in this room ───────────────────────────
const WHY: Record<string, string> = { resident: "lives here", kitchen_parent: "kitchen parent", kitchen_user: "eats here" };

export function RoomMessageForm({ roomId, roomCode, targets, inCharge }: { roomId: string; roomCode: string; targets: Target[]; inCharge: string | null }) {
  const { busy, error, send } = useSend();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [result, setResult] = useState<{ sent: string[]; unreached: string[]; told: string[] } | null>(null);
  const noSlack = targets.filter((t) => !t.slack);

  if (targets.length === 0) {
    return <p className="text-[13px] text-[color:var(--text-tertiary)]">Add who lives here to send them a message.</p>;
  }
  if (!open) {
    return (
      <div className="grid gap-2">
        <Button onClick={() => { setOpen(true); setResult(null); }}>Message everyone in {roomCode}</Button>
        {result && <SendResult r={result} />}
      </div>
    );
  }
  return (
    <form
      className="grid gap-3 border border-ink bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const who = targets.length === 1 ? targets[0].name : `${targets.length} people`;
        if (!window.confirm(`Send this to ${who} on Slack, each on their own?`)) return;
        const r = await send(`/api/operations/rooms/${roomId}/message`, "POST", { body });
        if (r) {
          setResult({ sent: r.sent, unreached: r.unreached, told: r.told });
          setBody("");
          setOpen(false);
        }
      }}
    >
      <label>
        <span className={label}>Message</span>
        <textarea className={cn(field, "min-h-32")} value={body} onChange={(e) => setBody(e.target.value)} required maxLength={3000} autoFocus />
      </label>
      <div>
        <div className={label}>Goes to, each on their own</div>
        <ul className="grid gap-1 text-[14px]">
          {targets.map((t) => (
            <li key={`${t.name}-${t.why}`} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-ink">{t.name}</span>
              <span className="text-[12px] text-[color:var(--text-tertiary)]">{WHY[t.why] ?? t.why}</span>
              {!t.slack && <span className="font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-amber">Not on Slack</span>}
            </li>
          ))}
        </ul>
        {noSlack.length > 0 && (
          <p className="mt-2 text-[12px] text-[color:var(--text-tertiary)]">
            Slack can&apos;t reach {noSlack.length === 1 ? "1 person" : `${noSlack.length} people`}: their visiting team&apos;s host and {inCharge ?? "the Hospitality person in charge"} get the message to pass on.
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !body.trim()}>{busy ? "Sending…" : "Send"}</Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <Msg error={error} done={null} />
    </form>
  );
}

function SendResult({ r }: { r: { sent: string[]; unreached: string[]; told: string[] } }) {
  return (
    <div className="border-l-2 border-yellow pl-3 text-[13px] text-[color:var(--text-secondary)]">
      <p>Sent to {r.sent.length === 1 ? "1 person" : `${r.sent.length} people`}.</p>
      {r.unreached.length > 0 && (
        <p className="font-semibold text-ink">Couldn&apos;t reach on Slack: {r.unreached.join(", ")}. Please tell them in person.</p>
      )}
      {r.told.length > 0 && <p>Also told, to pass it on: {r.told.join(", ")}.</p>}
    </div>
  );
}

// ── Update from the Housing Mastersheet ─────────────────────
type Plan = {
  people: number;
  add: { name: string; room: string; linked: boolean }[];
  move: { name: string; from: string; to: string }[];
  remove: { name: string; room: string }[];
  onlyInHub: { name: string; room: string }[];
  unknownRooms: { room: string; count: number }[];
  notLinked: number;
};

export function MastersheetImport() {
  const { busy, error, send } = useSend();
  const [csv, setCsv] = useState<string | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [applied, setApplied] = useState(false);
  const [open, setOpen] = useState(false);

  if (!open) return <Button variant="outline" onClick={() => setOpen(true)}>Update from Mastersheet</Button>;
  return (
    <div className="grid gap-3 border border-ink bg-white p-4">
      <p className="text-[13px] text-[color:var(--text-secondary)]">
        In the Housing Mastersheet, open the room assignments tab and choose File → Download → Comma-separated values (.csv). Choose that file here. You&apos;ll see what changes before anything is saved. The Mastersheet wins where it and the Hub disagree.
      </p>
      <input
        className={field}
        type="file"
        accept=".csv,text/csv"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          setPlan(null);
          setApplied(false);
          if (!f) return setCsv(null);
          const text = await f.text();
          setCsv(text);
          const r = await send("/api/operations/rooms/import", "POST", { csv: text, apply: false });
          if (r) setPlan(r);
        }}
      />
      {plan && (
        <div className="grid gap-2 text-[13px] text-ink">
          <p className="font-semibold">
            {applied ? "Saved." : "What will change:"} {plan.people} people in the sheet.
          </p>
          <Change title="Added" rows={plan.add.map((a) => `${a.name} → ${a.room}${a.linked ? "" : " (no Hub account found)"}`)} />
          <Change title="Moved" rows={plan.move.map((m) => `${m.name}: ${m.from} → ${m.to}`)} />
          <Change title="Taken off (not in the sheet any more)" rows={plan.remove.map((r) => `${r.name} (${r.room})`)} />
          <Change title="Only in the Hub (kept: add them to the sheet, or take them off here)" rows={plan.onlyInHub.map((r) => `${r.name} (${r.room})`)} />
          <Change title="Rooms the Hub doesn't know (skipped)" rows={plan.unknownRooms.map((u) => `${u.room} (${u.count})`)} />
          {plan.notLinked > 0 && <p className="text-[color:var(--text-tertiary)]">{plan.notLinked} people have no single Hub account with their name: they&apos;re listed by name, and Slack can&apos;t reach them.</p>}
          {!applied && plan.add.length + plan.move.length + plan.remove.length === 0 && <p className="text-[color:var(--text-tertiary)]">Nothing to change.</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {plan && !applied && plan.add.length + plan.move.length + plan.remove.length > 0 && (
          <Button
            disabled={busy || !csv}
            onClick={async () => {
              const r = await send("/api/operations/rooms/import", "POST", { csv, apply: true });
              if (r) {
                setPlan(r);
                setApplied(true);
              }
            }}
          >
            {busy ? "Saving…" : "Save these changes"}
          </Button>
        )}
        <Button variant="outline" onClick={() => { setOpen(false); setPlan(null); setCsv(null); }}>Close</Button>
      </div>
      <Msg error={error} done={null} />
    </div>
  );
}

function Change({ title, rows }: { title: string; rows: string[] }) {
  if (rows.length === 0) return null;
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">{title}: {rows.length}</summary>
      <ul className="max-h-64 overflow-y-auto pl-4 text-[color:var(--text-secondary)]">
        {rows.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
    </details>
  );
}

// ── The Hospitality person over all the base buildings (admins) ──
export function HospitalityLeadPicker({ current, people }: { current: string | null; people: Person[] }) {
  const { busy, error, done, send } = useSend();
  const [value, setValue] = useState(current ?? "");
  return (
    <form
      className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        await send("/api/operations/rooms/lead", "PATCH", { user_id: value || null }, "Saved.");
      }}
    >
      <label>
        <span className={label}>Hospitality, over all the base buildings</span>
        <select className={field} value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">Nobody yet</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="outline" disabled={busy || value === (current ?? "")}>Save</Button>
      <div className="sm:col-span-2"><Msg error={error} done={done} /></div>
    </form>
  );
}
