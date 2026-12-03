// Operations — the base map (migration 464). Buildings, rooms and spaces,
// what's open in each, and the buildings report. Pure: pages and routes
// fetch, these decide. docs/operations-plan.md, "Buildings & spaces".

import { isClosed, type OpsItem } from "./areas";
import { addDays, sastMidnight } from "./dates";
import { URGENCIES, normLocation } from "./maintenance";

export type Building = {
  id: string;
  code: string;
  name: string;
  colour: string | null;
  colour_hex: string | null;
  kitchen: string | null;
  sort_order: number;
};

export type Room = {
  id: string;
  building_id: string | null;
  code: string;
  kind: RoomKind;
  use: RoomUse | null;
  who_for: string | null;
  beds: number | null;
  kitchen: string | null;
  details: string | null;
  aliases: string[];
  sort_order: number;
  /** Hospitality person in charge of this space (465); else the one over all the base buildings. */
  in_charge_user_id?: string | null;
};

export const ROOM_KINDS = ["room", "kitchen", "laundry", "classroom", "office", "hall", "storage", "outside", "other"] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

export const ROOM_USES = {
  staff: "Staff",
  training: "Training schools",
  sbs: "SBS",
  outreach: "Outreach teams",
  guests: "Guests & speakers",
  storage: "Storage & hospitality",
  closed: "Not in use",
  other: "Office & music",
} as const;
export type RoomUse = keyof typeof ROOM_USES;
export const roomUseLabel = (u: string | null | undefined) => (u && u in ROOM_USES ? ROOM_USES[u as RoomUse] : null);

/** Items the map and the report count: anything given a room, plus all of Maintenance and Buildings & spaces. */
export const BASE_AREAS = ["maintenance", "buildings"] as const;
export const countsForBase = (i: Pick<OpsItem, "area" | "room_id">) =>
  !!i.room_id || (BASE_AREAS as readonly string[]).includes(i.area);

// ── Matching what people typed to a room ────────────────────

/** Every way a room can be written, normalised ("Room A7" → "a7"). */
export function roomKeys(room: Pick<Room, "code" | "aliases">): string[] {
  return [...new Set([room.code, ...(room.aliases ?? [])].map(normLocation).filter(Boolean))];
}

const ROOM_TOKEN = /(?:^|[^a-z0-9])([a-j])\s?-?\s?(\d{1,2})(?![0-9])/gi;

/**
 * The one room a typed location means, or null when it's unclear.
 *   1. It's exactly a room's code or alias ("Room f6", "OG kitchen").
 *   2. The room codes in it all point at one room ("F block (F7)" → F7;
 *      "H6 and H7" → none: two rooms).
 *   3. It starts with a space's name ("Og kitchen probably the whole
 *      building" → OG Kitchen); the longest name wins, so "OG Kitchen gate
 *      keypad" goes to the gate when the gate is a space of its own.
 */
export function matchRoom(location: string | null | undefined, rooms: Pick<Room, "id" | "code" | "aliases">[]): string | null {
  const norm = normLocation(location);
  if (!norm) return null;
  const byKey = new Map<string, Set<string>>();
  for (const r of rooms) for (const k of roomKeys(r)) byKey.set(k, (byKey.get(k) ?? new Set()).add(r.id));
  const only = (s: Set<string> | undefined) => (s && s.size === 1 ? [...s][0] : null);

  const exact = only(byKey.get(norm));
  if (exact) return exact;
  if (byKey.has(norm)) return null; // two rooms share it

  const tokens = [...(location ?? "").matchAll(ROOM_TOKEN)].map((m) => `${m[1]}${Number(m[2])}`.toLowerCase());
  if (tokens.length) {
    const ids = new Set<string>();
    for (const t of tokens) {
      const hit = byKey.get(t);
      if (!hit) return null; // a room we don't know: don't guess
      for (const id of hit) ids.add(id);
    }
    return ids.size === 1 ? [...ids][0] : null;
  }

  let best: { id: string; len: number } | null = null;
  let tie = false;
  for (const [k, ids] of byKey) {
    if (k.length < 4 || !norm.startsWith(k) || ids.size !== 1) continue;
    if (!best || k.length > best.len) {
      best = { id: [...ids][0], len: k.length };
      tie = false;
    } else if (k.length === best.len && best.id !== [...ids][0]) tie = true;
  }
  return best && !tie ? best.id : null;
}

// ── What's open in a room ───────────────────────────────────

const RANK: Record<string, number> = Object.fromEntries(URGENCIES.map((u, i) => [u.key, i]));
const rank = (u: string | null | undefined) => (u && u in RANK ? RANK[u] : URGENCIES.length);

export type RoomState = {
  open: OpsItem[];
  /** The most urgent open item's urgency, or null when nothing open is rated. */
  worst: string | null;
  tone: "clear" | "urgent" | "asap" | "open";
};

export function roomState(items: OpsItem[]): RoomState {
  const open = items.filter((i) => !isClosed(i.status)).sort((a, b) => rank(a.urgency) - rank(b.urgency) || a.created_at.localeCompare(b.created_at));
  const worst = open.length && rank(open[0].urgency) < URGENCIES.length ? open[0].urgency ?? null : null;
  const tone = open.length === 0 ? "clear" : worst === "urgent" ? "urgent" : worst === "asap" ? "asap" : "open";
  return { open, worst, tone };
}

/** Items grouped by room id; items with no room under "". */
export function byRoom(items: OpsItem[]): Map<string, OpsItem[]> {
  const m = new Map<string, OpsItem[]>();
  for (const i of items) {
    const k = i.room_id ?? "";
    m.set(k, [...(m.get(k) ?? []), i]);
  }
  return m;
}

/** "Room A7: 4 hot-water requests this year" — how often a room comes up. */
export function countSince(items: OpsItem[], sinceIso: string): number {
  return items.filter((i) => i.created_at >= sinceIso).length;
}

// ── The buildings report ────────────────────────────────────

export type Range = { from: string; to: string }; // SAST dates, both included

export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** [first instant of `from`, first instant after `to`), SAST. */
export function rangeBounds(r: Range): { start: string; end: string } {
  return { start: sastMidnight(r.from).toISOString(), end: sastMidnight(addDays(r.to, 1)).toISOString() };
}

/** "2026-11" → 1–30 Nov. */
export function monthRange(month: string): Range {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

export type RoomLine = { room: Room | null; items: OpsItem[] };
export type BuildingGroup = { building: Building | null; label: string; rooms: RoomLine[]; count: number };

export type BuildingsReport = {
  range: Range;
  finished: OpsItem[];
  cameIn: OpsItem[];
  stillOpen: OpsItem[];
  avgDaysToFinish: number | null;
  /** Finished work by building, then room. Shared spaces and "Somewhere else" last. */
  finishedByBuilding: BuildingGroup[];
  /** Rooms with 2+ things coming in during the range, most first. */
  topRooms: { room: Room; count: number }[];
};

const days = (i: OpsItem) => (new Date(i.closed_at!).getTime() - new Date(i.created_at).getTime()) / 86_400_000;

export function buildingsReport(
  items: OpsItem[],
  rooms: Room[],
  buildings: Building[],
  range: Range,
  options: { buildingId?: string | null } = {}
): BuildingsReport {
  const { start, end } = rangeBounds(range);
  const within = (iso: string | null) => !!iso && iso >= start && iso < end;
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const inBuilding = (i: OpsItem) =>
    !options.buildingId || (i.room_id ? roomById.get(i.room_id)?.building_id === options.buildingId : false);
  const pool = items.filter((i) => countsForBase(i) && inBuilding(i));

  const finished = pool.filter((i) => i.status === "done" && within(i.closed_at)).sort((a, b) => a.closed_at!.localeCompare(b.closed_at!));
  const cameIn = pool.filter((i) => within(i.created_at)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const stillOpen = pool.filter((i) => !isClosed(i.status)).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const avgDaysToFinish = finished.length ? Math.round((finished.reduce((n, i) => n + days(i), 0) / finished.length) * 10) / 10 : null;

  const groups = new Map<string, BuildingGroup>();
  const sortedBuildings = [...buildings].sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code));
  for (const b of sortedBuildings) groups.set(b.id, { building: b, label: b.name, rooms: [], count: 0 });
  const shared: BuildingGroup = { building: null, label: "Shared spaces", rooms: [], count: 0 };
  const elsewhere: BuildingGroup = { building: null, label: "Somewhere else", rooms: [{ room: null, items: [] }], count: 0 };
  for (const i of finished) {
    const room = i.room_id ? roomById.get(i.room_id) ?? null : null;
    const g = !room ? elsewhere : room.building_id ? groups.get(room.building_id) ?? shared : shared;
    let line = g.rooms.find((l) => (l.room?.id ?? null) === (room?.id ?? null));
    if (!line) g.rooms.push((line = { room, items: [] }));
    line.items.push(i);
    g.count += 1;
  }
  const order = (l: RoomLine) => l.room?.sort_order ?? 0;
  const finishedByBuilding = [...groups.values(), shared, elsewhere]
    .filter((g) => g.count > 0)
    .map((g) => ({ ...g, rooms: g.rooms.sort((a, b) => order(a) - order(b) || (a.room?.code ?? "").localeCompare(b.room?.code ?? "", undefined, { numeric: true })) }));

  const perRoom = new Map<string, number>();
  for (const i of cameIn) if (i.room_id) perRoom.set(i.room_id, (perRoom.get(i.room_id) ?? 0) + 1);
  const topRooms = [...perRoom.entries()]
    .filter(([, n]) => n >= 2)
    .map(([id, count]) => ({ room: roomById.get(id)!, count }))
    .filter((r) => r.room)
    .sort((a, b) => b.count - a.count || a.room.code.localeCompare(b.room.code, undefined, { numeric: true }))
    .slice(0, 10);

  return { range, finished, cameIn, stillOpen, avgDaysToFinish, finishedByBuilding, topRooms };
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "1 Nov – 30 Nov 2026"; the first year only when the range crosses one. */
export function rangeWords(r: Range): string {
  const fmt = (d: string, year: boolean) => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}${year ? ` ${d.slice(0, 4)}` : ""}`;
  return r.from === r.to ? fmt(r.from, true) : `${fmt(r.from, r.from.slice(0, 4) !== r.to.slice(0, 4))} – ${fmt(r.to, true)}`;
}
