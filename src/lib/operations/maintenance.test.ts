import { describe, expect, it } from "vitest";
import type { OpsItem } from "./areas";
import {
  MAINT_DUP_VIEW,
  MAINT_PICK,
  MAINT_RULES_VIEW,
  activeGroups,
  ageWords,
  crewListText,
  followupMessage,
  hoursFrom,
  hoursNotice,
  isOutOfHours,
  maintStatus,
  monthBounds,
  monthReport,
  requestForm,
  requestPost,
  rulesView,
  whatsappText,
  whenWords,
  confirmationMessage,
  duplicateView,
  isRulesPostTime,
  locationsText,
  needsRules,
  normLocation,
  parseLocationsText,
  sameLocation,
  whatsappMessage,
  pickedRoom,
  roomsToLocations,
  SOMEWHERE_ELSE,
} from "./maintenance";

let n = 0;
function item(over: Partial<OpsItem> = {}): OpsItem {
  n += 1;
  return {
    id: `m${n}`,
    area: "maintenance",
    title: `Request ${n}`,
    details: null,
    location: "A6",
    status: "new",
    owner_user_id: null,
    owner_name: null,
    due_on: null,
    source: "slack",
    requested_by_name: "Sarah M",
    requested_by_slack_id: "U1",
    created_at: "2026-11-20T08:00:00Z",
    last_activity_at: "2026-11-20T08:00:00Z",
    closed_at: null,
    urgency: "this_week",
    photo_count: 0,
    out_of_hours: false,
    ...over,
  };
}

// SAST is UTC+2: "Fri 12:00 SAST" is 10:00Z.
const sast = (iso: string) => new Date(new Date(`${iso}Z`).getTime() - 2 * 3600_000);

describe("crew hours (Mon–Thu 08:00–16:00, Fri 08:00–15:00)", () => {
  it("is out of hours outside the crew's day, evenings and weekends included", () => {
    expect(isOutOfHours(sast("2026-11-25T07:59"))).toBe(true); // Wed early
    expect(isOutOfHours(sast("2026-11-25T08:00"))).toBe(false);
    expect(isOutOfHours(sast("2026-11-25T15:59"))).toBe(false);
    expect(isOutOfHours(sast("2026-11-25T16:00"))).toBe(true); // Wed evening
    expect(isOutOfHours(sast("2026-11-27T14:59"))).toBe(false); // Fri
    expect(isOutOfHours(sast("2026-11-27T15:00"))).toBe(true);
    expect(isOutOfHours(sast("2026-11-28T10:00"))).toBe(true); // Sat
    expect(isOutOfHours(sast("2026-11-29T10:00"))).toBe(true); // Sun
  });

  it("says when it will be handled", () => {
    expect(whenWords(sast("2026-11-25T06:30"))).toBe("later today at 08:00");
    expect(whenWords(sast("2026-11-25T20:00"))).toBe("first thing tomorrow");
    expect(whenWords(sast("2026-11-27T15:30"))).toBe("first thing on Monday");
    expect(whenWords(sast("2026-11-28T10:00"))).toBe("first thing on Monday");
    expect(whenWords(sast("2026-11-29T21:00"))).toBe("first thing tomorrow"); // Sun night
  });

  it("fills {when} in the message", () => {
    expect(hoursNotice(null, sast("2026-11-27T16:00"))).toBe(
      "Working hours for our Maintenance Crew are Monday to Thursday 08:00–16:00 and Friday 08:00–15:00. Your request will be handled first thing on Monday."
    );
    expect(hoursNotice("Back {when}.", sast("2026-11-25T20:00"))).toBe("Back first thing tomorrow.");
  });

  it("reads hours from settings, dropping anything malformed", () => {
    expect(hoursFrom({ "1": { open: "08:00:00", close: "16:00:00" }, "2": { open: "17:00", close: "09:00" }, "9": { open: "08:00", close: "16:00" } })).toEqual({
      "1": { open: "08:00", close: "16:00" },
    });
    expect(hoursFrom(null)["5"]).toEqual({ open: "08:00", close: "15:00" });
    expect(isOutOfHours(sast("2026-11-28T10:00"), {})).toBe(false); // no hours set: never
  });
});

describe("four statuses", () => {
  it("maps the six database statuses", () => {
    expect(maintStatus("new")).toBe("submitted");
    expect(maintStatus("seen")).toBe("noted");
    expect(maintStatus("in_progress")).toBe("in_progress");
    expect(maintStatus("more_time")).toBe("in_progress");
    expect(maintStatus("done")).toBe("finished");
    expect(maintStatus("wont_do")).toBeNull();
  });
});

describe("the rules, then the form", () => {
  it("shows every rule, with I agree under the last one", () => {
    const view = rulesView("*Special request*\n\nDon't touch the geyser.\n\n• One per room\n• Crew hours 08:00–16:00");
    expect(view.callback_id).toBe(MAINT_RULES_VIEW);
    const blocks = view.blocks as { type: string; block_id?: string; text?: { text: string } }[];
    const texts = blocks.filter((b) => b.type === "section").map((b) => b.text!.text);
    expect(texts.slice(1)).toEqual(["*Special request*", "Don't touch the geyser.", "• One per room\n• Crew hours 08:00–16:00"]);
    expect(blocks[blocks.length - 1].block_id).toBe("agree");
  });

  it("the form asks what, where and photos (the Hub rates urgency), and shows the hours notice only out of hours", () => {
    const open = requestForm({ outOfHours: false, notice: "Closed" });
    const ids = (open.blocks as { block_id?: string }[]).map((b) => b.block_id).filter(Boolean);
    expect(ids).toEqual(["issue", "where", "photo"]);
    expect(JSON.stringify(open)).not.toContain("Closed");
    expect(JSON.stringify(requestForm({ outOfHours: true, notice: "Closed" }))).toContain("⏰ Closed");
  });
});

describe("the request post and its WhatsApp copy", () => {
  const it1 = item({ title: "No hot water", details: "No hot water\nGeyser light is off", urgency: "urgent", photo_count: 2, created_at: "2026-11-26T12:10:00Z" });

  it("leads with what's wrong, then where and how urgent", () => {
    const msg = requestPost(it1);
    const first = (msg.blocks[0] as { text: { text: string } }).text.text;
    expect(first).toBe("🔧 *No hot water*\n📍 *A6*   ·   🔴 Urgent");
    expect(JSON.stringify(msg.blocks)).toContain("Asked by Sarah M · Thu 26 Nov, 14:10");
    expect(JSON.stringify(msg.blocks)).toContain("2 photos in the thread");
  });

  it("offers only the steps still ahead of it", () => {
    const actions = requestPost(it1).blocks.find((b) => b.type === "actions") as { elements: { text: { text: string } }[] };
    expect(actions.elements.map((e) => e.text.text)).toEqual(["Noted", "In progress", "Finished", "Add a note", "Open in Hub"]);
    const later = requestPost({ ...it1, status: "in_progress" }).blocks.find((b) => b.type === "actions") as { elements: { text: { text: string } }[] };
    expect(later.elements.map((e) => e.text.text)).toEqual(["Finished", "Add a note", "Open in Hub"]);
  });

  it("is plain text for WhatsApp", () => {
    expect(whatsappText(it1)).toBe(
      ["🔧 MAINTENANCE – No hot water", "📍 Where: A6", "🔴 Urgent", "📝 No hot water\nGeyser light is off", "👤 Asked by Sarah M, Thu 26 Nov, 14:10", "📷 2 photos in Slack"].join("\n")
    );
  });
});

describe("the 07:00 follow-up", () => {
  const NOW = new Date("2026-11-26T05:00:00Z"); // Thu 07:00
  const old = item({ title: "Old one", created_at: "2026-11-09T08:00:00Z" });
  const fresh = item({ title: "New one", created_at: "2026-11-25T08:00:00Z" });
  const busy = item({ title: "Busy", status: "in_progress", created_at: "2026-11-20T08:00:00Z" });
  const done = item({ title: "Tap", location: "B2", status: "done", closed_at: "2026-11-25T10:00:00Z" });

  it("groups, oldest first, with ages", () => {
    const g = activeGroups([fresh, busy, old, done]);
    expect(g.submitted.map((i) => i.title)).toEqual(["Old one", "New one"]);
    expect(g.inProgress.map((i) => i.title)).toEqual(["Busy"]);
    expect(ageWords(old.created_at, NOW)).toBe("17 days");
    expect(ageWords("2026-11-26T04:00:00Z", NOW)).toBe("today");
  });

  it("has a dropdown on every line set to its status, and lists what finished", () => {
    const msg = followupMessage([fresh, busy, old], [done], NOW);
    expect(msg.text).toBe("Maintenance: 3 active requests · 1 older than 2 weeks");
    const selects = msg.blocks.filter((b) => (b.accessory as { action_id?: string } | undefined)?.action_id === MAINT_PICK);
    expect(selects).toHaveLength(3);
    const busyLine = selects.find((b) => JSON.stringify(b).includes("Busy")) as { accessory: { initial_option: { value: string } } };
    expect(busyLine.accessory.initial_option.value).toBe(`in_progress|${busy.id}`);
    expect(JSON.stringify(msg.blocks)).toContain("Finished since the last message: Tap (B2)");
  });

  it("gives the crew a numbered list, in progress first", () => {
    expect(crewListText([fresh, busy, old], NOW)).toBe(
      ["🔧 Maintenance – Thu 26 Nov", "", "IN PROGRESS", "1. Busy – A6 (6 days)", "", "NOT STARTED YET", "2. Old one – A6 (17 days)", "3. New one – A6 (1 day)"].join("\n")
    );
    expect(crewListText([done], NOW)).toBeNull();
  });
});

describe("the monthly report", () => {
  it("counts what came in, what finished and where keeps coming up", () => {
    const items = [
      item({ location: "A6", created_at: "2026-11-02T08:00:00Z", status: "done", closed_at: "2026-11-04T08:00:00Z", urgency: "urgent" }),
      item({ location: "a6 ", created_at: "2026-11-10T08:00:00Z" }),
      item({ location: "Hall", created_at: "2026-10-28T08:00:00Z", status: "done", closed_at: "2026-11-01T08:00:00Z" }),
      item({ location: "Gate", created_at: "2026-10-01T08:00:00Z" }),
    ];
    const r = monthReport(items, "2026-11");
    expect(r.logged).toHaveLength(2);
    expect(r.finished).toHaveLength(2);
    expect(r.stillOpen).toHaveLength(2);
    expect(r.avgDaysToFinish).toBe(3); // 2 days and 4 days
    expect(r.repeatLocations).toEqual([{ location: "A6", count: 2, titles: [items[0].title, items[1].title] }]);
    expect(r.byUrgency.map((u) => [u.label, u.count])).toEqual([["Urgent", 1], ["This week", 1]]);
  });

  it("bounds a month in SAST", () => {
    expect(monthBounds("2026-12")).toEqual({ start: "2026-11-30T22:00:00.000Z", end: "2026-12-31T22:00:00.000Z" });
  });
});

describe("request flow v2", () => {
  const NOW = new Date("2026-12-01T08:00:00Z");
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

  it("shows the rules only when needed", () => {
    const changed = daysAgo(30);
    expect(needsRules(null, changed, 10, NOW)).toBe(true); // first time
    expect(needsRules({ last_used_at: daysAgo(3), rules_agreed_at: daysAgo(20) }, changed, 10, NOW)).toBe(false); // regular
    expect(needsRules({ last_used_at: daysAgo(10), rules_agreed_at: daysAgo(20) }, changed, 10, NOW)).toBe(true); // 10 days away
    expect(needsRules({ last_used_at: daysAgo(1), rules_agreed_at: daysAgo(40) }, changed, 10, NOW)).toBe(true); // rules changed since
  });

  it("reads and writes the location list, with groups", () => {
    const list = parseLocationsText("Block A:\nA6\nA7\n\nKitchens:\nOG Kitchen\nog kitchen\n");
    expect(list).toEqual([
      { group: "Block A", name: "A6" },
      { group: "Block A", name: "A7" },
      { group: "Kitchens", name: "OG Kitchen" },
    ]);
    expect(locationsText(list)).toBe("Block A:\nA6\nA7\n\nKitchens:\nOG Kitchen");
  });

  it("treats the same place written differently as one", () => {
    expect(normLocation("Room A7")).toBe(normLocation("a 7"));
    expect(normLocation("OG kitchen ")).toBe(normLocation("OG Kitchen"));
    expect(normLocation("A7")).not.toBe(normLocation("A17"));
  });

  it("finds requests for the same place in the last 10 days only", () => {
    const items = [
      item({ title: "Tap", location: "Room A7", created_at: daysAgo(2) }),
      item({ title: "Old", location: "A7", created_at: daysAgo(11) }),
      item({ title: "Other room", location: "A6", created_at: daysAgo(1) }),
      item({ title: "Bulb", location: "A7", status: "done", closed_at: daysAgo(1), created_at: daysAgo(5) }),
    ];
    expect(sameLocation(items, "a7", NOW).map((i) => i.title)).toEqual(["Tap", "Bulb"]);
    expect(sameLocation(items, "B2", NOW)).toEqual([]);
  });

  it("asks before sending a possible duplicate, with only Cancel request / Submit new request", () => {
    const view = duplicateView([item({ title: "Tap", location: "A7", status: "seen", created_at: "2026-11-30T08:00:00Z" })], {
      issue: "Tap drips",
      where: "A7",
      fileIds: [],
    });
    expect(view.callback_id).toBe(MAINT_DUP_VIEW);
    expect((view.submit as { text: string }).text).toBe("Submit new request");
    expect((view.close as { text: string }).text).toBe("Cancel request");
    expect(JSON.stringify(view.blocks)).toContain("Has this problem already been reported?");
    expect(JSON.stringify(view.blocks)).toContain("Mon 30 Nov · Noted");
    expect(JSON.parse(view.private_metadata as string).issue).toBe("Tap drips");
  });

  it("puts Sent to WhatsApp under the copy, then who sent it", () => {
    const it2 = item({ title: "No hot water", location: "A7" });
    expect(JSON.stringify(whatsappMessage(it2).blocks)).toContain(`"value":"noted|${it2.id}"`);
    const done = whatsappMessage(it2, { name: "HE Steyn", at: "2026-12-01T09:05:00Z" });
    expect(JSON.stringify(done.blocks)).toContain("✓ Sent to WhatsApp by HE Steyn");
    expect(JSON.stringify(done.blocks)).not.toContain('"type":"actions"');
  });

  it("keeps the current status in the confirmation", () => {
    expect(JSON.stringify(confirmationMessage(item({ status: "seen" }), null).blocks)).toContain("Status: *Noted*");
  });

  it("lists Submitted, Noted and In progress in the follow-up", () => {
    const msg = followupMessage([item({ status: "new" }), item({ status: "seen" }), item({ status: "in_progress" })], [], NOW);
    const text = JSON.stringify(msg.blocks);
    expect(text.indexOf("SUBMITTED")).toBeLessThan(text.indexOf("NOTED"));
    expect(text.indexOf("NOTED")).toBeLessThan(text.indexOf("IN PROGRESS"));
  });

  it("posts the rules on the first Monday of the month, from 12:00", () => {
    expect(isRulesPostTime(new Date("2026-12-07T10:00:00Z"))).toBe(true); // Mon 7 Dec 12:00 SAST
    expect(isRulesPostTime(new Date("2026-12-07T09:59:00Z"))).toBe(false); // 11:59
    expect(isRulesPostTime(new Date("2026-12-14T10:00:00Z"))).toBe(false); // second Monday
    expect(isRulesPostTime(new Date("2026-12-08T10:00:00Z"))).toBe(false); // Tuesday
  });

  it("offers the location list with Somewhere else", () => {
    const form = requestForm({ outOfHours: false, notice: "", locations: [{ group: "Block A", name: "A7" }] });
    const ids = (form.blocks as { block_id?: string }[]).map((b) => b.block_id).filter(Boolean);
    expect(ids).toEqual(["issue", "where", "where_other", "photo"]);
    expect(JSON.stringify(form)).toContain("Somewhere else");
  });
});

describe("the room picker (base map)", () => {
  const buildings = [
    { id: "bA", name: "Building A", sort_order: 1 },
    { id: "bB", name: "Building B", sort_order: 2 },
  ];
  const rooms = [
    { id: "r2", code: "B1", building_id: "bB", kind: "room", sort_order: 1 },
    { id: "r1", code: "A7", building_id: "bA", kind: "room", sort_order: 7 },
    { id: "r3", code: "OG Kitchen", building_id: null, kind: "kitchen", sort_order: 1 },
    { id: "r4", code: "Pedestrian gate", building_id: null, kind: "outside", sort_order: 1 },
  ];

  it("groups rooms under their building, then shared spaces by kind", () => {
    expect(roomsToLocations(rooms, buildings)).toEqual([
      { group: "Building A", name: "A7", id: "r1" },
      { group: "Building B", name: "B1", id: "r2" },
      { group: "Kitchens", name: "OG Kitchen", id: "r3" },
      { group: "Outside", name: "Pedestrian gate", id: "r4" },
    ]);
  });

  it("carries the room id and code in the picked value", () => {
    const form = JSON.stringify(requestForm({ outOfHours: false, notice: "", locations: roomsToLocations(rooms, buildings) }));
    expect(form).toContain('"value":"r:r1:A7"');
    expect(pickedRoom("r:r1:A7")).toEqual({ id: "r1", code: "A7" });
    expect(pickedRoom("A7")).toBeNull();
    expect(pickedRoom(SOMEWHERE_ELSE)).toBeNull();
  });

  it("matches duplicates by room first, then by the place as written", () => {
    const NOW = new Date("2026-12-01T08:00:00Z");
    const items = [
      item({ title: "Linked", location: "Room A seven", room_id: "r1", created_at: "2026-11-30T08:00:00Z" }),
      item({ title: "Typed", location: "a7", room_id: null, created_at: "2026-11-29T08:00:00Z" }),
      item({ title: "Other", location: "B1", room_id: "r2", created_at: "2026-11-29T08:00:00Z" }),
    ];
    expect(sameLocation(items, "A7", NOW, 10, "r1").map((i) => i.title)).toEqual(["Linked", "Typed"]);
  });
});
