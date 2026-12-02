import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { InMemoryRateLimiter } from "@/lib/rate-limit";

// Mocks only: the department opener, the HULC viewer read and Data's store
// functions. The real wall is Data's RLS; these tests cover the route's gate,
// input checks and error codes.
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

const crm = vi.hoisted(() => ({ hulcCrmContactId: vi.fn() }));
vi.mock("@/lib/hulc/crm", () => crm);
const limiter = vi.hoisted(() => ({ hit: vi.fn() }));
vi.mock("@/lib/rate-limit", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/rate-limit")>()),
  getRateLimiter: () => ({ hit: limiter.hit }),
}));

const store = vi.hoisted(() => ({
  activeConsentText: vi.fn(),
  assignOwner: vi.fn(),
  bumpNightCount: vi.fn(),
  listHostNightPeople: vi.fn(),
  canRunNight: vi.fn(),
  captureByKey: vi.fn(),
  capturePerson: vi.fn(),
  closeNight: vi.fn(),
  createNight: vi.fn(),
  explainGap: vi.fn(),
  getCampus: vi.fn(),
  getPersonForAssign: vi.fn(),
  listCampusTeam: vi.fn(),
  listInboxPeople: vi.fn(),
  linkPersonContact: vi.fn(),
  listReconnectRequests: vi.fn(),
  listNights: vi.fn(),
  ownerName: vi.fn(),
  readNightCounts: vi.fn(),
  readNightState: vi.fn(),
  setNightCount: vi.fn(),
}));
vi.mock("@/lib/hulc/store", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/hulc/store")>()),
  ...store,
}));

import { POST as assignPOST } from "./people/[personId]/assign/route";
import { GET as inboxGET } from "./inbox/route";
import { GET as nightsGET, POST as nightsPOST } from "./nights/route";
import { GET as nightGET } from "./nights/[nightId]/route";
import { POST as countsPOST } from "./nights/[nightId]/counts/route";
import { GET as guestsGET, POST as guestsPOST } from "./nights/[nightId]/guests/route";
import { POST as gapsPOST } from "./nights/[nightId]/gaps/route";
import { POST as closePOST } from "./nights/[nightId]/close/route";
import type { HulcRoleGrant, HulcViewer } from "@/lib/hulc/contract";

const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAMPUS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REGION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const NIGHT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const PERSON = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const NIGHT_TYPE = "12121212-1212-4212-8212-121212121212";
const KEY = "34343434-3434-4434-8434-343434343434";

const ok = <T>(data: T) => ({ data, error: null });
const sqlstate = (code: string) => ({ data: null, error: { code, message: code } });

const grant = (role: HulcRoleGrant["role"], scopeType: HulcRoleGrant["scopeType"] = "campus", scopeId: string | null = CAMPUS): HulcRoleGrant => ({
  role,
  scopeType,
  scopeId,
  expiresAt: null,
});
const asViewer = (grants: HulcRoleGrant[], isFfsaAdmin = false): HulcViewer => ({
  canUseHulcFollowUp: isFfsaAdmin || grants.length > 0,
  fieldOnly: false,
  isFfsaAdmin,
  grants,
});

const nightRow = (status = "open") => ({
  id: NIGHT, campus_id: CAMPUS, title: null, location: null, starts_at: "2026-12-02T17:00:00Z", status,
  campus: { name: "Wits" }, night_type: { name: "Jesus Night" },
});
const state = (over: Record<string, unknown> = {}) => ({
  night: nightRow(),
  counts: { in_room: 50, gave_life: 3 },
  gaps: [{ kind: "gave_life", counted: 3, added: 2, explained: 0, missing: 1 }],
  added: { connect_card: 2, host_added: 0, after_the_night: 0 },
  ...over,
});
const clean = () => state({ gaps: [{ kind: "gave_life", counted: 3, added: 2, explained: 1, missing: 0 }] });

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

beforeEach(() => {
  vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
  limiter.hit.mockResolvedValue({ allowed: true, remaining: 59, resetAt: new Date(Date.now() + 60_000) });
  open.openDepartment.mockResolvedValue({ supabase: USER, admin: ADMIN, userId: ME, department: { slug: "hulk" }, access: {} });
  viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
  store.getCampus.mockResolvedValue(ok({ id: CAMPUS, name: "Wits", region_id: REGION, is_active: true }));
  store.readNightState.mockResolvedValue(ok(state()));
  store.listNights.mockResolvedValue(ok([]));
  store.listInboxPeople.mockResolvedValue(ok([]));
  store.listReconnectRequests.mockResolvedValue(ok([]));
  store.listCampusTeam.mockResolvedValue(
    ok([
      { user_id: ME, display_name: "Me", roles: ["captain"], active_count: 9, cap: null, at_cap: false },
      { user_id: OTHER, display_name: "Other", roles: ["core_team"], active_count: 2, cap: 5, at_cap: false },
    ])
  );
  store.canRunNight.mockResolvedValue(ok(true));
  store.activeConsentText.mockResolvedValue(ok({ id: "consent-1", body: "We may WhatsApp you about HULC." }));
  crm.hulcCrmContactId.mockResolvedValue("contact-9");
  store.linkPersonContact.mockResolvedValue(ok(true));
  store.captureByKey.mockResolvedValue(ok(null));
  store.ownerName.mockResolvedValue(null);
  store.readNightCounts.mockResolvedValue(ok({ in_room: 51, gave_life: 3 }));
  store.getPersonForAssign.mockResolvedValue(ok({ id: PERSON, campus_id: CAMPUS, owner_user_id: null, stage: "new" }));
  store.assignOwner.mockImplementation(async (_c: unknown, id: string, owner: string) => ok({ id, campus_id: CAMPUS, owner_user_id: owner, stage: "assigned" }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("HULC routes: the gate", () => {
  it("is 404 for any slug but hulk, without opening the department", async () => {
    const res = await inboxGET(get("/inbox"), { params: Promise.resolve({ slug: "media" }) });
    expect(await json(res)).toEqual({ status: 404, body: expect.objectContaining({ code: "not_found" }) });
    expect(open.openDepartment).not.toHaveBeenCalled();
  });

  it("is 404 while HULC_FOLLOW_UP_ENABLED is not exactly 'true'", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "TRUE");
    expect((await nightsGET(get("/nights"), params({}))).status).toBe(404);
    expect(open.openDepartment).not.toHaveBeenCalled();
  });

  it("opens the department with need 'hulc' and maps its refusals", async () => {
    await nightsGET(get("/nights"), params({}));
    expect(open.openDepartment).toHaveBeenCalledWith("hulk", "hulc");
    for (const [status, code] of [[401, "not_authenticated"], [403, "forbidden"], [404, "not_found"]] as const) {
      open.openDepartment.mockResolvedValueOnce({ response: NextResponse.json({}, { status }) });
      expect(await json(await nightsGET(get("/nights"), params({})))).toMatchObject({ status, body: { code } });
    }
  });

  it("is 404 when the viewer has no HULC access", async () => {
    viewerMock.readHulcViewer.mockResolvedValueOnce(asViewer([]));
    expect((await nightsGET(get("/nights"), params({}))).status).toBe(404);
    expect(store.listNights).not.toHaveBeenCalled();
  });

  it("responses are no-store", async () => {
    expect((await nightsGET(get("/nights"), params({}))).headers.get("cache-control")).toBe("no-store");
  });
});

describe("HULC routes: nights", () => {
  it("lists nights with a validated filter, through the caller's session", async () => {
    expect((await nightsGET(get("/nights?status=bogus"), params({}))).status).toBe(400);
    store.listNights.mockResolvedValueOnce(ok([nightRow()]));
    const { status, body } = await json(await nightsGET(get(`/nights?status=scheduled&campusId=${CAMPUS}`), params({})));
    expect(status).toBe(200);
    expect(store.listNights).toHaveBeenCalledWith(USER, { status: "scheduled", campusId: CAMPUS });
    expect(body.nights).toEqual([expect.objectContaining({ id: NIGHT, campusName: "Wits", nightTypeName: "Jesus Night" })]);
  });

  it("a campus host may open a night (service-role insert, added as its host); a helper or core team may not", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("host")]));
    store.createNight.mockResolvedValueOnce(ok(nightRow()));
    const created = await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({}));
    expect(created.status).toBe(201);
    const [client, row, host] = store.createNight.mock.calls[0]!;
    expect(client).toBe(ADMIN);
    expect(row).toMatchObject({ campus_id: CAMPUS, night_type_id: NIGHT_TYPE, created_by: ME, status: "open" });
    expect(host).toBe(ME);
    expect(limiter.hit).toHaveBeenCalledWith(`hulc:nightcreate:${ME}`, { limit: 3, windowSeconds: 86400 });

    for (const role of ["follow_up_helper", "core_team"] as const) {
      viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant(role)]));
      expect(await json(await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({})))).toMatchObject({
        status: 403,
        body: { code: "forbidden" },
      });
    }
  });

  it("a captain's night is scheduled when in the future, and the captain is not added as host", async () => {
    store.createNight.mockResolvedValueOnce(ok(nightRow("scheduled")));
    await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE, startsAt: "2099-01-01T18:00:00+02:00" }), params({}));
    const [, row, host] = store.createNight.mock.calls[0]!;
    expect(row.status).toBe("scheduled");
    expect(host).toBeNull();
  });

  it("a region captain covers the campus; another region does not", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain", "region", "other-region")]));
    expect((await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({}))).status).toBe(403);
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain", "region", REGION)]));
    store.createNight.mockResolvedValueOnce(ok(nightRow()));
    expect((await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({}))).status).toBe(201);
    expect(limiter.hit).not.toHaveBeenCalled();
  });

  it("a host is limited to 3 night creates a day (429, Retry-After); captains are not limited", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("host")]));
    limiter.hit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date(Date.now() + 90_000) });
    const res = await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({}));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(limiter.hit).toHaveBeenCalledWith(`hulc:nightcreate:${ME}`, { limit: 3, windowSeconds: 86400 });
    expect(store.createNight).not.toHaveBeenCalled();

    limiter.hit.mockClear();
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
    store.createNight.mockResolvedValueOnce(ok(nightRow()));
    expect((await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({}))).status).toBe(201);
    expect(limiter.hit).not.toHaveBeenCalled();
    expect(store.createNight).toHaveBeenCalledTimes(1);
  });

  it("a host's first 3 night creates pass through the real limiter; the 4th is 429 and nothing is created", async () => {
    const real = new InMemoryRateLimiter();
    limiter.hit.mockImplementation((key: string, opts: { limit: number; windowSeconds: number }) => real.hit(key, opts));
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("host")]));
    store.createNight.mockResolvedValue(ok(nightRow()));
    for (let i = 0; i < 3; i++) {
      expect((await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({}))).status).toBe(201);
    }
    expect(store.createNight).toHaveBeenCalledTimes(3);
    const fourth = await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({}));
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get("Retry-After")).toBeTruthy();
    expect(store.createNight).toHaveBeenCalledTimes(3);
  });

  it("a limiter throw on night create is 500 and nothing is created", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("host")]));
    limiter.hit.mockRejectedValueOnce(new Error("unavailable"));
    const res = await json(await nightsPOST(post("/nights", { campusId: CAMPUS, nightTypeId: NIGHT_TYPE }), params({})));
    expect(res).toMatchObject({ status: 500, body: { code: "server_error" } });
    expect(store.createNight).not.toHaveBeenCalled();
  });

  it("a night the caller cannot see is 404", async () => {
    store.readNightState.mockResolvedValueOnce(ok(null));
    expect((await nightGET(get(`/nights/${NIGHT}`), params({ nightId: NIGHT }))).status).toBe(404);
    expect((await nightGET(get("/nights/not-a-uuid"), params({ nightId: "not-a-uuid" }))).status).toBe(404);
  });

  it("shows the gap lines and whether the night can close", async () => {
    const { body } = await json(await nightGET(get(`/nights/${NIGHT}`), params({ nightId: NIGHT })));
    const night = body.night as { canClose: boolean; gaps: Array<{ kind: string; missing: number }> };
    expect(night.canClose).toBe(false);
    expect(night.gaps.find((g) => g.kind === "gave_life")!.missing).toBe(1);
  });

  it("sets an absolute count through hulc_set_count; HU004 is night_closed", async () => {
    store.setNightCount.mockResolvedValueOnce(ok(51));
    const res = await countsPOST(post(`/nights/${NIGHT}/counts`, { kind: "in_room", value: 51 }), params({ nightId: NIGHT }));
    expect(await json(res)).toMatchObject({ status: 200, body: { counts: { in_room: 51, gave_life: 3, healed: 0 } } });
    expect(store.setNightCount).toHaveBeenCalledWith(USER, NIGHT, "in_room", 51);
    expect((await countsPOST(post(`/nights/${NIGHT}/counts`, { kind: "in_room", value: -1 }), params({ nightId: NIGHT }))).status).toBe(400);
    expect((await countsPOST(post(`/nights/${NIGHT}/counts`, { kind: "needs_prayer", value: 1 }), params({ nightId: NIGHT }))).status).toBe(400);

    store.setNightCount.mockResolvedValueOnce(sqlstate("HU004"));
    const closed = await countsPOST(post(`/nights/${NIGHT}/counts`, { kind: "in_room", value: 52 }), params({ nightId: NIGHT }));
    expect(await json(closed)).toMatchObject({ status: 409, body: { code: "night_closed" } });
    store.setNightCount.mockResolvedValueOnce(sqlstate("42501"));
    expect((await countsPOST(post(`/nights/${NIGHT}/counts`, { kind: "in_room", value: 52 }), params({ nightId: NIGHT }))).status).toBe(403);
  });

  it("a host-added guest: run check with the session, capture with the service role, no CRM; no number = no_contact", async () => {
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: PERSON, outcome: "created" }));
    const res = await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "Thabo", responses: ["gave_life"] }), params({ nightId: NIGHT }));
    expect(await json(res)).toEqual({ status: 201, body: { guest: { outcome: "saved", noContact: true } } });
    expect(store.canRunNight).toHaveBeenCalledWith(USER, NIGHT);
    const [client, input] = store.capturePerson.mock.calls[0]!;
    expect(client).toBe(ADMIN);
    expect(input).toMatchObject({ source: "host_added", campusId: CAMPUS, nightId: NIGHT, noContact: true, contactId: null, consent: null, actorUserId: ME, isMinor: false });
  });

  it("a guest with a number (PROVISIONAL, Lead 2 Dec): the host confirms consent; snapshot + CRM row like the card", async () => {
    const guest = (extra: Record<string, unknown>) =>
      guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "Thabo", whatsapp: "+27825550101", ...extra }), params({ nightId: NIGHT }));
    expect(await json(await guest({}))).toMatchObject({ status: 400, body: { fieldErrors: { consentConfirmed: expect.any(String) } } });
    expect(store.capturePerson).not.toHaveBeenCalled();

    store.activeConsentText.mockResolvedValueOnce(ok(null));
    expect(await json(await guest({ consentConfirmed: true }))).toMatchObject({ status: 409, body: { code: "consent_unavailable" } });
    expect(store.capturePerson).not.toHaveBeenCalled();

    store.capturePerson.mockResolvedValueOnce(ok({ person_id: PERSON, outcome: "created" }));
    crm.hulcCrmContactId.mockResolvedValueOnce("contact-9");
    const res = await guest({ consentConfirmed: true, email: "Thabo@Example.com", lastName: "Nkosi" });
    expect(res.status).toBe(201);
    // Item 5: the CRM row is made AFTER the capture succeeded, source hulc:host_added, then linked.
    expect(crm.hulcCrmContactId).toHaveBeenCalledWith(ADMIN, {
      firstName: "Thabo", lastName: "Nkosi", whatsappE164: "+27825550101", email: "thabo@example.com", source: "hulc:host_added", actorUserId: ME,
    });
    expect(store.capturePerson.mock.invocationCallOrder[0]!).toBeLessThan(crm.hulcCrmContactId.mock.invocationCallOrder[0]!);
    expect(store.linkPersonContact).toHaveBeenCalledWith(ADMIN, PERSON, "contact-9");
    // Item 4: attested, NOT consent. consent_given stays false (no `consent`).
    const input = store.capturePerson.mock.calls[0]![1];
    expect(input).toMatchObject({
      source: "host_added",
      consent: null,
      hostAttested: { textId: "consent-1", wording: "We may WhatsApp you about HULC.", attestedBy: ME },
      contactId: null,
      email: "thabo@example.com",
    });
  });

  it("no CRM row when the capture fails, matches, is out of scope, or is a retry", async () => {
    const guest = (extra: Record<string, unknown> = {}) =>
      guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "Thabo", whatsapp: "+27825550101", consentConfirmed: true, ...extra }), params({ nightId: NIGHT }));
    store.capturePerson.mockResolvedValueOnce(sqlstate("HU004"));
    expect((await guest()).status).toBe(409);
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: PERSON, outcome: "matched", owner_user_id: OTHER }));
    expect((await guest()).status).toBe(201);
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: null, outcome: "matched", owner_user_id: null, out_of_scope_match: true }));
    expect((await guest()).status).toBe(201);
    store.captureByKey.mockResolvedValueOnce(ok({ person_id: PERSON, night_id: NIGHT, captured_by: ME }));
    expect((await guest()).status).toBe(201);
    expect(crm.hulcCrmContactId).not.toHaveBeenCalled();
    expect(store.linkPersonContact).not.toHaveBeenCalled();
  });

  it("nit 4: Data refusing the attestation (42501: not a host of the night / covering captain) is a forbidden with a clear message on the number field", async () => {
    store.capturePerson.mockResolvedValueOnce(sqlstate("42501"));
    const res = await json(await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "Thabo", whatsapp: "+27825550101", consentConfirmed: true }), params({ nightId: NIGHT })));
    expect(res).toMatchObject({
      status: 403,
      body: { code: "forbidden", fieldErrors: { whatsapp: "Only a host of this night, a captain or an admin can add a guest with a number. Ask a captain to add them." } },
    });
    expect(crm.hulcCrmContactId).not.toHaveBeenCalled();
  });

  it("nit 3: a first name of only zero-width characters is a 400 before anything is captured", async () => {
    const res = await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "\u200B\u200D\uFEFF" }), params({ nightId: NIGHT }));
    expect(res.status).toBe(400);
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("a guest with no number needs no consent and gets no CRM row", async () => {
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: PERSON, outcome: "created" }));
    const res = await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "Thabo" }), params({ nightId: NIGHT }));
    expect(res.status).toBe(201);
    expect(crm.hulcCrmContactId).not.toHaveBeenCalled();
    expect(store.activeConsentText).not.toHaveBeenCalled();
    expect(store.capturePerson.mock.calls[0]![1]).toMatchObject({ consent: null, hostAttested: null, contactId: null, noContact: true });
  });

  it("F1: a known number (any campus) answers IDENTICALLY to a new one: no personId, owner or campus", async () => {
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: null, outcome: "matched", owner_user_id: null, capture_id: "c1", out_of_scope_match: true, reconnect_requested: false }));
    const res = await json(await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "Thabo", whatsapp: "+27825550101", consentConfirmed: true }), params({ nightId: NIGHT })));
    expect(res).toEqual({ status: 201, body: { guest: { outcome: "saved", noContact: false } } });
    expect(JSON.stringify(res.body)).not.toContain(PERSON);
    expect(JSON.stringify(res.body)).not.toContain(OTHER);
    expect(store.ownerName).not.toHaveBeenCalled();
    // No lookup at all: capturePerson is the only store call about the number.
    expect(Object.keys(store)).not.toContain("personByWhatsapp");
    expect(store.capturePerson.mock.calls[0]![1]).not.toHaveProperty("existingPersonId");
  });

  it("F1: created, matched and retried adds are byte-identical for the same input shape", async () => {
    const body = { idempotencyKey: KEY, firstName: "Thabo", whatsapp: "+27825550101", consentConfirmed: true };
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: PERSON, outcome: "created" }));
    const created = await json(await guestsPOST(post(`/nights/${NIGHT}/guests`, body), params({ nightId: NIGHT })));
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: PERSON, outcome: "matched", owner_user_id: OTHER, capture_id: "c1", out_of_scope_match: false, reconnect_requested: false }));
    const matched = await json(await guestsPOST(post(`/nights/${NIGHT}/guests`, body), params({ nightId: NIGHT })));
    store.captureByKey.mockResolvedValueOnce(ok({ person_id: PERSON, night_id: NIGHT, captured_by: ME }));
    const retried = await json(await guestsPOST(post(`/nights/${NIGHT}/guests`, body), params({ nightId: NIGHT })));
    expect(JSON.stringify(matched)).toBe(JSON.stringify(created));
    expect(JSON.stringify(retried)).toBe(JSON.stringify(created));
  });

  it("F1: a host is limited to 60 adds an hour (429, Retry-After); retries and other hosts don't count", async () => {
    limiter.hit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date(Date.now() + 90_000) });
    const res = await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "T" }), params({ nightId: NIGHT }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(limiter.hit).toHaveBeenCalledWith(`hulc:hostadd:${ME}`, { limit: 60, windowSeconds: 3600 });
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("a number first saved by someone else mid-add (Data matches it) is also neutral", async () => {
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: PERSON, outcome: "matched", owner_user_id: OTHER }));
    const res = await json(await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "Thabo", whatsapp: "+27825550101", consentConfirmed: true }), params({ nightId: NIGHT })));
    expect(res.body).toEqual({ guest: { outcome: "saved", noContact: false } });
  });

  it("a guest: refused when the caller cannot run the night, or it is closed; a retry writes nothing and returns no id", async () => {
    store.canRunNight.mockResolvedValueOnce(ok(false));
    expect((await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "T" }), params({ nightId: NIGHT }))).status).toBe(403);
    store.readNightState.mockResolvedValueOnce(ok(state({ night: nightRow("closed") })));
    expect((await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "T" }), params({ nightId: NIGHT }))).status).toBe(409);
    store.captureByKey.mockResolvedValueOnce(ok({ person_id: PERSON, night_id: "another-night", captured_by: OTHER }));
    const retry = await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "T" }), params({ nightId: NIGHT }));
    expect(await json(retry)).toEqual({ status: 201, body: { guest: { outcome: "saved", noContact: true } } });
    expect(store.capturePerson).not.toHaveBeenCalled();
    // Data's HU004 (closed between the read and the write) is night_closed.
    store.capturePerson.mockResolvedValueOnce(sqlstate("HU004"));
    expect((await guestsPOST(post(`/nights/${NIGHT}/guests`, { idempotencyKey: KEY, firstName: "T" }), params({ nightId: NIGHT }))).status).toBe(409);
  });

  it("guest list: Data's host-level fields only", async () => {
    store.listHostNightPeople.mockResolvedValueOnce(
      ok([{ person_id: PERSON, capture_id: "c1", first_name: "Thabo", campus_id: CAMPUS, night_id: NIGHT, stage: "new", source: "host_added", captured_at: "2026-12-02T18:00:00Z" }])
    );
    const res = await json(await guestsGET(get(`/nights/${NIGHT}/guests`), params({ nightId: NIGHT })));
    expect(res).toEqual({ status: 200, body: { guests: [{ captureId: "c1", firstName: "Thabo", source: "host_added", capturedAt: "2026-12-02T18:00:00Z" }] } });
    expect(store.listHostNightPeople).toHaveBeenCalledWith(USER, NIGHT);
    // Out-of-scope match: the typed name, same shape (F1b: no person id, no stage for anyone).
    store.listHostNightPeople.mockResolvedValueOnce(
      ok([{ person_id: null, capture_id: "c2", first_name: "Typed", campus_id: CAMPUS, night_id: NIGHT, stage: null, source: "connect_card", captured_at: "2026-12-02T18:05:00Z" }])
    );
    expect((await json(await guestsGET(get(`/nights/${NIGHT}/guests`), params({ nightId: NIGHT })))).body).toEqual({
      guests: [{ captureId: "c2", firstName: "Typed", source: "connect_card", capturedAt: "2026-12-02T18:05:00Z" }],
    });
    // Data 4b04b319: every self-submitted card is the placeholder "Card guest" (any age); passed through unchanged
    store.listHostNightPeople.mockResolvedValueOnce(
      ok([{ person_id: null, capture_id: "c3", first_name: "Card guest", campus_id: CAMPUS, night_id: NIGHT, stage: null, source: "connect_card", captured_at: "2026-12-02T18:06:00Z" }])
    );
    expect((await json(await guestsGET(get(`/nights/${NIGHT}/guests`), params({ nightId: NIGHT })))).body).toEqual({
      guests: [{ captureId: "c3", firstName: "Card guest", source: "connect_card", capturedAt: "2026-12-02T18:06:00Z" }],
    });
    store.listHostNightPeople.mockResolvedValueOnce(sqlstate("42501"));
    expect((await guestsGET(get(`/nights/${NIGHT}/guests`), params({ nightId: NIGHT }))).status).toBe(403);
  });

  it("F1b: new, same-campus, other-campus and opted-out captures give the SAME shape: capture id, name, source and time only; no person id, stage or campus", async () => {
    const row = (over: Record<string, unknown>) => ({ person_id: null, capture_id: "c", first_name: "Zed", campus_id: CAMPUS, night_id: NIGHT, stage: null, source: "host_added", captured_at: "2026-12-02T18:00:00Z", ...over });
    store.listHostNightPeople.mockResolvedValueOnce(
      ok([
        row({ capture_id: "c-new", person_id: PERSON, stage: "new" }), // new person
        row({ capture_id: "c-same", first_name: "Owned", person_id: OTHER, stage: "assigned" }), // known at this campus (today's Data)
        row({ capture_id: "c-other", person_id: null, stage: null }), // known at another campus
        row({ capture_id: "c-opted", person_id: null, stage: null, campus_id: null }), // opted-out capture (Data's D5: typed row, person_id NULL)
      ])
    );
    const { status, body } = await json(await guestsGET(get(`/nights/${NIGHT}/guests`), params({ nightId: NIGHT })));
    expect(status).toBe(200);
    const guests = (body as { guests: Record<string, unknown>[] }).guests;
    expect(guests.map((g) => g.captureId)).toEqual(["c-new", "c-same", "c-other", "c-opted"]);
    for (const g of guests) expect(Object.keys(g).sort()).toEqual(["captureId", "capturedAt", "firstName", "source"]);
    expect(JSON.stringify(body)).not.toMatch(new RegExp(`${PERSON}|${OTHER}|assigned|"stage"|personId|campus`));
  });

  it("counts: { delta } bumps atomically, { value } sets (replays); not both, never zero", async () => {
    store.bumpNightCount.mockResolvedValueOnce(ok(52));
    expect(await json(await countsPOST(post(`/nights/${NIGHT}/counts`, { kind: "in_room", delta: 1 }), params({ nightId: NIGHT })))).toMatchObject({ status: 200, body: { counts: { in_room: 52 } } });
    expect(store.bumpNightCount).toHaveBeenCalledWith(USER, NIGHT, "in_room", 1);
    expect(store.setNightCount).not.toHaveBeenCalled();
    for (const bad of [{ kind: "in_room", delta: 0 }, { kind: "in_room", delta: 1001 }, { kind: "in_room", delta: 1, value: 3 }]) {
      expect((await countsPOST(post(`/nights/${NIGHT}/counts`, bad), params({ nightId: NIGHT }))).status).toBe(400);
    }
    expect(store.bumpNightCount).toHaveBeenCalledTimes(1);
  });

  it("explaining a gap: refused where there is no gap, or more than is missing", async () => {
    const none = await gapsPOST(post(`/nights/${NIGHT}/gaps`, { kind: "healed", reason: "left_before_details" }), params({ nightId: NIGHT }));
    expect(await json(none)).toMatchObject({ status: 400, body: { code: "invalid_input" } });
    const tooMany = await gapsPOST(post(`/nights/${NIGHT}/gaps`, { kind: "gave_life", reason: "declined_number", quantity: 2 }), params({ nightId: NIGHT }));
    expect(tooMany.status).toBe(400);
    expect(store.explainGap).not.toHaveBeenCalled();

    store.explainGap.mockResolvedValueOnce(ok("gap-1"));
    store.readNightState.mockResolvedValueOnce(ok(state())).mockResolvedValueOnce(ok(clean()));
    const res = await gapsPOST(post(`/nights/${NIGHT}/gaps`, { kind: "gave_life", reason: "declined_number" }), params({ nightId: NIGHT }));
    expect(await json(res)).toMatchObject({ status: 200, body: { night: { canClose: true } } });
    expect(store.explainGap).toHaveBeenCalledWith(USER, { nightId: NIGHT, kind: "gave_life", reason: "declined_number", quantity: 1, note: null });
  });

  it("close is refused with the open gaps; HU003 re-reads them", async () => {
    const early = await closePOST(post(`/nights/${NIGHT}/close`, {}), params({ nightId: NIGHT }));
    expect(await json(early)).toMatchObject({ status: 409, body: { code: "gap_unresolved", gaps: [expect.objectContaining({ kind: "gave_life", missing: 1 })] } });
    expect(store.closeNight).not.toHaveBeenCalled();

    store.readNightState
      .mockResolvedValueOnce(ok(clean()))
      .mockResolvedValueOnce(ok(state({ gaps: [{ kind: "gave_life", counted: 5, added: 2, explained: 0, missing: 3 }] })));
    store.closeNight.mockResolvedValueOnce(sqlstate("HU003"));
    const raced = await closePOST(post(`/nights/${NIGHT}/close`, {}), params({ nightId: NIGHT }));
    expect(await json(raced)).toMatchObject({ status: 409, body: { code: "gap_unresolved", gaps: [expect.objectContaining({ kind: "gave_life", missing: 3 })] } });
  });

  it("closes a clean night and returns Data's summary", async () => {
    store.readNightState.mockResolvedValue(ok(clean()));
    store.closeNight.mockResolvedValueOnce(ok({ night_id: NIGHT, closed_at: "x", people_added: 4, with_owner: 1, waiting_for_owner: 3 }));
    const res = await closePOST(post(`/nights/${NIGHT}/close`, {}), params({ nightId: NIGHT }));
    expect(await json(res)).toMatchObject({ status: 200, body: { closed: { peopleAdded: 4, withOwner: 1, waitingForOwner: 3 } } });
    expect(store.closeNight).toHaveBeenCalledWith(USER, NIGHT);
  });

  describe("F1c (#844 review): a host gets no match-type signal from the close summary or the gap lines", () => {
    // Review's zz844n scenario: one host-added number of each kind, then close (Data's summary differs by kind).
    const kinds: Array<[string, { people_added: number; with_owner: number; waiting_for_owner: number }]> = [
      ["new", { people_added: 1, with_owner: 0, waiting_for_owner: 1 }],
      ["same campus, unowned", { people_added: 1, with_owner: 0, waiting_for_owner: 1 }],
      ["same campus, owned", { people_added: 1, with_owner: 1, waiting_for_owner: 0 }],
      ["other campus", { people_added: 1, with_owner: 0, waiting_for_owner: 0 }],
      ["opted out", { people_added: 1, with_owner: 0, waiting_for_owner: 1 }],
    ];
    const oneCapture = () => state({ gaps: [], added: { connect_card: 0, host_added: 1, after_the_night: 0 } });

    it("closing: every kind answers a host the identical body, the capture total only", async () => {
      viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("host")]));
      const bodies: string[] = [];
      for (const [, summary] of kinds) {
        store.readNightState.mockResolvedValue(ok(oneCapture()));
        store.closeNight.mockResolvedValueOnce(ok({ night_id: NIGHT, closed_at: "x", ...summary }));
        const res = await closePOST(post(`/nights/${NIGHT}/close`, {}), params({ nightId: NIGHT }));
        expect(res.status).toBe(200);
        const text = await res.text();
        bodies.push(text);
        expect(JSON.parse(text).closed).toEqual({ capturesAdded: 1 });
        expect(text).not.toMatch(/peopleAdded|withOwner|waitingForOwner|with_owner|waiting_for_owner|people_added/);
      }
      expect(new Set(bodies).size).toBe(1);
    });

    it("closing: a captain, a covering national admin and an FFSA admin keep the full summary", async () => {
      for (const viewer of [asViewer([grant("captain")]), asViewer([grant("national_admin", "national", null)]), asViewer([], true)]) {
        viewerMock.readHulcViewer.mockResolvedValue(viewer);
        store.readNightState.mockResolvedValue(ok(oneCapture()));
        store.closeNight.mockResolvedValueOnce(ok({ night_id: NIGHT, closed_at: "x", people_added: 1, with_owner: 1, waiting_for_owner: 0 }));
        const res = await closePOST(post(`/nights/${NIGHT}/close`, {}), params({ nightId: NIGHT }));
        expect(await json(res)).toMatchObject({ status: 200, body: { closed: { peopleAdded: 1, withOwner: 1, waitingForOwner: 0 } } });
      }
    });

    it("a host whose campus read fails is treated as a host (fail closed)", async () => {
      viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
      store.getCampus.mockResolvedValue({ data: null, error: { code: "XX000", message: "x" } });
      store.readNightState.mockResolvedValue(ok(oneCapture()));
      store.closeNight.mockResolvedValueOnce(ok({ night_id: NIGHT, closed_at: "x", people_added: 1, with_owner: 1, waiting_for_owner: 0 }));
      const res = await closePOST(post(`/nights/${NIGHT}/close`, {}), params({ nightId: NIGHT }));
      expect((await json(res)).body.closed).toEqual({ capturesAdded: 1 });
    });

    it("gap lines (GET, the 409 gap list and the explain answer): a host sees counted / explained / missing, never the per-line added count", async () => {
      // Review's zz844o scenario: one ticked response; added is 1 for every kind but 0 for an opted-out person.
      viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("host")]));
      const row = (added: number) => ({ kind: "gave_life", counted: 1, added, explained: 0, missing: 1 - added });
      for (const added of [1, 0]) {
        store.readNightState.mockResolvedValue(ok(state({ gaps: [row(added)] })));
        const res = await json(await nightGET(get(`/nights/${NIGHT}`), params({ nightId: NIGHT })));
        const lines = (res.body.night as { gaps: Record<string, unknown>[] }).gaps;
        for (const line of lines) expect(Object.keys(line).sort()).toEqual(["counted", "explained", "kind", "missing"]);
        expect((res.body.night as { added: { total: number } }).added.total).toBe(2);
      }
      store.readNightState.mockResolvedValue(ok(state({ gaps: [row(0)] })));
      const refused = await json(await closePOST(post(`/nights/${NIGHT}/close`, {}), params({ nightId: NIGHT })));
      expect(refused).toMatchObject({ status: 409, body: { code: "gap_unresolved" } });
      expect(JSON.stringify(refused.body)).not.toContain('"added"');
      // a captain keeps it
      viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
      const full = await json(await nightGET(get(`/nights/${NIGHT}`), params({ nightId: NIGHT })));
      expect((full.body.night as { gaps: Record<string, unknown>[] }).gaps[0]).toMatchObject({ kind: "gave_life", added: 0 });
    });
  });

  it("an unknown database error is a 500 with no database text", async () => {
    store.listNights.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "relation secret_detail" } });
    const { status, body } = await json(await nightsGET(get("/nights"), params({})));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("secret_detail");
  });
});

describe("HULC routes: inbox", () => {
  it("captains and core team see it; hosts and helpers do not", async () => {
    for (const role of ["captain", "core_team"] as const) {
      viewerMock.readHulcViewer.mockResolvedValueOnce(asViewer([grant(role)]));
      expect((await inboxGET(get("/inbox"), params({}))).status).toBe(200);
    }
    for (const role of ["host", "follow_up_helper", "member"] as const) {
      viewerMock.readHulcViewer.mockResolvedValueOnce(asViewer([grant(role)]));
      expect((await inboxGET(get(`/inbox?campusId=${CAMPUS}`), params({}))).status).toBe(403);
    }
  });

  it("defaults to the one campus a viewer leads; asks when there are several", async () => {
    await inboxGET(get("/inbox"), params({}));
    expect(store.listInboxPeople).toHaveBeenCalledWith(USER, CAMPUS);
    expect(store.listCampusTeam).toHaveBeenCalledWith(USER, ADMIN, CAMPUS);
    viewerMock.readHulcViewer.mockResolvedValueOnce(asViewer([grant("captain"), grant("captain", "campus", "other-campus")]));
    expect(await json(await inboxGET(get("/inbox"), params({})))).toMatchObject({ status: 400, body: { fieldErrors: { campusId: expect.any(String) } } });
  });

  it("an FFSA admin sees any campus inbox", async () => {
    viewerMock.readHulcViewer.mockResolvedValueOnce(asViewer([], true));
    expect((await inboxGET(get(`/inbox?campusId=${CAMPUS}`), params({}))).status).toBe(200);
  });

  it("returns display names, suggestions and whether the viewer can assign others", async () => {
    store.listInboxPeople.mockResolvedValueOnce(
      ok([
        {
          id: PERSON, campus_id: CAMPUS, first_name: "Lerato", last_name: "Mokoena", stage: "new", side_state: null,
          first_source: "connect_card", created_at: "2026-12-02T10:00:00Z", is_minor: false, owner_user_id: null,
          responses: [{ response: "gave_life" }], captures: [],
        },
      ])
    );
    const { body } = await json(await inboxGET(get("/inbox"), params({})));
    expect(body).toMatchObject({ campusId: CAMPUS, campusName: "Wits", viewer: { userId: ME, canAssignOthers: true } });
    expect((body.people as Array<Record<string, unknown>>)[0]).toMatchObject({ displayName: "Lerato M.", suggested: { userId: OTHER } });
    expect(JSON.stringify(body)).not.toContain("Mokoena");
    viewerMock.readHulcViewer.mockResolvedValueOnce(asViewer([grant("core_team")]));
    expect((await json(await inboxGET(get("/inbox"), params({})))).body).toMatchObject({ viewer: { canAssignOthers: false } });
  });

  it("reconnect requests: shown to captains as 'Name L.' only; core team never even asks for them", async () => {
    store.listReconnectRequests.mockResolvedValueOnce(
      ok([{ id: "r1", person_id: PERSON, created_at: "2026-12-02T09:00:00Z", person: { first_name: "Lerato", last_name: "Mokoena", campus_id: CAMPUS } }])
    );
    const captain = await json(await inboxGET(get("/inbox"), params({})));
    expect(captain.body.reconnectRequests).toEqual([{ id: "r1", personId: PERSON, displayName: "Lerato M.", requestedAt: "2026-12-02T09:00:00Z" }]);
    expect(JSON.stringify(captain.body)).not.toContain("Mokoena");
    expect(store.listReconnectRequests).toHaveBeenCalledWith(USER, CAMPUS);
    store.listReconnectRequests.mockClear();
    viewerMock.readHulcViewer.mockResolvedValueOnce(asViewer([grant("core_team")]));
    expect((await json(await inboxGET(get("/inbox"), params({})))).body.reconnectRequests).toEqual([]);
    expect(store.listReconnectRequests).not.toHaveBeenCalled();
  });
});

describe("HULC routes: assign", () => {
  const assign = (ownerUserId: string) => assignPOST(post(`/people/${PERSON}/assign`, { ownerUserId }), params({ personId: PERSON }));

  it("core team may take an unowned person for themselves, through the RPC with their session", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    expect(await json(await assign("me"))).toEqual({ status: 200, body: { person: { id: PERSON, ownerUserId: ME, stage: "assigned" } } });
    expect(store.assignOwner).toHaveBeenCalledWith(USER, PERSON, ME);
  });

  it("core team may not assign someone else, nor take an owned person", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    expect(await json(await assign(OTHER))).toMatchObject({ status: 403, body: { code: "forbidden" } });
    store.getPersonForAssign.mockResolvedValueOnce(ok({ id: PERSON, campus_id: CAMPUS, owner_user_id: OTHER, stage: "assigned" }));
    expect(await json(await assign("me"))).toMatchObject({ status: 409, body: { code: "already_owned" } });
    expect(store.assignOwner).not.toHaveBeenCalled();
  });

  it("a captain may assign anyone; Data's refusals come back as clear codes", async () => {
    expect((await assign(OTHER)).status).toBe(200);
    expect(store.assignOwner).toHaveBeenCalledWith(USER, PERSON, OTHER);
    for (const [code, api] of [["HU001", "owner_at_cap"], ["HU002", "owner_not_eligible"], ["HU009", "person_not_contactable"], ["P0002", "not_found"]] as const) {
      store.assignOwner.mockResolvedValueOnce(sqlstate(code));
      expect((await json(await assign(OTHER))).body).toMatchObject({ code: api });
    }
  });

  it("hosts cannot assign; unknown people are 404; bad bodies are 400", async () => {
    viewerMock.readHulcViewer.mockResolvedValueOnce(asViewer([grant("host")]));
    expect((await assign("me")).status).toBe(403);
    store.getPersonForAssign.mockResolvedValueOnce(ok(null));
    expect((await assign("me")).status).toBe(404);
    expect((await assign("someone")).status).toBe(400);
    expect((await assignPOST(post("/people/x/assign", { ownerUserId: "me" }), params({ personId: "x" }))).status).toBe(404);
  });
});
