import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing in these tests may reach Slack or Resend.
const h = vi.hoisted(() => ({
  openConversation: vi.fn(async (id: string) => ({ ok: true, channel: { id: `D-${id}` } })),
  postMessage: vi.fn(async () => ({ ok: true, ts: "1" })),
  lookupUserByEmail: vi.fn(async () => ({ ok: false, error: "users_not_found" })),
  sendTransactional: vi.fn(async () => ({ ok: true as const, id: "email-1" })),
}));
vi.mock("@/lib/slack/client", () => ({
  openConversation: h.openConversation,
  postMessage: h.postMessage,
  lookupUserByEmail: h.lookupUserByEmail,
}));
vi.mock("@/lib/email/send-transactional", () => ({ sendTransactional: h.sendTransactional }));

import { JADEN_USER_ID } from "@/lib/prayer-sets/constants";
import { schemaDb, type FakeDb } from "@/lib/prayer-sets/__tests__/fake-db";
import { ServiceError } from "@/lib/prayer-sets/errors";
import { getMyAvailability, listAvailability, managerSetAvailability, pendingAvailability, submitMyAvailability } from "./prayer-sets-availability";
import { getGrid, loadRotationContext, subCandidates, updateSlot } from "./prayer-sets-grid";
import { loadExportInput } from "./prayer-sets-export";
import { dmHubUsers } from "./prayer-sets-notify";
import { importPeople, listPeople } from "./prayer-sets-people";
import { runPrayerSetReminders } from "./prayer-sets-reminders";
import { createRotation, updateRotation } from "./prayer-sets-rotations";
import { claimSubRequest, createSubRequest, listSubRequests, resolveSubRequest } from "./prayer-sets-sub-requests";

const MANAGER = "11111111-1111-4111-8111-111111111111";
const U_KEYS = "22222222-2222-4222-8222-222222222222";
const U_KEYS2 = "33333333-3333-4333-8333-333333333333";
const U_VOX = "44444444-4444-4444-8444-444444444444";

const P_KEYS = "aaaaaaaa-0000-4000-8000-000000000001";
const P_KEYS2 = "aaaaaaaa-0000-4000-8000-000000000002";
const P_VOX = "aaaaaaaa-0000-4000-8000-000000000003";
const P_NOACCOUNT = "aaaaaaaa-0000-4000-8000-000000000004";
const P_INELIGIBLE = "aaaaaaaa-0000-4000-8000-000000000005";

function people() {
  const base = {
    email: null,
    pco_person_id: null,
    in_pco: true,
    evaluation_level: "prayer_set",
    current_team: null,
    added_by: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
  return [
    { ...base, id: P_KEYS, user_id: U_KEYS, display_name: "Kara Keys", eligible: true, cleared_positions: ["keys"], carry_over_notes: "training toward MD" },
    { ...base, id: P_KEYS2, user_id: U_KEYS2, display_name: "Ken Keys", eligible: true, cleared_positions: [], carry_over_notes: null },
    { ...base, id: P_VOX, user_id: U_VOX, display_name: "Vera Vocals", eligible: true, cleared_positions: ["vocals"], carry_over_notes: null },
    { ...base, id: P_NOACCOUNT, user_id: null, display_name: "Nico NoAccount", eligible: true, cleared_positions: ["keys"], carry_over_notes: null },
    { ...base, id: P_INELIGIBLE, user_id: null, display_name: "Ivy Ineligible", eligible: false, cleared_positions: ["keys"], carry_over_notes: null },
  ];
}

function freshDb(extra: Record<string, Record<string, unknown>[]> = {}): FakeDb {
  return schemaDb({
    tables: {
      prayer_set_people: people(),
      prayer_room_qualifications: [{ user_id: U_KEYS2, seat_type_id: "keys", state: "in_training" }],
      users: [
        { id: JADEN_USER_ID, email: "jaden@example.com", slack_user_id: "UJADEN" },
        { id: U_KEYS, email: "kara@example.com", slack_user_id: "UKARA" },
        { id: U_KEYS2, email: "ken@example.com", slack_user_id: null },
        { id: U_VOX, email: "vera@example.com", slack_user_id: null },
        { id: MANAGER, email: "manager@example.com", slack_user_id: null },
      ],
      ...extra,
    },
  });
}

const Q1 = {
  name: "Q1 2027",
  start_date: "2027-01-12",
  end_date: "2027-02-05",
  week1_colour: "blue" as const,
  form_opens_at: "2027-01-01T06:00:00.000Z",
  form_closes_at: "2027-01-08T21:59:00.000Z",
  gate_enabled: false,
};

beforeEach(() => {
  vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test");
  vi.stubEnv("PRAYER_SET_SUB_NOTIFY_USER_IDS", "");
  h.openConversation.mockClear();
  h.postMessage.mockClear();
  h.lookupUserByEmail.mockClear();
  h.sendTransactional.mockReset();
  h.sendTransactional.mockImplementation(async () => ({ ok: true as const, id: "email-1" }));
});
afterEach(() => vi.unstubAllEnvs());

async function q1(db: FakeDb) {
  const created = await createRotation(db, Q1, MANAGER);
  return created;
}

describe("rotations", () => {
  it("creates dates and an empty grid; Thursdays are WL / vocals / keys only; gate off", async () => {
    const db = freshDb();
    const { rotation, dates, slot_count } = await q1(db);
    expect(rotation.gate_enabled).toBe(false);
    expect(rotation.status).toBe("draft");
    expect(dates).toHaveLength(16);
    // 12 Tue/Wed/Fri × 9 cells + 4 Thursdays × 4 cells.
    expect(slot_count).toBe(12 * 9 + 4 * 4);
    const thuIds = new Set(dates.filter((d) => d.weekday === "thu").map((d) => d.id));
    const thuPositions = new Set(db.tables.prayer_set_slots.filter((s) => thuIds.has(s.date_id as string)).map((s) => s.position_id));
    expect([...thuPositions].sort()).toEqual(["keys", "vocals", "worship_leader"]);
  });

  it("deletes the rotation again when the grid can't be created", async () => {
    const db = schemaDb({
      tables: { prayer_set_people: [] },
      failures: { "prayer_set_slots:insert": { code: "23514", message: "check failed" } },
    });
    await expect(createRotation(db, Q1, MANAGER)).rejects.toBeInstanceOf(ServiceError);
    expect(db.tables.prayer_set_rotations).toHaveLength(0);
  });

  it("moving to availability_open seeds a pending row for every eligible person, once", async () => {
    const db = freshDb();
    const { rotation } = await q1(db);
    // One person answered already (e.g. via Slack) — must not be overwritten.
    db.tables.prayer_set_availability = [
      { id: "a0", rotation_id: rotation.id, person_id: P_VOX, source: "slack", submitted_at: "2027-01-02T00:00:00Z", can_serve: false, reminder_sent_at: {} },
    ];
    const first = await updateRotation(db, rotation.id, { status: "availability_open" }, MANAGER);
    expect(first.seeded).toBe(3); // Kara, Ken, Nico (not Ivy: ineligible; not Vera: answered)
    const rows = db.tables.prayer_set_availability;
    expect(rows.find((r) => r.person_id === P_VOX)).toMatchObject({ source: "slack", can_serve: false });
    expect(rows.filter((r) => r.person_id !== P_VOX).every((r) => r.submitted_at === null)).toBe(true);
    expect(rows.some((r) => r.person_id === P_INELIGIBLE)).toBe(false);
    const again = await updateRotation(db, rotation.id, { status: "availability_open" }, MANAGER);
    expect(again.seeded).toBe(0);
  });

  it("stamps finalized_at / finalized_by on final", async () => {
    const db = freshDb();
    const { rotation } = await q1(db);
    const out = await updateRotation(db, rotation.id, { status: "final" }, MANAGER);
    expect(out.rotation.finalized_by).toBe(MANAGER);
    expect(out.rotation.finalized_at).toBeTruthy();
  });

  it("replacing dates removes cells of dropped dates and adds cells for new ones", async () => {
    const db = freshDb();
    const { rotation } = await q1(db);
    const out = await updateRotation(db, rotation.id, { dates: [{ date: "2027-01-12" }, { date: "2027-01-14" }] }, MANAGER);
    expect(out.dates_changed).toMatchObject({ removed: 14, added: 0 });
    expect(db.tables.prayer_set_rotation_dates.filter((d) => d.rotation_id === rotation.id)).toHaveLength(2);
  });
});

async function openRotationWithAnswers(db: FakeDb) {
  const { rotation, dates } = await q1(db);
  await updateRotation(db, rotation.id, { status: "availability_open" }, MANAGER);
  const answer = (person_id: string, over: Record<string, unknown>) => {
    const row = db.tables.prayer_set_availability.find((r) => r.person_id === person_id && r.rotation_id === rotation.id)!;
    Object.assign(row, { can_serve: true, available_days: ["tue", "thu"], positions: ["keys"], away_ranges: [], submitted_at: "2027-01-03T00:00:00Z", ...over });
  };
  answer(P_KEYS, {});
  answer(P_KEYS2, { away_ranges: ["[2027-01-19,2027-01-20)"] }); // away Tue 19 Jan
  answer(P_NOACCOUNT, { available_days: ["wed"] });
  return { rotation, dates };
}

describe("grid and sub finder", () => {
  it("offers only eligible, can-serve, free, not-away, cleared people", async () => {
    const db = freshDb();
    const { rotation, dates } = await openRotationWithAnswers(db);
    const grid = await getGrid(db, rotation.id);
    const tue12 = dates.find((d) => d.set_date === "2027-01-12")!;
    const tue19 = dates.find((d) => d.set_date === "2027-01-19")!;
    const keysCell = (dateId: string) => grid.slots.find((s) => s.date_id === dateId && s.position_id === "keys")!;
    const names = (dateId: string) => (grid.optionsBySlotId[keysCell(dateId).id] as { display_name: string }[]).map((o) => o.display_name);
    expect(names(tue12.id)).toEqual(["Kara Keys", "Ken Keys"]); // Ken cleared via in_training seat
    expect(names(tue19.id)).toEqual(["Kara Keys"]); // Ken away
    const opt = (grid.optionsBySlotId[keysCell(tue12.id).id] as Record<string, unknown>[]).find((o) => o.display_name === "Ken Keys");
    expect(opt).toMatchObject({ cleared_via: "in_training", qualification: "in_training", evaluation_level: "prayer_set" });
    expect(JSON.stringify(grid)).not.toContain("training toward MD");
  });

  it("assigning is informational (no rule checks) and stays inside the rotation", async () => {
    const db = freshDb();
    const { rotation } = await openRotationWithAnswers(db);
    const cell = db.tables.prayer_set_slots.find((s) => s.rotation_id === rotation.id && s.position_id === "md")!;
    // Ivy is ineligible and not cleared for MD — still allowed.
    const slot = await updateSlot(db, MANAGER, rotation.id, cell.id as string, { person_id: P_INELIGIBLE });
    expect(slot.person_id).toBe(P_INELIGIBLE);
    await expect(updateSlot(db, MANAGER, "00000000-0000-4000-8000-0000000fffff", cell.id as string, { is_open: true })).rejects.toMatchObject({ status: 404 });
  });

  it("sub finder leaves out anyone already on a set that date", async () => {
    const db = freshDb();
    const { rotation, dates } = await openRotationWithAnswers(db);
    const tue12 = dates.find((d) => d.set_date === "2027-01-12")!;
    const wl = db.tables.prayer_set_slots.find((s) => s.date_id === tue12.id && s.position_id === "worship_leader")!;
    wl.person_id = P_KEYS;
    const ctx = await loadRotationContext(db, rotation.id);
    expect(subCandidates(ctx, "2027-01-12", "keys").map((c) => c.person_id)).toEqual([P_KEYS2]);
    expect(() => subCandidates(ctx, "2027-01-13", "drums")).toThrow();
  });
});

describe("eligible list and member-facing reads", () => {
  it("managers get carry_over_notes and seat qualifications", async () => {
    const db = freshDb();
    const { people: list, positions } = await listPeople(db);
    expect(positions).toHaveLength(8);
    const kara = list.find((p) => p.id === P_KEYS)!;
    expect(kara.carry_over_notes).toBe("training toward MD");
    const ken = list.find((p) => p.id === P_KEYS2)!;
    expect(ken.seat_qualifications.keys).toBe("in_training");
    expect(ken.seat_qualifications.violin).toBe("not_evaluated");
    expect(list.find((p) => p.id === P_NOACCOUNT)!.seat_qualifications).toEqual({});
  });

  it("a member's own form never includes carry_over_notes", async () => {
    const db = freshDb();
    const { rotation } = await openRotationWithAnswers(db);
    const mine = await getMyAvailability(db, U_KEYS, rotation.id);
    expect(mine.person).not.toHaveProperty("carry_over_notes");
    expect(JSON.stringify(mine)).not.toContain("training toward MD");
    expect(mine.availability).not.toHaveProperty("reminder_sent_at");
    expect(mine.open).toBe(true);
    await expect(getMyAvailability(db, MANAGER, rotation.id)).rejects.toMatchObject({ status: 404 });
  });

  it("member submit: hub source, stamped submitted_at; refused once the form is closed", async () => {
    const db = freshDb();
    const { rotation } = await openRotationWithAnswers(db);
    const saved = await submitMyAvailability(db, U_VOX, rotation.id, {
      can_serve: true,
      available_days: ["wed"],
      positions: ["vocals"],
      commitment_accepted: true,
      away_ranges: ["[2027-01-26,2027-01-29]"],
    });
    expect(saved).toMatchObject({ source: "hub", available_days: ["wed"] });
    expect(saved.submitted_at).toBeTruthy();
    await expect(submitMyAvailability(db, U_VOX, rotation.id, { can_serve: true, available_days: ["wed"] })).rejects.toMatchObject({ status: 400 });
    await updateRotation(db, rotation.id, { status: "building" }, MANAGER);
    await expect(
      submitMyAvailability(db, U_VOX, rotation.id, { can_serve: false })
    ).rejects.toMatchObject({ status: 409 });
  });

  it("managers record a Slack answer with its source", async () => {
    const db = freshDb();
    const { rotation } = await openRotationWithAnswers(db);
    const row = await managerSetAvailability(db, MANAGER, rotation.id, P_VOX, "slack", { can_serve: true, available_days: ["fri"] });
    expect(row).toMatchObject({ source: "slack", entered_by: MANAGER, available_days: ["fri"] });
    const list = await listAvailability(db, rotation.id);
    expect(list.counts).toMatchObject({ submitted: 4, pending: 0 });
  });

  it("the pending gate fails open", async () => {
    expect(await pendingAvailability(schemaDb())).toEqual([]);
    expect(await pendingAvailability(schemaDb({ rpc: { prayer_set_pending_availability: () => [{ rotation_id: "r" }] } }))).toEqual([{ rotation_id: "r" }]);
    expect(
      await pendingAvailability({ rpc: async () => { throw new Error("boom"); } })
    ).toEqual([]);
  });

  it("import updates by email, adds new people and links Hub accounts by email", async () => {
    const db = freshDb({ users: [{ id: "55555555-5555-4555-8555-555555555555", email: "new@example.com", slack_user_id: null }] });
    db.tables.prayer_set_people.find((p) => p.id === P_KEYS)!.email = "kara@example.com";
    const out = await importPeople(
      db,
      db,
      [
        { display_name: "Kara K.", email: "KARA@example.com", evaluation_level: "Ministry Nights" },
        { display_name: "New Person", email: "new@example.com", evaluation_level: "Prayer sets", cleared_positions: "Vocals; Drums" },
        { display_name: "", email: "x@example.com" },
      ],
      MANAGER
    );
    expect(out).toMatchObject({ created: 1, updated: 1, linked: 1 });
    expect(out.errors).toEqual([{ row: 3, error: "Missing name" }]);
    expect(out.warnings[0].warning).toContain("Drums");
    const kara = db.tables.prayer_set_people.find((p) => p.id === P_KEYS)!;
    expect(kara).toMatchObject({ evaluation_level: "ministry_night", display_name: "Kara Keys" });
    expect(db.tables.prayer_set_people.find((p) => p.display_name === "New Person")).toMatchObject({
      user_id: "55555555-5555-4555-8555-555555555555",
      cleared_positions: ["vocals"],
      added_by: MANAGER,
    });
  });
});

describe("export", () => {
  it("is refused until the rotation is final", async () => {
    const db = freshDb();
    const { rotation } = await q1(db);
    await expect(loadExportInput(db, rotation.id)).rejects.toMatchObject({ status: 409 });
    await updateRotation(db, rotation.id, { status: "final" }, MANAGER);
    const input = await loadExportInput(db, rotation.id);
    expect(input.dates).toHaveLength(16);
  });
});

describe("sub requests", () => {
  async function finalWithKaraOnTue12(db: FakeDb) {
    const { rotation, dates } = await openRotationWithAnswers(db);
    const tue12 = dates.find((d) => d.set_date === "2027-01-12")!;
    const cell = db.tables.prayer_set_slots.find((s) => s.date_id === tue12.id && s.position_id === "keys")!;
    cell.person_id = P_KEYS;
    await updateRotation(db, rotation.id, { status: "final" }, MANAGER);
    return { rotation, cell };
  }

  it("posted → Jaden (only) gets a Slack DM; one open request per cell", async () => {
    const db = freshDb();
    const { cell } = await finalWithKaraOnTue12(db);
    const out = await createSubRequest(db, db, { userId: U_KEYS, isManager: false, slotId: cell.id as string, reason: "Away" });
    expect(out.request.status).toBe("open");
    expect(out.notified.sent).toBe(1);
    expect(h.openConversation).toHaveBeenCalledTimes(1);
    expect(h.openConversation).toHaveBeenCalledWith("UJADEN");
    expect(h.postMessage.mock.calls[0]).toBeDefined();
    const text = (h.postMessage.mock.calls[0] as unknown as [{ text: string }])[0].text;
    expect(text).toContain("Kara Keys needs a sub for Keys on Tue 12 Jan 2027 (Blue)");
    await expect(createSubRequest(db, db, { userId: U_KEYS, isManager: false, slotId: cell.id as string, reason: null })).rejects.toMatchObject({ status: 409 });
  });

  it("only the person on the cell (or a manager) can ask, and only on a final rotation", async () => {
    const db = freshDb();
    const { cell } = await finalWithKaraOnTue12(db);
    await expect(createSubRequest(db, db, { userId: U_VOX, isManager: false, slotId: cell.id as string, reason: null })).rejects.toMatchObject({ status: 403 });
    const db2 = freshDb();
    const { dates } = await openRotationWithAnswers(db2);
    const c2 = db2.tables.prayer_set_slots.find((s) => s.date_id === dates[0].id && s.position_id === "keys")!;
    c2.person_id = P_KEYS;
    await expect(createSubRequest(db2, db2, { userId: U_KEYS, isManager: false, slotId: c2.id as string, reason: null })).rejects.toMatchObject({ status: 409 });
  });

  it("claim: only someone the sub finder offers; Jaden is told; manager fills the cell", async () => {
    const db = freshDb();
    const { cell } = await finalWithKaraOnTue12(db);
    const { request } = await createSubRequest(db, db, { userId: U_KEYS, isManager: false, slotId: cell.id as string, reason: null });
    h.openConversation.mockClear();

    // Vera isn't cleared for keys.
    await expect(claimSubRequest(db, db, { userId: U_VOX, isManager: false, requestId: request.id })).rejects.toMatchObject({ status: 403 });
    // Kara can't claim her own.
    await expect(claimSubRequest(db, db, { userId: U_KEYS, isManager: false, requestId: request.id })).rejects.toMatchObject({ status: 400 });

    const listed = await listSubRequests(db, db, { userId: U_KEYS2, isManager: false });
    expect(listed[0]).toMatchObject({ can_claim: true, slot: { position_id: "keys", date: "2027-01-12", person_name: "Kara Keys" } });

    const claimed = await claimSubRequest(db, db, { userId: U_KEYS2, isManager: false, requestId: request.id });
    expect(claimed.request).toMatchObject({ status: "claimed", claimed_by_person_id: P_KEYS2 });
    expect(h.openConversation).toHaveBeenCalledWith("UJADEN");
    const text = (h.postMessage.mock.calls.at(-1) as unknown as [{ text: string }])[0].text;
    expect(text).toContain("Ken Keys will cover Kara Keys's Keys");

    await expect(resolveSubRequest(db, db, { userId: U_KEYS2, isManager: false, requestId: request.id, action: "fill" })).rejects.toMatchObject({ status: 403 });
    const filled = await resolveSubRequest(db, db, { userId: MANAGER, isManager: true, requestId: request.id, action: "fill" });
    expect(filled).toMatchObject({ slot_updated: true, request: { status: "filled", resolved_by: MANAGER } });
    expect(db.tables.prayer_set_slots.find((s) => s.id === cell.id)!.person_id).toBe(P_KEYS2);
    await expect(resolveSubRequest(db, db, { userId: MANAGER, isManager: true, requestId: request.id, action: "cancel" })).rejects.toMatchObject({ status: 409 });
  });

  it("the requester can cancel their own open request; others can't", async () => {
    const db = freshDb();
    const { cell } = await finalWithKaraOnTue12(db);
    const { request } = await createSubRequest(db, db, { userId: U_KEYS, isManager: false, slotId: cell.id as string, reason: null });
    await expect(resolveSubRequest(db, db, { userId: U_VOX, isManager: false, requestId: request.id, action: "cancel" })).rejects.toMatchObject({ status: 403 });
    const out = await resolveSubRequest(db, db, { userId: U_KEYS, isManager: false, requestId: request.id, action: "cancel" });
    expect(out.request.status).toBe("cancelled");
    expect(out.request.resolved_by).toBeNull();
  });

  it("Slack not configured: nothing is called, the request still works", async () => {
    vi.stubEnv("SLACK_BOT_TOKEN", "");
    const res = await dmHubUsers(freshDb(), [JADEN_USER_ID], "hi");
    expect(res).toMatchObject({ sent: 0, skipped: 1, reason: "slack_not_configured" });
    expect(h.openConversation).not.toHaveBeenCalled();
  });

  it("the recipients can be overridden by env (still never worship leaders by default)", async () => {
    vi.stubEnv("PRAYER_SET_SUB_NOTIFY_USER_IDS", `${U_KEYS}, not-a-uuid`);
    const db = freshDb();
    const { cell } = await finalWithKaraOnTue12(db);
    await createSubRequest(db, db, { userId: U_KEYS, isManager: false, slotId: cell.id as string, reason: null });
    expect(h.openConversation).toHaveBeenCalledWith("UKARA");
    expect(h.openConversation).not.toHaveBeenCalledWith("UJADEN");
  });
});

describe("availability reminders", () => {
  async function gatedOpen(db: FakeDb, gate = true) {
    const { rotation } = await q1(db);
    await updateRotation(db, rotation.id, { status: "availability_open", gate_enabled: gate }, MANAGER);
    // Vera answered; Kara, Ken (linked) and Nico (no account) are pending.
    db.tables.prayer_set_availability.push({
      id: "answered",
      rotation_id: rotation.id,
      person_id: P_VOX,
      submitted_at: "2027-01-02T00:00:00Z",
      reminder_sent_at: {},
    });
    db.tables.prayer_set_availability = db.tables.prayer_set_availability.filter(
      (r) => !(r.person_id === P_VOX && r.id !== "answered")
    );
    return rotation;
  }
  const at3 = new Date("2027-01-05T06:00:00Z"); // 3 days before close (SAST)
  const ON = { PRAYER_SET_REMINDERS_ENABLED: "1" } as unknown as NodeJS.ProcessEnv;

  it("sends nothing unless PRAYER_SET_REMINDERS_ENABLED=1", async () => {
    const db = freshDb();
    await gatedOpen(db);
    const out = await runPrayerSetReminders(db, { now: at3, env: {} as NodeJS.ProcessEnv });
    expect(out).toMatchObject({ enabled: false, sent: 0 });
    expect(h.sendTransactional).not.toHaveBeenCalled();
    expect(h.postMessage).not.toHaveBeenCalled();
  });

  it("sends nothing when the rotation's gate is off", async () => {
    const db = freshDb();
    const rotation = await gatedOpen(db, false);
    const cron = await runPrayerSetReminders(db, { now: at3, env: ON });
    expect(cron.rotations).toEqual([]);
    const manual = await runPrayerSetReminders(db, { now: at3, env: ON, rotationId: rotation.id, mode: "manual" });
    expect(manual.rotations[0]).toMatchObject({ skipped: "gate_disabled", sent: 0 });
    expect(h.sendTransactional).not.toHaveBeenCalled();
  });

  it("reminds pending linked people by email (+ Slack when linked) and stamps the stage", async () => {
    const db = freshDb();
    const rotation = await gatedOpen(db);
    const out = await runPrayerSetReminders(db, { now: at3, env: ON });
    expect(out.sent).toBe(2); // Kara + Ken; not Vera (answered), not Nico (no account)
    expect(h.sendTransactional.mock.calls.map((c) => (c as unknown as [{ to: string }])[0].to).sort()).toEqual([
      "kara@example.com",
      "ken@example.com",
    ]);
    expect(h.openConversation).toHaveBeenCalledWith("UKARA");
    const stamped = db.tables.prayer_set_availability.filter((r) => r.rotation_id === rotation.id && r.reminder_sent_at && (r.reminder_sent_at as Record<string, string>)["3"]);
    expect(stamped.map((r) => r.person_id).sort()).toEqual([P_KEYS, P_KEYS2].sort());
    // Same day again: nothing new.
    h.sendTransactional.mockClear();
    const again = await runPrayerSetReminders(db, { now: at3, env: ON });
    expect(again.sent).toBe(0);
    expect(h.sendTransactional).not.toHaveBeenCalled();
  });

  it("a failed send is not stamped (retried next run); a suppressed email with no Slack is", async () => {
    const db = freshDb();
    const rotation = await gatedOpen(db);
    h.sendTransactional.mockImplementation((async (input: { to: string }) =>
      input.to === "ken@example.com"
        ? { ok: false as const, error: "suppressed", suppressed: true }
        : { ok: false as const, error: "provider down", suppressed: false }) as never);
    h.postMessage.mockImplementationOnce(async () => ({ ok: false, error: "channel_not_found" }) as never);
    const out = await runPrayerSetReminders(db, { now: at3, env: ON });
    expect(out.sent).toBe(0);
    const row = (pid: string) => db.tables.prayer_set_availability.find((r) => r.rotation_id === rotation.id && r.person_id === pid)!;
    expect((row(P_KEYS).reminder_sent_at as Record<string, string>)["3"]).toBeUndefined();
    expect((row(P_KEYS2).reminder_sent_at as Record<string, string>)["3"]).toBeTruthy();
  });

  it("manual trigger sends once per person per day", async () => {
    const db = freshDb();
    const rotation = await gatedOpen(db);
    const day = new Date("2027-01-03T08:00:00Z"); // no stage due yet
    expect((await runPrayerSetReminders(db, { now: day, env: ON })).sent).toBe(0);
    const first = await runPrayerSetReminders(db, { now: day, env: ON, rotationId: rotation.id, mode: "manual" });
    expect(first.sent).toBe(2);
    const second = await runPrayerSetReminders(db, { now: day, env: ON, rotationId: rotation.id, mode: "manual" });
    expect(second.sent).toBe(0);
  });
});
