import { describe, expect, it } from "vitest";
import {
  backupMessageText,
  backupsFor,
  findUser,
  isCurrent,
  parseCsv,
  planImport,
  readMastersheet,
  recipientsFor,
  roomMessageText,
  type RoomPerson,
} from "./room-people";
import type { Building, Room } from "./rooms";

// Made-up people, rooms and a made-up sheet in the Mastersheet's shape.
// Never a real name here: the repo is public.

const B = (code: string, kitchen: string): Building => ({ id: `b-${code}`, code, name: `Building ${code}`, colour: null, colour_hex: null, kitchen, sort_order: 0 });
const R = (code: string, building: string | null, over: Partial<Room> = {}): Room => ({
  id: `r-${code}`, building_id: building ? `b-${building}` : null, code, kind: building ? "room" : "kitchen",
  use: null, who_for: null, beds: null, kitchen: null, details: null, aliases: [], sort_order: 0, ...over,
});
const buildings = [B("A", "North Kitchen"), B("B", "South Kitchen")];
const rooms = [R("A1", "A"), R("A2", "A", { kitchen: "South Kitchen" }), R("B1", "B"), R("North Kitchen", null), R("South Kitchen", null)];

let n = 0;
const P = (room: string, name: string, over: Partial<RoomPerson> = {}): RoomPerson => {
  n += 1;
  return { id: `p${n}`, room_id: `r-${room}`, role: "resident", user_id: `u-${name.split(" ")[0].toLowerCase()}`, name, visiting_team_id: null, from_on: null, to_on: null, source: "hub", ...over };
};
const today = "2026-12-01";

describe("isCurrent", () => {
  it("counts people between their dates", () => {
    expect(isCurrent({ from_on: null, to_on: null }, today)).toBe(true);
    expect(isCurrent({ from_on: "2026-12-02", to_on: null }, today)).toBe(false);
    expect(isCurrent({ from_on: null, to_on: "2026-11-30" }, today)).toBe(false);
    expect(isCurrent({ from_on: "2026-12-01", to_on: "2026-12-01" }, today)).toBe(true);
  });
});

describe("recipientsFor", () => {
  const people = [
    P("A1", "Ada One"),
    P("A1", "Ben Two"),
    P("A1", "Old Gone", { to_on: "2026-11-01" }),
    P("A2", "Cat Three"),
    P("B1", "Dan Four", { user_id: null }),
    P("North Kitchen", "Eve Parent", { role: "kitchen_parent" }),
    P("North Kitchen", "Ada One", { role: "kitchen_parent" }), // also lives in A1
  ];

  it("a room: everyone living there now", () => {
    expect(recipientsFor(rooms[0], rooms, buildings, people, today).map((r) => [r.name, r.why])).toEqual([
      ["Ada One", "resident"],
      ["Ben Two", "resident"],
    ]);
  });

  it("a kitchen: its kitchen parents and everyone whose room eats there, once each", () => {
    const north = rooms.find((r) => r.code === "North Kitchen")!;
    expect(recipientsFor(north, rooms, buildings, people, today).map((r) => [r.name, r.why])).toEqual([
      ["Eve Parent", "kitchen_parent"],
      ["Ada One", "kitchen_parent"],
      ["Ben Two", "kitchen_user"],
    ]);
  });

  it("a room's own kitchen beats its building's", () => {
    const south = rooms.find((r) => r.code === "South Kitchen")!;
    expect(recipientsFor(south, rooms, buildings, people, today).map((r) => r.name)).toEqual(["Cat Three", "Dan Four"]);
  });
});

describe("backupsFor", () => {
  const hostOf = (t: string) => (t === "t-1" ? { userId: "u-host", name: "Hal Host" } : null);
  it("tells the team's host and the person in charge, once each", () => {
    const unreached = [
      { userId: null, name: "Guest One", why: "resident" as const, teamId: "t-1" },
      { userId: null, name: "Guest Two", why: "resident" as const, teamId: "t-1" },
    ];
    expect(backupsFor(unreached, { inChargeUserId: "u-lead", inChargeName: "Lia Lead", hostOf })).toEqual([
      { userId: "u-host", name: "Hal Host", why: "host" },
      { userId: "u-lead", name: "Lia Lead", why: "in_charge" },
    ]);
  });
  it("nobody to tell when everyone was reached", () => {
    expect(backupsFor([], { inChargeUserId: "u-lead", hostOf })).toEqual([]);
  });
  it("doesn't tell the host twice when they're also in charge", () => {
    const r = backupsFor([{ userId: null, name: "G", why: "resident", teamId: "t-1" }], { inChargeUserId: "u-host", hostOf });
    expect(r.map((x) => x.why)).toEqual(["host"]);
  });
});

describe("message text", () => {
  it("says which room and who sent it", () => {
    expect(roomMessageText("B7", " We'll paint on Friday. ", "Thandi")).toBe("*Operations — B7*\nWe'll paint on Friday.\n— Thandi");
    expect(backupMessageText("B7", "Paint Friday", ["Guest One", "Guest Two", "Guest Three"], null)).toBe(
      "*Operations — B7*\nWe couldn't reach Guest One, Guest Two and Guest Three on Slack. Please pass this on to them:\n>Paint Friday"
    );
  });
});

describe("the Mastersheet upload", () => {
  const csv = [
    ',"FFSA BASE ROOM ASSIGNMENTS LIST:",,,,',
    'z,"STAFF ROOM: LADIES",NO.,"ASSIGNED\nROOM:",NAME:,SURNAME:,GENDER:,"ROOMMATE(S):"',
    'TRUE,ROOM A1,1,A1,Ada,One,Female,"Ben Two"',
    ',Kitchen: NORTH,2,A1,Ben,Two,Female,"Ada One"',
    ',,3,B1,Dan,"Four, Jr",Male,',
    ',,4,,,,,',
    ',,5,Z9,Zed,Unknown,Male,',
    ',"STUDENTS:",,,,,,',
    ',,NO.,ASSIGNED ROOM:,NAME:,SURNAME:,,',
    ',,1,a2,Cat,Three,,',
  ].join("\r\n");

  it("parses quoted cells, commas and newlines", () => {
    expect(parseCsv('a,"b,c","d\ne",""""')).toEqual([["a", "b,c", "d\ne", '"']]);
  });

  it("finds every section by its headings and reads room and name", () => {
    expect(readMastersheet(csv)).toEqual([
      { room: "A1", name: "Ada One" },
      { room: "A1", name: "Ben Two" },
      { room: "B1", name: "Dan Four, Jr" },
      { room: "Z9", name: "Zed Unknown" },
      { room: "a2", name: "Cat Three" },
    ]);
  });

  it("links a person to the one Hub account with their name", () => {
    const users = [{ id: "u-1", name: "Ada One" }, { id: "u-2", name: "Twin Name" }, { id: "u-3", name: "twin  name" }];
    expect(findUser("ada one", users)).toBe("u-1");
    expect(findUser("Twin Name", users)).toBeNull();
    expect(findUser("Nobody", users)).toBeNull();
  });

  it("the Mastersheet wins: adds, moves, claims and removes; Hub-only people stay", () => {
    const existing = [
      P("A1", "Ada One", { source: "mastersheet" }), // unchanged
      P("A2", "Ben Two", { source: "mastersheet" }), // the sheet moves Ben to A1
      P("A2", "Cat Three", { source: "hub" }), // added in the Hub, now in the sheet too
      P("B1", "Left Already", { source: "mastersheet" }), // gone from the sheet
      P("B1", "Visiting Guest", { source: "hub", user_id: null }), // only in the Hub
      P("North Kitchen", "Eve Parent", { role: "kitchen_parent" }), // kitchen parents aren't touched
    ];
    const users = [{ id: "u-dan", name: "Dan Four, Jr" }];
    const plan = planImport(readMastersheet(csv), rooms, existing, users);
    expect(plan.add).toEqual([{ roomId: "r-B1", name: "Dan Four, Jr", userId: "u-dan" }]);
    expect(plan.move).toEqual([{ id: existing[1].id, name: "Ben Two", fromRoomId: "r-A2", toRoomId: "r-A1" }]);
    expect(plan.claim).toEqual([existing[2].id]);
    expect(plan.remove.map((r) => r.name)).toEqual(["Left Already"]);
    expect(plan.onlyInHub.map((r) => r.name)).toEqual(["Visiting Guest"]);
    expect(plan.unknownRooms).toEqual([{ room: "Z9", count: 1 }]);
    expect(plan.people).toBe(4);
  });
});
