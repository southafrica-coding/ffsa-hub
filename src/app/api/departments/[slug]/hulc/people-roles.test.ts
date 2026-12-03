import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mocks only: the department opener, the HULC viewer, Data's store
// functions and the invite helper. Data's RLS / RPCs are the real wall.
const open = vi.hoisted(() => ({ openDepartment: vi.fn() }));
vi.mock("@/lib/departments/internal/open", () => ({
  openDepartment: open.openDepartment,
  isOpened: (r: object) => !("response" in r),
}));

const viewerMock = vi.hoisted(() => ({ readHulcViewer: vi.fn() }));
vi.mock("@/lib/hulc/viewer", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/hulc/viewer")>()),
  readHulcViewer: viewerMock.readHulcViewer,
}));

const invite = vi.hoisted(() => ({ lookupInvitee: vi.fn(), prepareInvitee: vi.fn(), rollbackInvitee: vi.fn(), sendInviteEmail: vi.fn(), writeInviteGrant: vi.fn() }));
vi.mock("@/lib/hulc/invite", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/hulc/invite")>()),
  ...invite,
}));

const limiter = vi.hoisted(() => ({ hit: vi.fn() }));
vi.mock("@/lib/rate-limit", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/rate-limit")>()),
  getRateLimiter: () => ({ hit: limiter.hit }),
}));

const store = vi.hoisted(() => ({
  addNightHost: vi.fn(),
  extendGrant: vi.fn(),
  findLiveGrant: vi.fn(),
  getCampus: vi.fn(),
  getGrant: vi.fn(),
  getNightForHost: vi.fn(),
  insertGrant: vi.fn(),
  listGrantsForCampus: vi.fn(),
  logAccess: vi.fn(),
  logContact: vi.fn(),
  displayNames: vi.fn(),
  personAccess: vi.fn(),
  readPerson: vi.fn(),
  readPersonContact: vi.fn(),
  readPrayerNeeds: vi.fn(),
  readTimeline: vi.fn(),
  reverseOptOut: vi.fn(),
  revokeGrant: vi.fn(),
  setNextStep: vi.fn(),
  setStage: vi.fn(),
  userCards: vi.fn(),
}));
vi.mock("@/lib/hulc/store", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/hulc/store")>()),
  ...store,
}));

import { GET as personGET } from "./people/[personId]/route";
import { POST as stagePOST } from "./people/[personId]/stage/route";
import { POST as nextStepPOST } from "./people/[personId]/next-step/route";
import { POST as contactLogPOST } from "./people/[personId]/contact-log/route";
import { POST as reversePOST } from "./people/[personId]/reverse-opt-out/route";
import { GET as rolesGET, POST as rolesPOST } from "./roles/route";
import { POST as revokePOST } from "./roles/[roleId]/revoke/route";
import type { HulcRoleGrant, HulcViewer } from "@/lib/hulc/contract";

const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NEWBIE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAMPUS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REGION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const NIGHT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const PERSON = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const ROLE = "12121212-1212-4212-8212-121212121212";
const OTHER_CAMPUS = "34343434-3434-4434-8434-343434343434";

const ok = <T>(data: T) => ({ data, error: null });
const sqlstate = (code: string) => ({ data: null, error: { code, message: code } });

const grant = (role: HulcRoleGrant["role"], scopeType: HulcRoleGrant["scopeType"] = "campus", scopeId: string | null = CAMPUS): HulcRoleGrant => ({
  role, scopeType, scopeId, expiresAt: null,
});
const asViewer = (grants: HulcRoleGrant[], isFfsaAdmin = false): HulcViewer => ({ canUseHulcFollowUp: isFfsaAdmin || grants.length > 0, fieldOnly: false, isFfsaAdmin, grants });

const url = (path: string) => `https://hub.test/api/departments/hulk/hulc${path}`;
const get = (path: string) => new Request(url(path));
const post = (path: string, body: unknown) =>
  new Request(url(path), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve({ slug: "hulk", ...p }) });
async function json(res: Response) {
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const USER = { session: "user" };
const ADMIN = { session: "service" };

const personRow = (over: Record<string, unknown> = {}) => ({
  id: PERSON, campus_id: CAMPUS, first_name: "Lerato", last_name: "Mokoena", is_minor: false, school_name: null,
  year_of_study: null, residence: null, stage: "assigned", side_state: null, owner_user_id: ME, next_step: null,
  next_step_at: null, no_contact: false, opted_out_at: null, merged_into: null, first_source: "connect_card",
  created_at: "2026-12-02T18:00:00Z", responses: [{ response: "gave_life" }, { response: "gave_life" }], ...over,
});
const contactRow = { whatsapp_e164: "+27825550101", email: "l@example.com", shared_phone: false, guardian_name: null, guardian_whatsapp_e164: null, guardian_relationship: null };
const roleRow = (over: Record<string, unknown> = {}) => ({
  id: ROLE, user_id: NEWBIE, role: "core_team", scope_type: "campus", region_id: null, campus_id: CAMPUS, expires_at: null, revoked_at: null, ...over,
});

beforeEach(() => {
  vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
  vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false"); // the gate is on by default; these tests are not about it
  open.openDepartment.mockResolvedValue({ supabase: USER, admin: ADMIN, userId: ME, department: { slug: "hulk" }, access: {} });
  viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
  store.getCampus.mockImplementation(async (_c: unknown, id: string) => ok({ id, name: "Wits", region_id: REGION, is_active: true }));
  store.personAccess.mockResolvedValue(ok("full"));
  store.readPerson.mockResolvedValue(ok(personRow()));
  store.readPersonContact.mockResolvedValue(ok(contactRow));
  store.readPrayerNeeds.mockResolvedValue(ok([{ body: "For my family", created_at: "2026-12-02T18:00:00Z" }]));
  store.readTimeline.mockResolvedValue(
    ok([
      { kind: "stage_changed", from_value: "new", to_value: "assigned", created_at: "2026-12-02T18:05:00Z", actor_user_id: ME },
      { kind: "owner_changed", from_value: null, to_value: ME, created_at: "2026-12-02T18:04:00Z", actor_user_id: null },
    ])
  );
  store.userCards.mockImplementation(async (_c: unknown, ids: string[]) => {
    const all = new Map([
      [ME, { name: "Jack Kilman", email: "jack@example.com" }],
      [NEWBIE, { name: "Naledi Dube", email: "naledi@example.com" }],
    ]);
    return ok(new Map([...all].filter(([id]) => ids.includes(id))));
  });
  store.logAccess.mockResolvedValue(ok(true));
  // Data's hulc_display_names (484) with the caller's session: names only
  store.displayNames.mockImplementation(async (_c: unknown, ids: string[]) => {
    const all = new Map([[ME, "Jack Kilman"], [NEWBIE, "Naledi Dube"]]);
    return ok(new Map([...all].filter(([id]) => ids.includes(id))));
  });
  limiter.hit.mockResolvedValue({ allowed: true, remaining: 29, resetAt: new Date(Date.now() + 60_000) });
  invite.lookupInvitee.mockResolvedValue({ ok: true, email: "new@example.com", existing: null });
  invite.prepareInvitee.mockResolvedValue({ ok: true, invitee: { userId: NEWBIE, createdAuth: true, needsSetup: true } });
  invite.rollbackInvitee.mockResolvedValue(undefined);
  invite.sendInviteEmail.mockResolvedValue(true);
  invite.writeInviteGrant.mockImplementation(async (_c: unknown, input: Record<string, unknown>) =>
    ok({ grant: roleRow({ user_id: input.userId, role: input.role, campus_id: input.campusId, region_id: input.regionId, expires_at: input.expiresAt, granted_by: input.grantedBy, note: input.note, id: ROLE }), created: true })
  );
  store.getNightForHost.mockResolvedValue(ok({ id: NIGHT, campus_id: CAMPUS, starts_at: "2026-12-02T17:00:00Z", status: "open" }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("GET /people/:id", () => {
  it("full access: contact, wa.me link (placeholder), prayer and timeline, each logged first", async () => {
    const res = await json(await personGET(get(`/people/${PERSON}`), params({ personId: PERSON })));
    expect(res.status).toBe(200);
    const person = res.body.person as Record<string, unknown>;
    expect(person).toMatchObject({ access: "full", lastName: "Mokoena", responses: ["gave_life"], contact: { whatsapp: "+27825550101" } });
    expect(String(person.whatsappLink)).toMatch(/^https:\/\/wa\.me\/27825550101\?text=.*Jack.*PLACEHOLDER/);
    expect(person.prayerNeeds).toEqual([{ body: "For my family", createdAt: "2026-12-02T18:00:00Z" }]);
    expect(person.timeline).toHaveLength(2);
    // Names: campus, owner, and who did each thing (system rows have no actor).
    expect(person).toMatchObject({ campusName: "Wits", ownerName: "Jack Kilman" });
    expect(person.timeline).toMatchObject([
      { kind: "stage_changed", actorName: "Jack Kilman", fromName: null, toName: null },
      { kind: "owner_changed", actorName: null, fromName: null, toName: "Jack Kilman" },
    ]);
    // Only the ids on this timeline and the owner are looked up, by hulc_display_names with the caller's session; no users table read.
    expect(store.displayNames.mock.calls[0]![0]).toBe(USER);
    expect([...new Set(store.displayNames.mock.calls[0]![1] as string[])]).toEqual([ME]);
    expect(store.userCards).not.toHaveBeenCalled();
    expect(store.logAccess.mock.calls.map((c) => c[2])).toEqual(["view_person", "view_contact", "view_private"]);
    expect(store.logAccess.mock.calls[0]![0]).toBe(USER);
  });

  it("a failed contact or private log hides that data", async () => {
    store.logAccess.mockResolvedValueOnce(ok(true)).mockResolvedValueOnce(sqlstate("42501")).mockResolvedValueOnce(sqlstate("42501"));
    const person = (await json(await personGET(get(`/people/${PERSON}`), params({ personId: PERSON })))).body.person as Record<string, unknown>;
    expect(person).toMatchObject({ contact: null, whatsappLink: null, prayerNeeds: null });
  });

  it("a failed view_person log is an error, not an unlogged view", async () => {
    store.logAccess.mockResolvedValueOnce(sqlstate("42501"));
    expect((await personGET(get(`/people/${PERSON}`), params({ personId: PERSON }))).status).toBe(403);
    expect(store.readPersonContact).not.toHaveBeenCalled();
  });

  it("inbox / host access: initial only, no contact, prayer or timeline reads", async () => {
    store.personAccess.mockResolvedValueOnce(ok("inbox"));
    const person = (await json(await personGET(get(`/people/${PERSON}`), params({ personId: PERSON })))).body.person as Record<string, unknown>;
    expect(person).toMatchObject({ access: "inbox", lastName: "M.", contact: null, prayerNeeds: null, timeline: null, whatsappLink: null, campusName: "Wits", ownerName: null });
    expect(store.userCards).not.toHaveBeenCalled();
    expect(store.displayNames).not.toHaveBeenCalled();
    expect(store.readPersonContact).not.toHaveBeenCalled();
    expect(store.logAccess.mock.calls.map((c) => c[2])).toEqual(["view_person"]);
  });

  it("no link for a minor or an opted-out person; minors show no responses or prayer", async () => {
    store.readPerson.mockResolvedValueOnce(ok(personRow({ is_minor: true })));
    const minor = (await json(await personGET(get(`/people/${PERSON}`), params({ personId: PERSON })))).body.person as Record<string, unknown>;
    expect(minor).toMatchObject({ whatsappLink: null, responses: [], prayerNeeds: [] });
    store.readPerson.mockResolvedValueOnce(ok(personRow({ opted_out_at: "2026-12-02T19:00:00Z" })));
    const out = (await json(await personGET(get(`/people/${PERSON}`), params({ personId: PERSON })))).body.person as Record<string, unknown>;
    expect(out).toMatchObject({ optedOut: true, whatsappLink: null });
  });

  it("no wa.me link when the person is no_contact (nit 8)", async () => {
    store.readPerson.mockResolvedValueOnce(ok(personRow({ no_contact: true })));
    const noContact = (await json(await personGET(get(`/people/${PERSON}`), params({ personId: PERSON })))).body.person as Record<string, unknown>;
    expect(noContact.whatsappLink).toBeNull();
  });

  it("no access or no row is 404; a bad id is 404 with no read", async () => {
    store.personAccess.mockResolvedValueOnce(ok(null));
    expect((await personGET(get(`/people/${PERSON}`), params({ personId: PERSON }))).status).toBe(404);
    expect((await personGET(get("/people/nope"), params({ personId: "nope" }))).status).toBe(404);
    expect(store.logAccess).not.toHaveBeenCalled();
  });
});

describe("stage, next step, contact log (Data's 482 RPCs, caller's session)", () => {
  it("stage: valid values go to hulc_set_stage; a bad stage never reaches it", async () => {
    store.setStage.mockResolvedValueOnce(ok({ id: PERSON, stage: "connected", side_state: null, owner_user_id: ME }));
    const res = await json(await stagePOST(post(`/people/${PERSON}/stage`, { stage: "connected" }), params({ personId: PERSON })));
    expect(res).toMatchObject({ status: 200, body: { person: { id: PERSON, stage: "connected" } } });
    expect(store.setStage).toHaveBeenCalledWith(USER, PERSON, "connected", null);
    expect((await stagePOST(post(`/people/${PERSON}/stage`, { stage: "saved" }), params({ personId: PERSON }))).status).toBe(400);
    expect(store.setStage).toHaveBeenCalledTimes(1);
  });

  it("stage: sideState null keeps, 'clear' clears (483); an opted-out person is 409 opt_out_locked", async () => {
    store.setStage.mockResolvedValue(ok({ id: PERSON, stage: "connected", side_state: null, owner_user_id: ME }));
    await stagePOST(post(`/people/${PERSON}/stage`, { stage: "connected", sideState: "clear" }), params({ personId: PERSON }));
    expect(store.setStage).toHaveBeenLastCalledWith(USER, PERSON, "connected", "clear");
    await stagePOST(post(`/people/${PERSON}/stage`, { stage: "connected" }), params({ personId: PERSON }));
    expect(store.setStage).toHaveBeenLastCalledWith(USER, PERSON, "connected", null);
    store.setStage.mockResolvedValueOnce({ data: null, error: { code: "22023", message: "opt_out_locked: this person opted out" } });
    expect(await json(await stagePOST(post(`/people/${PERSON}/stage`, { stage: "connected" }), params({ personId: PERSON })))).toMatchObject({
      status: 409,
      body: { code: "opt_out_locked" },
    });
  });

  it("reverse opt-out: captain action with a required reason; Data's errors map through", async () => {
    expect((await reversePOST(post(`/people/${PERSON}/reverse-opt-out`, { reason: "  " }), params({ personId: PERSON }))).status).toBe(400);
    expect(store.reverseOptOut).not.toHaveBeenCalled();
    store.reverseOptOut.mockResolvedValueOnce(ok({ id: PERSON, stage: "assigned", side_state: null, owner_user_id: ME }));
    const res = await json(await reversePOST(post(`/people/${PERSON}/reverse-opt-out`, { reason: "Asked us to stay in touch" }), params({ personId: PERSON })));
    expect(res).toMatchObject({ status: 200, body: { person: { id: PERSON, sideState: null } } });
    expect(store.reverseOptOut).toHaveBeenCalledWith(USER, PERSON, "Asked us to stay in touch");
    // Sees the person but is not a captain: Data's 403 stays.
    store.reverseOptOut.mockResolvedValueOnce(sqlstate("42501"));
    expect((await reversePOST(post(`/people/${PERSON}/reverse-opt-out`, { reason: "x" }), params({ personId: PERSON }))).status).toBe(403);
    // Can't see the person at all: 404, never 403, and nothing is called.
    store.reverseOptOut.mockClear();
    store.personAccess.mockResolvedValueOnce(ok(null));
    expect((await reversePOST(post(`/people/${PERSON}/reverse-opt-out`, { reason: "x" }), params({ personId: PERSON }))).status).toBe(404);
    expect(store.reverseOptOut).not.toHaveBeenCalled();
    store.reverseOptOut.mockResolvedValueOnce(sqlstate("HU001"));
    expect((await reversePOST(post(`/people/${PERSON}/reverse-opt-out`, { reason: "x" }), params({ personId: PERSON }))).status).toBe(409);
  });

  it("stage: Data's errors map through (42501 → 403)", async () => {
    store.setStage.mockResolvedValueOnce(sqlstate("42501"));
    expect((await stagePOST(post(`/people/${PERSON}/stage`, { stage: "connected" }), params({ personId: PERSON }))).status).toBe(403);
  });

  it("next step: 1–200 chars or cleared; a date needs a step", async () => {
    store.setNextStep.mockResolvedValue(ok({ id: PERSON, next_step: "Coffee Thursday", next_step_at: "2026-12-04T10:00:00+02:00" }));
    const res = await json(await nextStepPOST(post(`/people/${PERSON}/next-step`, { nextStep: " Coffee Thursday ", nextStepAt: "2026-12-04T10:00:00+02:00" }), params({ personId: PERSON })));
    expect(res).toMatchObject({ status: 200, body: { person: { nextStep: "Coffee Thursday" } } });
    expect(store.setNextStep).toHaveBeenCalledWith(USER, PERSON, "Coffee Thursday", "2026-12-04T10:00:00+02:00");
    await nextStepPOST(post(`/people/${PERSON}/next-step`, { nextStep: "" }), params({ personId: PERSON }));
    expect(store.setNextStep).toHaveBeenLastCalledWith(USER, PERSON, null, null);
    expect((await nextStepPOST(post(`/people/${PERSON}/next-step`, { nextStep: "x".repeat(201) }), params({ personId: PERSON }))).status).toBe(400);
    expect((await nextStepPOST(post(`/people/${PERSON}/next-step`, { nextStep: null, nextStepAt: "2026-12-04T10:00:00Z" }), params({ personId: PERSON }))).status).toBe(400);
    expect(store.setNextStep).toHaveBeenCalledTimes(2);
  });

  it("contact log: 201 with the id and the person's new state; note ≤ 500", async () => {
    store.logContact.mockResolvedValueOnce(ok("log-1"));
    store.readPerson.mockResolvedValueOnce(ok(personRow({ stage: "contacted" })));
    const res = await json(await contactLogPOST(post(`/people/${PERSON}/contact-log`, { channel: "whatsapp", note: "Said hi" }), params({ personId: PERSON })));
    expect(res).toMatchObject({ status: 201, body: { contactLogId: "log-1", person: { stage: "contacted" } } });
    expect(store.logContact).toHaveBeenCalledWith(USER, { personId: PERSON, channel: "whatsapp", note: "Said hi", markContacted: true });
    expect((await contactLogPOST(post(`/people/${PERSON}/contact-log`, { channel: "fax" }), params({ personId: PERSON }))).status).toBe(400);
    expect((await contactLogPOST(post(`/people/${PERSON}/contact-log`, { channel: "call", note: "x".repeat(501) }), params({ personId: PERSON }))).status).toBe(400);
    expect(store.logContact).toHaveBeenCalledTimes(1);
  });
});

describe("roles: invite and grant (email only), list, revoke", () => {
  const body = (extra: Record<string, unknown> = {}) => ({ email: "new@example.com", firstName: "Thandi", role: "core_team", scopeType: "campus", campusId: CAMPUS, ...extra });
  const EXISTING = { id: NEWBIE, email: "new@example.com", first_name: "T", is_active: true };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T20:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("a campus captain invites core team: account, then grant, then the email LAST; 201", async () => {
    const res = await json(await rolesPOST(post("/roles", body()), params({})));
    expect(res).toMatchObject({ status: 201, body: { grant: { id: ROLE, role: "core_team", campusId: CAMPUS }, invite: { status: "invited" } } });
    expect(invite.prepareInvitee).toHaveBeenCalledWith(ADMIN, expect.objectContaining({ email: "new@example.com", firstName: "Thandi", existing: null }));
    expect(invite.writeInviteGrant).toHaveBeenCalledWith(ADMIN, expect.objectContaining({ userId: NEWBIE, role: "core_team", campusId: CAMPUS, regionId: null, nightId: null, expiresAt: null, grantedBy: ME, email: "new@example.com" }));
    expect(invite.sendInviteEmail).toHaveBeenCalledWith(ADMIN, expect.objectContaining({ userId: NEWBIE, email: "new@example.com", invitedBy: ME, roleLabel: "core team" }));
    const order = (m: { mock: { invocationCallOrder: number[] } }) => m.mock.invocationCallOrder[0]!;
    expect(order(invite.prepareInvitee)).toBeLessThan(order(invite.writeInviteGrant));
    expect(order(invite.writeInviteGrant)).toBeLessThan(order(invite.sendInviteEmail));
    expect(invite.rollbackInvitee).not.toHaveBeenCalled();
  });

  it("MF1 (probe P1): a caller can never grant any role to their own account; nothing is created", async () => {
    invite.lookupInvitee.mockResolvedValue({ ok: true, email: "me@example.com", existing: { ...EXISTING, id: ME } });
    for (const extra of [{}, { role: "host", nightId: NIGHT }, { role: "follow_up_helper" }]) {
      expect(await json(await rolesPOST(post("/roles", body({ email: "ME@example.com", ...extra })), params({})))).toMatchObject({ status: 403, body: { code: "cannot_grant_self" } });
    }
    expect(invite.prepareInvitee).not.toHaveBeenCalled();
    expect(invite.writeInviteGrant).not.toHaveBeenCalled();
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
  });

  it("MF2 (probe P3): a grant that fails at the cap (HU001) sends NO email and rolls back the account made in this request", async () => {
    invite.writeInviteGrant.mockResolvedValueOnce(sqlstate("HU001"));
    expect(await json(await rolesPOST(post("/roles", body()), params({})))).toMatchObject({ status: 409, body: { code: "owner_at_cap" } });
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
    expect(invite.rollbackInvitee).toHaveBeenCalledWith(ADMIN, { userId: NEWBIE, email: "new@example.com" });
  });

  it("MF2: a grant failure (CHECK, FK) rolls back and sends no email", async () => {
    for (const code of ["23514", "23503"]) {
      invite.sendInviteEmail.mockClear();
      invite.rollbackInvitee.mockClear();
      invite.writeInviteGrant.mockResolvedValueOnce(sqlstate(code));
      expect((await rolesPOST(post("/roles", body()), params({}))).status).toBeGreaterThanOrEqual(400);
      expect(invite.sendInviteEmail).not.toHaveBeenCalled();
      expect(invite.rollbackInvitee).toHaveBeenCalledTimes(1);
    }
  });

  it("MF2: account preparation failing is a 500 with no grant and no email", async () => {
    invite.prepareInvitee.mockResolvedValueOnce({ ok: false, reason: "failed" });
    expect((await rolesPOST(post("/roles", body()), params({}))).status).toBe(500);
    expect(invite.writeInviteGrant).not.toHaveBeenCalled();
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
  });

  it("re-invite: an existing account that never finished setup gets the email again; one that did gets none; the answer is identical", async () => {
    invite.lookupInvitee.mockResolvedValue({ ok: true, email: "new@example.com", existing: EXISTING });
    invite.prepareInvitee.mockResolvedValueOnce({ ok: true, invitee: { userId: NEWBIE, createdAuth: false, needsSetup: true } });
    const resent = await json(await rolesPOST(post("/roles", body()), params({})));
    expect(invite.sendInviteEmail).toHaveBeenCalledTimes(1);
    invite.sendInviteEmail.mockClear();
    invite.prepareInvitee.mockResolvedValueOnce({ ok: true, invitee: { userId: NEWBIE, createdAuth: false, needsSetup: false } });
    const quiet = await json(await rolesPOST(post("/roles", body({ role: "follow_up_helper" })), params({})));
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
    expect(resent.body.invite).toEqual({ status: "invited" });
    expect(quiet.body.invite).toEqual({ status: "invited" });
    // A grant on an existing account is never rolled back (nothing was created).
    expect(invite.rollbackInvitee).not.toHaveBeenCalled();
  });

  it("MF3: an existing account that already holds the role: 200 (not 201), created=false from the RPC, setup email resent if setup isn't finished", async () => {
    invite.lookupInvitee.mockResolvedValue({ ok: true, email: "new@example.com", existing: EXISTING });
    invite.prepareInvitee.mockResolvedValue({ ok: true, invitee: { userId: NEWBIE, createdAuth: false, needsSetup: true } });
    invite.writeInviteGrant.mockResolvedValue(ok({ grant: roleRow(), created: false }));
    const resent = await json(await rolesPOST(post("/roles", body()), params({})));
    expect(resent).toMatchObject({ status: 200, body: { grant: { id: ROLE, role: "core_team" }, invite: { status: "invited" } } });
    expect(invite.writeInviteGrant).toHaveBeenCalled();
    expect(invite.sendInviteEmail).toHaveBeenCalledTimes(1);
    expect(invite.sendInviteEmail).toHaveBeenCalledWith(ADMIN, expect.objectContaining({ userId: NEWBIE, roleLabel: "core team" }));
    invite.sendInviteEmail.mockClear();
    invite.prepareInvitee.mockResolvedValueOnce({ ok: true, invitee: { userId: NEWBIE, createdAuth: false, needsSetup: false } });
    expect((await rolesPOST(post("/roles", body()), params({}))).status).toBe(200);
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
    expect(invite.rollbackInvitee).not.toHaveBeenCalled();
  });

  it("existing login the flow did not make (e.g. a Store buyer): 409 existing_login_needs_admin_link; no grant, no email, no rollback", async () => {
    invite.prepareInvitee.mockResolvedValueOnce({ ok: false, reason: "needs_admin_link" });
    expect(await json(await rolesPOST(post("/roles", body()), params({})))).toMatchObject({ status: 409, body: { code: "existing_login_needs_admin_link" } });
    expect(invite.writeInviteGrant).not.toHaveBeenCalled();
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
    expect(invite.rollbackInvitee).not.toHaveBeenCalled();
  });

  it("nit 3: a first name made only of zero-width characters is a 400, nothing created", async () => {
    for (const firstName of ["\u200B\u200B", "\uFEFF \u2060"]) {
      expect(await json(await rolesPOST(post("/roles", body({ firstName })), params({})))).toMatchObject({ status: 400 });
    }
    expect(invite.lookupInvitee).not.toHaveBeenCalled();
    expect(invite.prepareInvitee).not.toHaveBeenCalled();
  });

  it("N-d: a last name made only of zero-width characters is a 400; blank or missing is fine; inner zero-width is cleaned", async () => {
    for (const lastName of ["\u200B", "\uFEFF\u2060"]) {
      expect(await json(await rolesPOST(post("/roles", body({ lastName })), params({})))).toMatchObject({ status: 400 });
    }
    expect(invite.prepareInvitee).not.toHaveBeenCalled();
    for (const lastName of ["", "  ", undefined]) {
      expect((await rolesPOST(post("/roles", body({ lastName })), params({}))).status).toBeLessThan(300);
    }
    expect(invite.prepareInvitee).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ lastName: null }));
    await rolesPOST(post("/roles", body({ lastName: "Mo\u200Bkoena" })), params({}));
    expect(invite.prepareInvitee).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ lastName: "Mokoena" }));
  });

  it("a failed hulc_invite_grant (e.g. night host) rolls back and sends no email", async () => {
    invite.writeInviteGrant.mockResolvedValueOnce(sqlstate("23503"));
    expect((await rolesPOST(post("/roles", body({ role: "host", nightId: NIGHT })), params({}))).status).toBeGreaterThanOrEqual(400);
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
    expect(invite.rollbackInvitee).toHaveBeenCalledWith(ADMIN, { userId: NEWBIE, email: "new@example.com" });
  });

  it("invites are limited per caller (30/hour): 429 before any lookup or account", async () => {
    limiter.hit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date(Date.now() + 120_000) });
    const res = await rolesPOST(post("/roles", body()), params({}));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(limiter.hit).toHaveBeenCalledWith(`hulc:invite:${ME}`, { limit: 30, windowSeconds: 3600 });
    expect(invite.lookupInvitee).not.toHaveBeenCalled();
  });

  it("refused (403) before any invite: another campus, a captain grant, or a non-captain; they don't count against the limit", async () => {
    expect((await rolesPOST(post("/roles", body({ campusId: OTHER_CAMPUS })), params({}))).status).toBe(403);
    expect((await rolesPOST(post("/roles", body({ role: "captain" })), params({}))).status).toBe(403);
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    expect((await rolesPOST(post("/roles", body()), params({}))).status).toBe(403);
    expect(invite.lookupInvitee).not.toHaveBeenCalled();
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it("a host: needs a night on that campus; expires 7 days after it starts; added to the night", async () => {
    expect((await rolesPOST(post("/roles", body({ role: "host" })), params({}))).status).toBe(400);
    const res = await json(await rolesPOST(post("/roles", body({ role: "host", nightId: NIGHT })), params({})));
    expect(res.status).toBe(201);
    expect(invite.writeInviteGrant.mock.calls[0]![1]).toMatchObject({ role: "host", nightId: NIGHT, expiresAt: "2026-12-09T17:00:00.000Z" });

    store.getNightForHost.mockResolvedValueOnce(ok({ id: NIGHT, campus_id: OTHER_CAMPUS, starts_at: "2026-12-02T17:00:00Z", status: "open" }));
    expect((await rolesPOST(post("/roles", body({ role: "host", nightId: NIGHT })), params({}))).status).toBe(400);
    store.getNightForHost.mockResolvedValueOnce(ok({ id: NIGHT, campus_id: CAMPUS, starts_at: "2026-12-02T17:00:00Z", status: "closed" }));
    expect((await rolesPOST(post("/roles", body({ role: "host", nightId: NIGHT })), params({}))).status).toBe(409);
    expect((await rolesPOST(post("/roles", body({ nightId: NIGHT })), params({}))).status).toBe(400);
  });

  it("host expiry is bounded (probe P2): a night more than 60 days out, or already over, is refused before anything is created", async () => {
    store.getNightForHost.mockResolvedValueOnce(ok({ id: NIGHT, campus_id: CAMPUS, starts_at: "2099-01-01T17:00:00Z", status: "scheduled" }));
    expect(await json(await rolesPOST(post("/roles", body({ role: "host", nightId: NIGHT })), params({})))).toMatchObject({ status: 400, body: { fieldErrors: { nightId: expect.stringContaining("60 days") } } });
    store.getNightForHost.mockResolvedValueOnce(ok({ id: NIGHT, campus_id: CAMPUS, starts_at: "2026-11-01T17:00:00Z", status: "open" }));
    expect((await rolesPOST(post("/roles", body({ role: "host", nightId: NIGHT })), params({}))).status).toBe(400);
    store.getNightForHost.mockResolvedValueOnce(ok({ id: NIGHT, campus_id: CAMPUS, starts_at: "2027-01-30T17:00:00Z", status: "scheduled" }));
    expect((await rolesPOST(post("/roles", body({ role: "host", nightId: NIGHT })), params({}))).status).toBe(201);
    expect(invite.prepareInvitee).toHaveBeenCalledTimes(1);
  });

  it("re-invite / concurrent grant: the RPC returns created=false and 200, no rollback; a host later expiry is whatever the RPC returned", async () => {
    invite.writeInviteGrant.mockResolvedValueOnce(ok({ grant: roleRow(), created: false }));
    expect(await json(await rolesPOST(post("/roles", body()), params({})))).toMatchObject({ status: 200, body: { grant: { id: ROLE } } });
    expect(invite.rollbackInvitee).not.toHaveBeenCalled();

    invite.writeInviteGrant.mockResolvedValueOnce(ok({ grant: roleRow({ role: "host", expires_at: "2026-12-09T17:00:00.000Z" }), created: false }));
    const res = await json(await rolesPOST(post("/roles", body({ role: "host", nightId: NIGHT })), params({})));
    expect(res).toMatchObject({ status: 200, body: { grant: { expiresAt: "2026-12-09T17:00:00.000Z" } } });
    expect(invite.writeInviteGrant).toHaveBeenCalledWith(ADMIN, expect.objectContaining({ role: "host", nightId: NIGHT, expiresAt: "2026-12-09T17:00:00.000Z" }));
    expect(invite.rollbackInvitee).not.toHaveBeenCalled();
  });

  it("hulc_invite_grant 22023 is 400 invalid_input and rolls back", async () => {
    invite.writeInviteGrant.mockResolvedValueOnce(sqlstate("22023"));
    expect(await json(await rolesPOST(post("/roles", body()), params({})))).toMatchObject({ status: 400, body: { code: "invalid_input" } });
    expect(invite.rollbackInvitee).toHaveBeenCalledWith(ADMIN, { userId: NEWBIE, email: "new@example.com" });
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
  });

  it("hulc_invite_grant 22023 when the users-row email differs is also 400 invalid_input", async () => {
    invite.writeInviteGrant.mockResolvedValueOnce({
      data: null,
      error: { code: "22023", message: "invalid_input: email does not match the existing users row" },
    });
    expect(await json(await rolesPOST(post("/roles", body()), params({})))).toMatchObject({ status: 400, body: { code: "invalid_input" } });
    expect(invite.rollbackInvitee).toHaveBeenCalled();
    expect(invite.sendInviteEmail).not.toHaveBeenCalled();
  });

  it("invite failures: bad email 400, deactivated 400 (neutral text), other 500; nothing created", async () => {
    invite.lookupInvitee.mockResolvedValueOnce({ ok: false, reason: "invalid_email" });
    expect((await rolesPOST(post("/roles", body()), params({}))).status).toBe(400);
    invite.lookupInvitee.mockResolvedValueOnce({ ok: false, reason: "deactivated" });
    const deactivated = await json(await rolesPOST(post("/roles", body()), params({})));
    expect(deactivated.status).toBe(400);
    expect(JSON.stringify(deactivated.body)).not.toMatch(/deactivated/i);
    invite.lookupInvitee.mockResolvedValueOnce({ ok: false, reason: "failed" });
    expect((await rolesPOST(post("/roles", body()), params({}))).status).toBe(500);
    expect(invite.prepareInvitee).not.toHaveBeenCalled();
    expect(invite.writeInviteGrant).not.toHaveBeenCalled();
  });

  it("national grants are for FFSA / national admins only", async () => {
    const national = body({ role: "national_admin", scopeType: "national", campusId: null });
    expect((await rolesPOST(post("/roles", national), params({}))).status).toBe(403);
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([], true));
    expect((await rolesPOST(post("/roles", national), params({}))).status).toBe(201);
    expect(invite.writeInviteGrant.mock.calls[0]![1]).toMatchObject({ role: "national_admin", regionId: null, campusId: null });
  });

  it("when a users row exists, grant and rollback lock on that row's normalised email", async () => {
    invite.lookupInvitee.mockResolvedValue({
      ok: true,
      email: "alias@example.com",
      existing: { id: NEWBIE, email: " Thandi@Example.COM ", first_name: "T", is_active: true },
    });
    invite.prepareInvitee.mockResolvedValue({ ok: true, invitee: { userId: NEWBIE, createdAuth: false, needsSetup: false } });
    expect((await rolesPOST(post("/roles", body()), params({}))).status).toBe(201);
    expect(invite.writeInviteGrant).toHaveBeenCalledWith(ADMIN, expect.objectContaining({ email: "thandi@example.com", userId: NEWBIE }));
    invite.writeInviteGrant.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "x" } });
    invite.lookupInvitee.mockResolvedValue({
      ok: true,
      email: "alias@example.com",
      existing: { id: NEWBIE, email: " Thandi@Example.COM ", first_name: "T", is_active: true },
    });
    await rolesPOST(post("/roles", body()), params({}));
    expect(invite.rollbackInvitee).toHaveBeenCalledWith(ADMIN, { userId: NEWBIE, email: "thandi@example.com" });
  });

  it("list: captains covering the campus only", async () => {
    store.listGrantsForCampus.mockResolvedValueOnce(ok([roleRow()]));
    expect(await json(await rolesGET(get(`/roles?campusId=${CAMPUS}`), params({})))).toMatchObject({ status: 200, body: { grants: [{ id: ROLE }] } });
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    expect((await rolesGET(get(`/roles?campusId=${CAMPUS}`), params({}))).status).toBe(403);
    expect((await rolesGET(get("/roles"), params({}))).status).toBe(400);
  });

  it("list: name and email only on grants the caller may manage (item 7)", async () => {
    const OTHER = "99999999-9999-4999-8999-999999999999";
    store.listGrantsForCampus.mockResolvedValueOnce(
      ok([roleRow(), roleRow({ id: OTHER, user_id: ME, role: "captain" }), roleRow({ id: "88888888-8888-4888-8888-888888888888", user_id: NEWBIE, role: "national_admin", scope_type: "national", campus_id: null })])
    );
    const res = await json(await rolesGET(get(`/roles?campusId=${CAMPUS}`), params({})));
    const grants = res.body.grants as Array<{ id: string; grantee: unknown }>;
    // A campus captain manages core team (named) but not another captain or a national admin (no name, no email).
    expect(grants.map((g) => g.grantee)).toEqual([{ displayName: "Naledi Dube", email: "naledi@example.com" }, null, null]);
    // Names are looked up only for the manageable grant's user.
    expect(store.userCards.mock.calls[0]![1]).toEqual([NEWBIE]);
    // A national admin sees all three named.
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("national_admin", "national", null)]));
    store.listGrantsForCampus.mockResolvedValueOnce(ok([roleRow({ id: OTHER, user_id: ME, role: "captain" })]));
    const all = await json(await rolesGET(get(`/roles?campusId=${CAMPUS}`), params({})));
    expect((all.body.grants as Array<{ grantee: unknown }>)[0]!.grantee).toEqual({ displayName: "Jack Kilman", email: "jack@example.com" });
  });

  it("a names failure is not fatal for the list", async () => {
    store.userCards.mockResolvedValueOnce({ data: null, error: { code: "XX000" } });
    store.listGrantsForCampus.mockResolvedValueOnce(ok([roleRow()]));
    const res = await json(await rolesGET(get(`/roles?campusId=${CAMPUS}`), params({})));
    expect(res.status).toBe(200);
    expect((res.body.grants as Array<{ grantee: unknown }>)[0]!.grantee).toBeNull();
  });

  it("revoke: who could grant it may revoke it; others get 404", async () => {
    store.getGrant.mockResolvedValue(ok(roleRow()));
    store.revokeGrant.mockResolvedValueOnce(ok(roleRow({ revoked_at: "2026-12-02T20:00:00Z" })));
    expect((await revokePOST(post(`/roles/${ROLE}/revoke`, {}), params({ roleId: ROLE }))).status).toBe(200);
    expect(store.revokeGrant).toHaveBeenCalledWith(ADMIN, ROLE, ME);

    store.getGrant.mockResolvedValue(ok(roleRow({ campus_id: OTHER_CAMPUS })));
    expect((await revokePOST(post(`/roles/${ROLE}/revoke`, {}), params({ roleId: ROLE }))).status).toBe(404);
    store.getGrant.mockResolvedValue(ok(roleRow({ revoked_at: "2026-12-01T00:00:00Z" })));
    expect((await revokePOST(post(`/roles/${ROLE}/revoke`, {}), params({ roleId: ROLE }))).status).toBe(404);
    expect(store.revokeGrant).toHaveBeenCalledTimes(1);
  });
});
