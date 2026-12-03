// Operations — who lives in a room, who a room message goes to, and how an
// upload of the Housing Mastersheet changes the list (migration 465).
// Pure: routes and pages fetch, these decide. Gideon, 1 Dec 2026.
//
// Personal information: names stay in the database. Tests use made-up
// people; never put a real name in code or a fixture.

import type { Building, Room } from "./rooms";
import { matchRoom } from "./rooms";

export type RoomPerson = {
  id: string;
  room_id: string;
  role: "resident" | "kitchen_parent";
  user_id: string | null;
  name: string;
  visiting_team_id: string | null;
  from_on: string | null;
  to_on: string | null;
  source: "hub" | "mastersheet";
};

/** Living there today: moved in (or no date) and not yet gone. */
export const isCurrent = (p: Pick<RoomPerson, "from_on" | "to_on">, today: string) =>
  (!p.from_on || p.from_on <= today) && (!p.to_on || p.to_on >= today);

/** "  van  Dyk " and "Van Dyk" are the same person's name. */
export const nameKey = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "");

// ── Who a room message goes to ──────────────────────────────

export type Why = "resident" | "kitchen_parent" | "kitchen_user" | "host" | "in_charge";
export type Recipient = { userId: string | null; name: string; why: Why; teamId?: string | null };

/** The kitchen a room eats at: its own, else its building's. */
export function kitchenOf(room: Room, buildings: Building[]): string | null {
  return room.kitchen ?? buildings.find((b) => b.id === room.building_id)?.kitchen ?? null;
}

/**
 * Who a message about `room` goes to.
 *   • a bedroom (or any room that isn't a kitchen): everyone living there
 *   • a kitchen: its kitchen parents, and everyone whose rooms eat there
 * One message per person, even if they're in two of these groups.
 */
export function recipientsFor(room: Room, rooms: Room[], buildings: Building[], people: RoomPerson[], today: string): Recipient[] {
  const out: Recipient[] = [];
  const seen = new Set<string>();
  const add = (p: RoomPerson, why: Why) => {
    const key = p.user_id ?? `name:${nameKey(p.name)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ userId: p.user_id, name: p.name, why, teamId: p.visiting_team_id });
  };
  const here = people.filter((p) => isCurrent(p, today));
  if (room.kind === "kitchen") {
    for (const p of here) if (p.room_id === room.id && p.role === "kitchen_parent") add(p, "kitchen_parent");
    const code = room.code.toLowerCase();
    const eatHere = new Set(rooms.filter((r) => r.id !== room.id && kitchenOf(r, buildings)?.toLowerCase() === code).map((r) => r.id));
    for (const p of here) if (p.role === "resident" && eatHere.has(p.room_id)) add(p, "kitchen_user");
  } else {
    for (const p of here) if (p.room_id === room.id && p.role === "resident") add(p, "resident");
  }
  return out;
}

/**
 * Who to tell when some people couldn't be reached on Slack: each one's
 * visiting team host, and the Hospitality person in charge (the room's
 * own, else the one over all the base buildings). Not the people
 * themselves, and nobody twice.
 */
export function backupsFor(
  unreached: Recipient[],
  opts: { inChargeUserId: string | null; hostOf: (teamId: string) => { userId: string; name: string } | null; inChargeName?: string | null }
): Recipient[] {
  if (unreached.length === 0) return [];
  const out: Recipient[] = [];
  const seen = new Set(unreached.map((u) => u.userId).filter(Boolean) as string[]);
  for (const u of unreached) {
    const host = u.teamId ? opts.hostOf(u.teamId) : null;
    if (host && !seen.has(host.userId)) {
      seen.add(host.userId);
      out.push({ userId: host.userId, name: host.name, why: "host" });
    }
  }
  if (opts.inChargeUserId && !seen.has(opts.inChargeUserId)) {
    out.push({ userId: opts.inChargeUserId, name: opts.inChargeName ?? "Hospitality", why: "in_charge" });
  }
  return out;
}

export const WHY_WORDS: Record<Why, string> = {
  resident: "lives here",
  kitchen_parent: "kitchen parent",
  kitchen_user: "eats here",
  host: "their team's host",
  in_charge: "Hospitality, in charge",
};

/** What the person gets on Slack. */
export function roomMessageText(roomCode: string, body: string, from: string | null): string {
  return `*Operations — ${roomCode}*\n${body.trim()}${from ? `\n— ${from}` : ""}`;
}

/** What a host or the person in charge gets about people Slack couldn't reach. */
export function backupMessageText(roomCode: string, body: string, unreached: string[], from: string | null): string {
  const who = unreached.length === 1 ? unreached[0] : `${unreached.slice(0, -1).join(", ")} and ${unreached[unreached.length - 1]}`;
  return `*Operations — ${roomCode}*\nWe couldn't reach ${who} on Slack. Please pass this on to them:\n>${body.trim().replace(/\n/g, "\n>")}${from ? `\n— ${from}` : ""}`;
}

// ── The Housing Mastersheet (CSV upload) ────────────────────

/** RFC 4180-ish: quotes, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export type SheetRow = { room: string; name: string };

const head = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, "");

/**
 * The people in the room-assignments tab. Every section of it starts with
 * a heading row holding ASSIGNED ROOM, NAME and SURNAME (wherever those
 * columns are); rows under it with a room and a name are people.
 */
export function readMastersheet(text: string): SheetRow[] {
  const out: SheetRow[] = [];
  let cols: { room: number; name: number; surname: number } | null = null;
  for (const r of parseCsv(text)) {
    const h = r.map(head);
    const room = h.indexOf("ASSIGNEDROOM");
    const name = h.indexOf("NAME");
    const surname = h.indexOf("SURNAME");
    if (room >= 0 && name >= 0) {
      cols = { room, name, surname };
      continue;
    }
    if (!cols) continue;
    const roomCell = (r[cols.room] ?? "").trim();
    const full = [r[cols.name], cols.surname >= 0 ? r[cols.surname] : ""].map((s) => (s ?? "").trim()).filter(Boolean).join(" ");
    if (!roomCell || !full || !/[a-z]/i.test(full)) continue;
    out.push({ room: roomCell, name: full.replace(/\s+/g, " ").slice(0, 120) });
  }
  return out;
}

export type HubUser = { id: string; name: string };

/** The one Hub account with this name, or null when none or several. */
export function findUser(name: string, users: HubUser[]): string | null {
  const k = nameKey(name);
  const hits = users.filter((u) => nameKey(u.name) === k);
  return hits.length === 1 ? hits[0].id : null;
}

export type ImportPlan = {
  add: { roomId: string; name: string; userId: string | null }[];
  move: { id: string; name: string; fromRoomId: string; toRoomId: string }[];
  claim: string[]; // Hub-added rows the sheet agrees with: become Mastersheet rows
  remove: { id: string; name: string; roomId: string }[];
  onlyInHub: { id: string; name: string; roomId: string }[];
  unknownRooms: { room: string; count: number }[];
  people: number;
  notLinked: number; // people in the sheet with no single matching Hub account
};

/**
 * What an upload changes. The Mastersheet wins (Gideon, 1 Dec): it
 * replaces every resident that came from it, moves anyone it puts in
 * another room, and adds who's missing. People added only in the Hub stay,
 * listed so someone adds them to the sheet or removes them. Kitchen
 * parents are set in the Hub.
 */
export function planImport(sheet: SheetRow[], rooms: Pick<Room, "id" | "code" | "aliases">[], existing: RoomPerson[], users: HubUser[]): ImportPlan {
  const unknown = new Map<string, number>();
  const want: { roomId: string; name: string; key: string }[] = [];
  const seen = new Set<string>();
  for (const s of sheet) {
    const roomId = matchRoom(s.room, rooms);
    if (!roomId) {
      unknown.set(s.room, (unknown.get(s.room) ?? 0) + 1);
      continue;
    }
    const key = nameKey(s.name);
    if (!key || seen.has(`${roomId}|${key}`)) continue;
    seen.add(`${roomId}|${key}`);
    want.push({ roomId, name: s.name, key });
  }

  const residents = existing.filter((p) => p.role === "resident");
  const used = new Set<string>();
  const plan: ImportPlan = { add: [], move: [], claim: [], remove: [], onlyInHub: [], unknownRooms: [], people: want.length, notLinked: 0 };

  for (const w of want) {
    const same = residents.find((p) => !used.has(p.id) && p.room_id === w.roomId && nameKey(p.name) === w.key);
    if (same) {
      used.add(same.id);
      if (same.source === "hub") plan.claim.push(same.id);
      if (!same.user_id && !findUser(w.name, users)) plan.notLinked += 1;
      continue;
    }
    const elsewhere = residents.find((p) => !used.has(p.id) && nameKey(p.name) === w.key);
    if (elsewhere) {
      used.add(elsewhere.id);
      plan.move.push({ id: elsewhere.id, name: elsewhere.name, fromRoomId: elsewhere.room_id, toRoomId: w.roomId });
      if (!elsewhere.user_id && !findUser(w.name, users)) plan.notLinked += 1;
      continue;
    }
    const userId = findUser(w.name, users);
    if (!userId) plan.notLinked += 1;
    plan.add.push({ roomId: w.roomId, name: w.name, userId });
  }
  for (const p of residents) {
    if (used.has(p.id)) continue;
    (p.source === "mastersheet" ? plan.remove : plan.onlyInHub).push({ id: p.id, name: p.name, roomId: p.room_id });
  }
  plan.unknownRooms = [...unknown.entries()].map(([room, count]) => ({ room, count })).sort((a, b) => b.count - a.count);
  return plan;
}
