import { describe, expect, it } from "vitest";
import type { OpsItem } from "./areas";
import {
  buildingsReport,
  byRoom,
  countsForBase,
  matchRoom,
  monthRange,
  rangeBounds,
  rangeWords,
  roomState,
  type Building,
  type Room,
} from "./rooms";

// Made-up rooms and requests: the shape of the base map, none of its data.

const B = (code: string, sort: number): Building => ({
  id: `b-${code}`,
  code,
  name: `Building ${code}`,
  colour: null,
  colour_hex: null,
  kitchen: null,
  sort_order: sort,
});
const R = (code: string, building: string | null, over: Partial<Room> = {}): Room => ({
  id: `r-${code}`,
  building_id: building ? `b-${building}` : null,
  code,
  kind: building ? "room" : "kitchen",
  use: null,
  who_for: null,
  beds: null,
  kitchen: null,
  details: null,
  aliases: [],
  sort_order: 0,
  ...over,
});

const buildings = [B("A", 1), B("B", 2)];
const rooms: Room[] = [
  R("A1", "A"),
  R("A6", "A"),
  R("B7", "B"),
  R("B2 B3 B9", "B", { aliases: ["B2", "B3", "B9"] }),
  R("A block", "A", { kind: "other", aliases: ["A building", "Building A"] }),
  R("North Kitchen", null, { aliases: ["N kitchen"] }),
  R("North Kitchen gate", null, { kind: "outside", aliases: ["North Kitchen gate keypad"] }),
  R("Side gate", null, { kind: "outside", aliases: ["Walking gate"] }),
];

let n = 0;
function item(over: Partial<OpsItem> = {}): OpsItem {
  n += 1;
  return {
    id: `i${n}`,
    area: "maintenance",
    title: `Request ${n}`,
    details: null,
    location: null,
    status: "new",
    owner_user_id: null,
    due_on: null,
    source: "slack",
    requested_by_name: null,
    requested_by_slack_id: null,
    created_at: "2026-11-10T08:00:00.000Z",
    last_activity_at: "2026-11-10T08:00:00.000Z",
    closed_at: null,
    room_id: null,
    ...over,
  };
}

describe("matchRoom", () => {
  const m = (loc: string | null) => matchRoom(loc, rooms);

  it("matches a code however it's written", () => {
    expect(m("A1")).toBe("r-A1");
    expect(m("Room a1")).toBe("r-A1");
    expect(m(" a 6 ")).toBe("r-A6");
    expect(m("b-7")).toBe("r-B7");
  });

  it("finds the one room code inside a longer description", () => {
    expect(m("A block (A6)")).toBe("r-A6");
    expect(m("Bathroom in B7, men")).toBe("r-B7");
  });

  it("doesn't guess when two rooms are named", () => {
    expect(m("A1 and A6")).toBeNull();
  });

  it("joins rooms that are one unit", () => {
    expect(m("B3")).toBe("r-B2 B3 B9");
    expect(m("B2 and B9")).toBe("r-B2 B3 B9");
  });

  it("doesn't guess a room it doesn't know", () => {
    expect(m("C4")).toBeNull();
    expect(m("A6 and C4")).toBeNull();
  });

  it("matches spaces by name and alias, the longest name winning", () => {
    expect(m("north kitchen")).toBe("r-North Kitchen");
    expect(m("North kitchen, probably the whole building")).toBe("r-North Kitchen");
    expect(m("North Kitchen gate keypad outside")).toBe("r-North Kitchen gate");
    expect(m("Walking gate")).toBe("r-Side gate");
    expect(m("A building")).toBe("r-A block");
  });

  it("leaves anything unclear for a person", () => {
    expect(m(null)).toBeNull();
    expect(m("")).toBeNull();
    expect(m("Somewhere by the pool")).toBeNull();
    expect(m("Kitchen")).toBeNull();
  });
});

describe("roomState", () => {
  it("is clear with nothing open", () => {
    expect(roomState([item({ status: "done", closed_at: "2026-11-11T08:00:00Z" })])).toMatchObject({ open: [], tone: "clear", worst: null });
  });

  it("takes its colour from the most urgent open item, most urgent first", () => {
    const s = roomState([item({ urgency: "this_week", title: "slow" }), item({ urgency: "urgent", title: "leak" }), item({ urgency: "asap" })]);
    expect(s.tone).toBe("urgent");
    expect(s.open.map((i) => i.urgency)).toEqual(["urgent", "asap", "this_week"]);
    expect(roomState([item({ urgency: "asap" })]).tone).toBe("asap");
    expect(roomState([item({ urgency: "when_you_can" })]).tone).toBe("open");
    expect(roomState([item({ urgency: null })])).toMatchObject({ tone: "open", worst: null });
  });
});

describe("byRoom and countsForBase", () => {
  it("groups by room, no room under an empty key", () => {
    const g = byRoom([item({ room_id: "r-A1" }), item({ room_id: "r-A1" }), item()]);
    expect(g.get("r-A1")).toHaveLength(2);
    expect(g.get("")).toHaveLength(1);
  });

  it("counts maintenance, buildings, and anything with a room", () => {
    expect(countsForBase({ area: "maintenance", room_id: null })).toBe(true);
    expect(countsForBase({ area: "buildings", room_id: null })).toBe(true);
    expect(countsForBase({ area: "events", room_id: null })).toBe(false);
    expect(countsForBase({ area: "events", room_id: "r-A1" })).toBe(true);
  });
});

describe("ranges", () => {
  it("a month runs first to last day, in SAST", () => {
    expect(monthRange("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(rangeBounds({ from: "2026-11-01", to: "2026-11-30" })).toEqual({
      start: "2026-10-31T22:00:00.000Z",
      end: "2026-11-30T22:00:00.000Z",
    });
  });

  it("reads as words", () => {
    expect(rangeWords({ from: "2026-11-01", to: "2026-11-30" })).toBe("1 Nov – 30 Nov 2026");
    expect(rangeWords({ from: "2026-12-20", to: "2027-01-10" })).toBe("20 Dec 2026 – 10 Jan 2027");
    expect(rangeWords({ from: "2026-11-05", to: "2026-11-05" })).toBe("5 Nov 2026");
  });
});

describe("buildingsReport", () => {
  const nov = monthRange("2026-11");
  const done = (room: string | null, closed: string, created = "2026-11-02T08:00:00.000Z", over: Partial<OpsItem> = {}) =>
    item({ room_id: room, status: "done", created_at: created, closed_at: closed, ...over });

  const items = [
    done("r-A1", "2026-11-05T08:00:00.000Z"), // 3 days
    done("r-B7", "2026-11-03T08:00:00.000Z"), // 1 day
    done("r-North Kitchen", "2026-11-20T08:00:00.000Z"),
    done(null, "2026-11-21T08:00:00.000Z", "2026-11-02T08:00:00.000Z", { location: "Somewhere by the pool" }),
    done("r-A1", "2026-12-02T08:00:00.000Z"), // finished after the month
    item({ status: "wont_do", closed_at: "2026-11-09T08:00:00.000Z", room_id: "r-A6" }), // not finished
    item({ room_id: "r-A6", created_at: "2026-11-15T08:00:00.000Z" }),
    item({ room_id: "r-A6", created_at: "2026-11-16T08:00:00.000Z" }),
    item({ area: "events", created_at: "2026-11-16T08:00:00.000Z" }), // not base work
  ];

  it("counts what was finished, came in and is still open", () => {
    const r = buildingsReport(items, rooms, buildings, nov);
    expect(r.finished).toHaveLength(4);
    expect(r.cameIn).toHaveLength(8);
    expect(r.stillOpen).toHaveLength(2); // the two open in A6
    expect(r.avgDaysToFinish).toBe(Math.round(((3 + 1 + 18 + 19) / 4) * 10) / 10);
  });

  it("groups finished work by building, then shared spaces, then somewhere else", () => {
    const r = buildingsReport(items, rooms, buildings, nov);
    expect(r.finishedByBuilding.map((g) => [g.label, g.count])).toEqual([
      ["Building A", 1],
      ["Building B", 1],
      ["Shared spaces", 1],
      ["Somewhere else", 1],
    ]);
  });

  it("names the rooms that keep coming up", () => {
    const r = buildingsReport(items, rooms, buildings, nov);
    expect(r.topRooms.map((t) => [t.room.code, t.count])).toEqual([
      ["A6", 3],
      ["A1", 2],
    ]);
  });

  it("can be one building only", () => {
    const r = buildingsReport(items, rooms, buildings, nov, { buildingId: "b-B" });
    expect(r.finished.map((i) => i.room_id)).toEqual(["r-B7"]);
    expect(r.finishedByBuilding.map((g) => g.label)).toEqual(["Building B"]);
    expect(r.stillOpen).toHaveLength(0);
  });
});
