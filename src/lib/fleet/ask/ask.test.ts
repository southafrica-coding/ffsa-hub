// Fleet Ask: the switch, the tools' proposals, the loop with a fake Claude, and the guard
// that keeps Ask in step with Fleet (every route that changes something is either one Ask
// can propose, or listed in NOT_IN_ASK with the reason).

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { seedFleetData, withVehicle } from "@/lib/fleet/testing/seed";
import type { FleetData } from "@/lib/fleet/rules";
import { fleetAskEnabled, fleetAskModel } from "./enabled";
import { ASK_ROUTES, isAskLink, isAskRequest, isProposal } from "./requests";
import { answerAsk, parseAskMessages, type CreateMessage } from "./run";
import { askRules, askSnapshot } from "./snapshot";
import { ASK_TOOLS, askToolsFor, findVehicle, runAskTool, type AskDeps } from "./tools";

const TODAY = "2026-11-17"; // Tue
// The fixture's ids are short names; the Hub's are UUIDs, and Ask only sends to UUID paths.
const UUIDS: Record<string, string> = {
  almera: "00000000-0000-4000-8000-000000000001",
  crv: "00000000-0000-4000-8000-000000000002",
  "h1-1": "00000000-0000-4000-8000-000000000003",
  "h1-2": "00000000-0000-4000-8000-000000000004",
  "h1-3": "00000000-0000-4000-8000-000000000005",
  kombi: "00000000-0000-4000-8000-000000000006",
};
const VISIT = "00000000-0000-4000-8000-0000000000aa";
function fleet(): FleetData {
  const F = seedFleetData(TODAY);
  const id = (x: string) => UUIDS[x] ?? x;
  return {
    ...F,
    vehicles: F.vehicles.map((v) => ({ ...v, id: id(v.id) })),
    trips: F.trips.map((t) => ({ ...t, vehicleId: id(t.vehicleId) })),
    visits: F.visits.map((r) => ({ ...r, id: r.id === "r-bk-crv" ? VISIT : r.id, vehicleId: id(r.vehicleId) })),
  };
}
const deps: AskDeps = {
  visitRow: async (id) => (id === VISIT ? { id, ref: "JC-1", description: "B2B", work: [{ d: "Wipers", cost: 200, chk: "" }], files: [{ id: "a".repeat(32), name: "sheet.pdf", type: "application/pdf" }] } : null),
  history: async () => ({ inspections: [{ date: "2026-11-10", type: "weekly", odometer_km: 312000, counts: { fix: 1, mon: 2 } }], odometer: [{ date: "2026-11-12", km: 312500 }], fixes: [] }),
};
const ctx = (F = fleet(), canManage = true) => ({ F, canManage, deps, newId: () => "p1" });
const run = (name: string, input: Record<string, unknown>, c = ctx()) => runAskTool(name, input, c);

describe("the switch", () => {
  it("is off unless FLEET_ASK_ENABLED is exactly true and there's an API key", () => {
    expect(fleetAskEnabled({})).toBe(false);
    expect(fleetAskEnabled({ FLEET_ASK_ENABLED: "true" })).toBe(false);
    expect(fleetAskEnabled({ FLEET_ASK_ENABLED: "1", ANTHROPIC_API_KEY: "k" })).toBe(false);
    expect(fleetAskEnabled({ FLEET_ASK_ENABLED: "true", ANTHROPIC_API_KEY: "k" })).toBe(true);
  });
  it("uses Claude Opus 5.5 unless FLEET_ASK_MODEL says otherwise", () => {
    expect(fleetAskModel({})).toBe("claude-opus-5-5");
    expect(fleetAskModel({ FLEET_ASK_MODEL: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
  });
});

describe("findVehicle", () => {
  const F = fleet();
  it("finds by name, registration or make", () => {
    expect(findVehicle(F, "CR-V").name).toBe("Honda CR-V");
    expect(findVehicle(F, "KKC 267").name).toBe("Honda CR-V");
    expect(findVehicle(F, "the kombi".replace("the ", "")).name).toBe("VW Kombi");
    expect(findVehicle(F, "Hyundai H1 #2").name).toBe("Hyundai H1 #2");
  });
  it("asks which one when it's ambiguous, and lists the fleet when nothing matches", () => {
    expect(() => findVehicle(F, "H1")).toThrow(/could be .*H1 #1.* or .*H1 #2.* or .*H1 #3/);
    expect(() => findVehicle(F, "Toyota")).toThrow(/The vehicles are: .*Nissan Almera/);
    expect(() => findVehicle(F, "")).toThrow(/Say which vehicle/);
  });
});

describe("tools that change something propose, and never write", () => {
  it("log_km: the km route, with the reading and a lower-reading warning", async () => {
    const r = await run("log_km", { vehicle: "CR-V", km: 312_000 });
    expect(r.proposal).toMatchObject({
      tool: "log_km",
      ok: "Log it",
      request: { method: "POST", path: `/api/vehicles/fleet/vehicles/${UUIDS.crv}/km`, body: { km: 312000, date: TODAY, note: "Logged in Ask" } },
    });
    expect(r.proposal!.confirm).toMatch(/lower than the last reading/);
    expect(isProposal(r.proposal)).toBe(true);
    expect(r.output).toMatchObject({ proposed: true });
    expect((await run("log_km", { vehicle: "CR-V", km: 313_000, date: "2026-11-30" })).output).toEqual({ error: "The date can’t be in the future." });
    expect((await run("log_km", { vehicle: "CR-V", km: 0 })).output).toEqual({ error: "Give the odometer reading in km." });
  });

  it("book_workshop: a clash with a booking is in the question, and the save is forced only then", async () => {
    // The CR-V is on a booking 19 Nov – 13 Dec.
    const clash = await run("book_workshop", { vehicle: "CR-V", kind: "service", date: "2026-11-20" });
    expect(clash.proposal!.confirm).toMatch(/clashes with/);
    expect(clash.proposal!.ok).toBe("Book it anyway");
    expect(clash.proposal!.request).toMatchObject({ method: "POST", path: "/api/vehicles/fleet/visits", body: { vehicleId: UUIDS.crv, status: "booked", kind: "Service", force: true } });
    const free = await run("book_workshop", { vehicle: "Hyundai H1 #2", kind: "bumper to bumper", date: "2026-12-15", until: "2026-12-14" });
    expect(free.proposal!.request.body).toMatchObject({ kind: "Workshop inspection (bumper to bumper)", date: "2026-12-15", until: "2026-12-15" });
    expect(free.proposal!.request.body).not.toHaveProperty("force");
  });

  it("book_workshop on a closed day: the card says workshops are closed, so the tap covers it (Jack's review of #793)", async () => {
    const F = { ...fleet(), today: "2026-12-01", closed: { closures: [{ from: "2026-12-11", to: "2027-01-10", label: "Holiday break" }] } };
    const r = await run("book_workshop", { vehicle: "Hyundai H1 #2", kind: "service", date: "2026-12-10", until: "2026-12-11" }, ctx(F));
    expect(r.proposal!.confirm).toMatch(/Workshops are closed on Fri, 11 Dec \(Holiday break\)\./);
    expect(r.proposal!.ok).toBe("Book it anyway");
    expect(r.proposal!.request.body).toMatchObject({ force: true });
    const open = await run("book_workshop", { vehicle: "Hyundai H1 #2", kind: "service", date: "2026-12-08" }, ctx(F));
    expect(open.proposal!.request.body).not.toHaveProperty("force");
  });

  it("record_workshop_outcome: completes the booked visit, keeping its files, work and job card", async () => {
    const r = await run("record_workshop_outcome", { vehicle: "CR-V", km: 315_482, cost: 1500, found: "Rear tyres worn" });
    expect(r.proposal!.request.method).toBe("PUT");
    expect(r.proposal!.request.path).toBe(`/api/vehicles/fleet/visits/${VISIT}`);
    expect(r.proposal!.request.body).toMatchObject({
      vehicleId: UUIDS.crv,
      status: "done",
      kind: "Workshop inspection (bumper to bumper)",
      date: "2026-11-17", // booked for the 18th, so today
      odometer: 315482,
      cost: 1500,
      ref: "JC-1",
      description: "B2B\nRear tyres worn",
      work: [{ d: "Wipers", cost: 200, chk: "" }],
      files: [{ id: "a".repeat(32), name: "sheet.pdf", type: "application/pdf" }],
      updateLastService: false,
    });
    expect(r.proposal!.confirm).toMatch(/goes back to In service/);
    // Nothing booked: a new visit, and the last service updates for a Service.
    const n = await run("record_workshop_outcome", { vehicle: "Almera", km: 131_500, kind: "Service" });
    expect(n.proposal!.request).toMatchObject({ method: "POST", path: "/api/vehicles/fleet/visits", body: { status: "done", kind: "Service", updateLastService: true } });
  });

  it("set_status, add_note, set_service_history and workshop_dropped_off patch the vehicle", async () => {
    const st = await run("set_status", { vehicle: "Almera", status: "off the road" });
    expect(st.proposal!.request).toEqual({ method: "PATCH", path: `/api/vehicles/fleet/vehicles/${UUIDS.almera}`, body: { patch: { status: "Off the road", statusSince: TODAY } } });
    expect((await run("set_status", { vehicle: "Almera", status: "Gone" })).output).toMatchObject({ error: expect.stringMatching(/Status must be one of/) });

    const F = withVehicle(fleet(), UUIDS.almera, { watch: [{ t: "Old scratch", k: "damage", d: "2026-10-01" }] });
    const note = await run("add_note", { vehicle: "Almera", note: "Dent on the left rear door", kind: "damage" }, ctx(F));
    const watch = (note.proposal!.request.body.patch as { watch: { t: string }[] }).watch;
    expect(watch.map((w) => w.t)).toEqual(["Dent on the left rear door", "Old scratch"]);

    const sh = await run("set_service_history", { vehicle: "Almera", last_service_km: 120_000, last_service_date: "2026-03-01" });
    expect(sh.proposal!.request.body).toEqual({ patch: { lastService: expect.objectContaining({ km: 120000, date: "2026-03-01" }) } });
    expect((await run("set_service_history", { vehicle: "Almera" })).output).toMatchObject({ error: expect.any(String) });

    const d = await run("workshop_dropped_off", { vehicle: "Kombi" });
    expect(d.proposal!.request.body).toEqual({ patch: { status: "In workshop", statusSince: TODAY } });
  });

  it("set_weekly_only: a Monday, added to or taken off the list", async () => {
    expect((await run("set_weekly_only", { week: "2026-11-24", on: true })).output).toMatchObject({ error: expect.stringMatching(/Monday/) });
    const on = await run("set_weekly_only", { week: "2026-11-23", on: true });
    expect(on.proposal!.request).toMatchObject({ method: "PATCH", path: "/api/vehicles/fleet/settings" });
    expect(on.proposal!.request.body.weeklyOnly).toContain("2026-11-23");
  });

  it("mark_fixed: finds the point, and asks which one when two match", async () => {
    const F = withVehicle(fleet(), UUIDS.kombi, {
      condition: {
        "m25-wipers": { s: "fix", d: "2026-11-16", t: "Wiper blades and horn", n: "Wipers worn" },
        "m25-ball": { s: "fix", d: "2026-11-16", t: "Ball joints and control arms", n: "Bushes worn" },
        "m25-aircon": { s: "mon", d: "2026-11-16", t: "Heater and aircon working" },
        "m25-oil": { s: "ok", d: "2026-11-16", t: "Engine oil" },
      },
    });
    const r = await run("mark_fixed", { vehicle: "Kombi", point: "wiper blades", by: "Motech", work: "New blades" }, ctx(F));
    expect(r.proposal!.request).toEqual({ method: "POST", path: `/api/vehicles/fleet/vehicles/${UUIDS.kombi}/fixed`, body: { itemId: "m25-wipers", date: TODAY, by: "Motech", work: "New blades" } });
    expect((await run("mark_fixed", { vehicle: "Kombi", point: "engine oil", by: "x", work: "y" }, ctx(F))).output).toMatchObject({ error: expect.stringMatching(/Which point\?/) });
    expect((await run("mark_fixed", { vehicle: "Almera", point: "wipers", by: "x", work: "y" })).output).toMatchObject({ error: expect.stringMatching(/nothing marked Fix now or Monitor/) });
  });

  it("log_point: the points route, graded like the inspection form, and asks which point when unsure", async () => {
    const F = fleet();
    const tread = F.checklist.sections.flatMap((s) => s.items).find((it) => it.m && /tread/i.test(it.t));
    if (tread) {
      const r = await run("log_point", { vehicle: "Kombi", point: tread.t, value: 2.5, note: "Rear tyres", by: "Gideon" });
      expect(r.proposal!.request).toMatchObject({ method: "POST", path: `/api/vehicles/fleet/vehicles/${UUIDS.kombi}/points`, body: { itemId: tread.id, result: "mon", value: 2.5, by: "Gideon" } });
      expect(isProposal(r.proposal)).toBe(true);
    }
    const wipers = F.checklist.sections.flatMap((s) => s.items).find((it) => /wiper/i.test(it.t))!;
    const ok = await run("log_point", { vehicle: "Kombi", point: wipers.t, result: "ok", by: "Motech", note: "New blades" });
    expect(ok.proposal!.confirm).toMatch(/as OK .*checked by Motech: New blades\?/);
    expect((await run("log_point", { vehicle: "Kombi", point: wipers.t, result: "fix", by: "Motech" })).output).toMatchObject({ error: expect.stringMatching(/what you found/) });
    expect((await run("log_point", { vehicle: "Kombi", point: "zzzz", result: "ok", by: "x" })).output).toMatchObject({ error: expect.stringMatching(/No checklist point/) });
  });

  it("every proposal is one the page will send", async () => {
    for (const r of [
      await run("log_km", { vehicle: "Kombi", km: 300_000 }),
      await run("book_workshop", { vehicle: "Kombi", kind: "Tyres", date: "2026-12-20" }),
      await run("workshop_dropped_off", { vehicle: "Kombi" }),
      await run("set_weekly_only", { week: "2026-11-30", on: false }),
    ])
      expect(isProposal(r.proposal)).toBe(true);
  });
});

describe("tools that read", () => {
  it("check_booking blocks the due-back day and links to the booking form", async () => {
    const r = await run("check_booking", { first_day: "2026-12-14", last_day: "2026-12-15", type: "car" });
    expect(r.output).toMatchObject({ dueBack: "2026-12-16" });
    expect(r.link).toEqual({ href: "/bookings/vehicles/new?date=2026-12-14", label: "Open the booking form" });
    expect(isAskLink(r.link)).toBe(true);
    expect(r.proposal).toBeUndefined();
    const wanted = await run("check_booking", { first_day: "2026-12-01", last_day: "2026-12-02", vehicle: "CR-V" });
    expect((wanted.output as { wanted: { free: boolean } }).wanted.free).toBe(false);
  });

  it("check_booking: a vehicle for sale only within the next 10 days", async () => {
    const F = withVehicle({ ...fleet(), today: "2026-12-01" }, UUIDS["h1-2"], { status: "For sale" });
    const near = (await run("check_booking", { first_day: "2026-12-02", last_day: "2026-12-04", vehicle: "Hyundai H1 #2" }, ctx(F))).output as { free: { name: string }[]; wanted: { forSale: string } };
    expect(near.free.map((v) => v.name)).toContain("Hyundai H1 #2");
    expect(near.wanted.forSale).toMatch(/only be booked up to Fri, 11 Dec/);
    const far = (await run("check_booking", { first_day: "2026-12-14", last_day: "2026-12-15" }, ctx(F))).output as { free: { name: string }[] };
    expect(far.free.map((v) => v.name)).not.toContain("Hyundai H1 #2");
  });

  it("start_inspection links to the form; checklist_help finds the help text", async () => {
    const r = await run("start_inspection", { vehicle: "Almera", type: "post" });
    expect(r.link!.href).toBe(`/bookings/vehicles/fleet/${UUIDS.almera}/inspect?type=post`);
    const h = await run("checklist_help", { search: "tread depth" });
    expect((h.output as { point: string; how: string[] }[])[0].point).toMatch(/tread/i);
  });

  it("vehicle_history, free_vehicles and find_free_48_hours answer from the data", async () => {
    const h = (await run("vehicle_history", { vehicle: "CR-V" })).output as { what: string }[];
    expect(h.map((x) => x.what)).toEqual(expect.arrayContaining(["Km reading", "Weekly check"]));
    const free = (await run("free_vehicles", { from: "2026-12-01", to: "2026-12-02", type: "car" })).output as { name: string }[];
    expect(free.map((v) => v.name)).not.toContain("Honda CR-V");
    expect((await run("find_free_48_hours", { vehicle: "Hyundai H1 #2" })).output).toMatchObject({ from: expect.any(String), to: expect.any(String) });
  });
});

describe("who can do what", () => {
  it("viewers only get the tools that read, and a write tool is refused", async () => {
    const names = askToolsFor(false).map((t) => t.name);
    expect(names).toEqual(ASK_TOOLS.filter((t) => !t.writes).map((t) => t.name));
    expect(names).not.toContain("log_km");
    const r = await run("log_km", { vehicle: "CR-V", km: 1 }, ctx(fleet(), false));
    expect(r.proposal).toBeUndefined();
    expect(r.output).toMatchObject({ error: expect.any(String) });
    expect(askRules(fleet(), false)).toMatch(/can't change anything/);
  });

  it("the page only sends to Fleet's own routes, never a DELETE", () => {
    const id = UUIDS.crv;
    expect(isAskRequest({ method: "POST", path: `/api/vehicles/fleet/vehicles/${id}/km`, body: {} })).toBe(true);
    expect(isAskRequest({ method: "DELETE", path: `/api/vehicles/fleet/visits/${id}`, body: {} })).toBe(false);
    expect(isAskRequest({ method: "POST", path: "/api/admin/invite-user", body: {} })).toBe(false);
    expect(isAskRequest({ method: "POST", path: "/api/vehicles/fleet/vehicles/crv/km", body: {} })).toBe(false);
    expect(isAskRequest({ method: "PATCH", path: `/api/vehicles/fleet/vehicles/${id}/../../x`, body: {} })).toBe(false);
    expect(isAskLink({ href: "https://example.com", label: "x" })).toBe(false);
    expect(isAskLink({ href: "/bookings/vehicles/new?date=2026-12-01", label: "x" })).toBe(true);
  });
});

describe("the snapshot", () => {
  it("has every vehicle, today's list and the bookings, and no ids the user would see", () => {
    const s = askSnapshot(fleet(), { coordinator: "Pieter" });
    expect(s.today).toBe(TODAY);
    expect(s.vehicles).toHaveLength(6);
    expect(s.vehicleCoordinator).toBe("Pieter");
    expect(s.bookings.some((b) => b.vehicle === "Honda CR-V")).toBe(true);
    expect(JSON.stringify(s).length).toBeLessThan(40_000); // fits comfortably in a prompt
  });
});

// ── The loop, with a fake Claude ────────────────────────────

const usage = { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const msg = (content: unknown[], stop_reason: string) => ({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason, usage }) as never;
const fake = (...replies: ReturnType<typeof msg>[]) => {
  const seen: Parameters<CreateMessage>[0][] = [];
  const create: CreateMessage = async (p) => (seen.push(structuredClone(p)), replies.shift()!);
  return { create, seen };
};

describe("answerAsk", () => {
  const q = [{ role: "user" as const, content: "Log 312 700 km for the CR-V" }];

  it("runs the tool, returns its proposal, and tells Claude nothing was saved", async () => {
    const { create, seen } = fake(
      msg([{ type: "thinking", thinking: "…", signature: "s" }, { type: "tool_use", id: "t1", name: "log_km", input: { vehicle: "CR-V", km: 312700 } }], "tool_use"),
      msg([{ type: "text", text: "Tap Log it to save 312 700 km for the CR-V." }], "end_turn")
    );
    const a = await answerAsk({ F: fleet(), canManage: true, messages: q, deps, create });
    expect(a.answer).toMatch(/Tap Log it/);
    expect(a.proposals).toHaveLength(1);
    expect(a.proposals[0].request.path).toMatch(/\/km$/);
    expect(a.inputTokens).toBe(200);
    // The second call carries the thinking block back, then the tool result.
    const second = seen[1].messages;
    expect((second[1].content as { type: string }[])[0].type).toBe("thinking");
    const result = (second[2].content as { content: string }[])[0].content;
    expect(JSON.parse(result)).toMatchObject({ proposed: true, notSavedUntil: "the user taps “Log it”" });
    // Rules are cached; the live data comes after the breakpoint.
    expect(seen[0].system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(seen[0].system[1].text).toMatch(/^FLEET DATA/);
  });

  it("a refusal drops the answer and anything proposed on the way", async () => {
    const { create } = fake(
      msg([{ type: "tool_use", id: "t1", name: "log_km", input: { vehicle: "CR-V", km: 312700 } }], "tool_use"),
      msg([{ type: "text", text: "partial" }], "refusal")
    );
    const a = await answerAsk({ F: fleet(), canManage: true, messages: q, deps, create });
    expect(a.answer).toMatch(/couldn’t answer/);
    expect(a.proposals).toEqual([]);
  });

  it("at most three changes per answer; errors go back to Claude as errors", async () => {
    const uses = [1, 2, 3, 4].map((n) => ({ type: "tool_use", id: `t${n}`, name: "log_km", input: { vehicle: "Kombi", km: 300000 + n } }));
    const { create, seen } = fake(
      msg([...uses, { type: "tool_use", id: "t5", name: "log_km", input: { vehicle: "Toyota", km: 1 } }], "tool_use"),
      msg([{ type: "text", text: "Done." }], "end_turn")
    );
    const a = await answerAsk({ F: fleet(), canManage: true, messages: q, deps, create });
    expect(a.proposals).toHaveLength(3);
    const results = seen[1].messages[2].content as { is_error?: boolean }[];
    expect(results.map((r) => !!r.is_error)).toEqual([false, false, false, true, true]);
  });
});

describe("parseAskMessages", () => {
  it("needs the conversation to end with the user, and joins two turns from the same side", () => {
    expect(parseAskMessages([])).toBeNull();
    expect(parseAskMessages([{ role: "assistant", content: "hi" }])).toBeNull();
    expect(parseAskMessages([{ role: "system", content: "x" }])).toBeNull();
    expect(
      parseAskMessages([
        { role: "assistant", content: "Welcome" },
        { role: "user", content: "a" },
        { role: "user", content: "b" },
      ])
    ).toEqual([{ role: "user", content: "a\n\nb" }]);
  });
});

// ── Keeping Ask in step with Fleet ──────────────────────────
// Every Fleet route that changes something is either one Ask can propose (ASK_ROUTES), or
// listed here with the reason it isn't. A new route fails this test until someone decides:
// add a tool (tools.ts) and its route (requests.ts), or add a line here. CLAUDE.md, Fleet.
const NOT_IN_ASK: Record<string, string> = {
  "POST /api/vehicles/fleet/ask": "Ask itself.",
  "PUT /api/vehicles/fleet/drafts/[vehicleId]": "Inspection drafts are saved by the inspection form.",
  "POST /api/vehicles/fleet/files": "Photos and files are added on the page; Ask can't attach files.",
  "POST /api/vehicles/fleet/inspections/[id]/files": "Adding files to a saved inspection happens on its page; Ask can't attach files.",
  "POST /api/vehicles/fleet/guide": "The Guide's own progress.",
  "POST /api/vehicles/fleet/inspections": "Inspections are done on the form: start_inspection links to it.",
  "POST /api/vehicles/fleet/notices": "Messages a person who booked: left to the Calendar's Let them know button for now.",
  "POST /api/vehicles/fleet/out-of-action": "Puts a booking on hold or cancels it and tells the booker: left to the page for now.",
  "POST /api/vehicles/fleet/providers": "Adding a workshop: rare, done on Workshops.",
  "PUT /api/vehicles/fleet/providers/[id]": "Changing a workshop: rare, done on Workshops.",
  "POST /api/vehicles/fleet/time": "The time tracker logs itself.",
  "POST /api/vehicles/fleet/trips/move": "Moves a booking to another vehicle and tells the booker: left to the Calendar for now.",
};

describe("Ask covers every Fleet change, or says why not", () => {
  const root = path.resolve(__dirname, "../../../app/api/vehicles/fleet");
  const routes: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "route.ts") {
        const src = fs.readFileSync(p, "utf8");
        const url = "/api/vehicles/fleet" + path.dirname(p).slice(root.length).split(path.sep).join("/");
        for (const m of src.matchAll(/export async function (POST|PUT|PATCH|DELETE)\b/g)) routes.push(`${m[1]} ${url}`);
      }
    }
  };
  walk(root);

  it("found the routes", () => expect(routes.length).toBeGreaterThan(15));

  it.each(routes)("%s", (route) => {
    const [method, url] = route.split(" ");
    if (method === "DELETE") return; // Ask never deletes.
    const sample = url.replace(/\[[^\]]+\]/g, UUIDS.crv);
    const covered = ASK_ROUTES.some((r) => r.method === method && r.path.test(sample));
    expect(covered || route in NOT_IN_ASK, `${route}: give Ask a tool for it, or add it to NOT_IN_ASK with the reason`).toBe(true);
    expect(covered && route in NOT_IN_ASK, `${route} is in both ASK_ROUTES and NOT_IN_ASK`).toBe(false);
  });

  it("every route Ask can send to still exists", () => {
    for (const r of ASK_ROUTES) {
      const hit = routes.some((x) => {
        const [m, u] = x.split(" ");
        return m === r.method && r.path.test(u.replace(/\[[^\]]+\]/g, UUIDS.crv));
      });
      expect(hit, `${r.method} ${r.path}`).toBe(true);
    }
  });
});
