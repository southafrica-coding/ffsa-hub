import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Delta 3 routes: counts with a key, the volunteer agreement gate, pickers,
// my people, unassign, the host QR. Mocks only (department opener, viewer,
// Data's store functions, the key limiter, the profile-gate decision).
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

const gate = vi.hoisted(() => ({ hulcSkipsStaffProfileGate: vi.fn() }));
vi.mock("@/lib/hulc/profile-gate", () => gate);

const store = vi.hoisted(() => ({
  assignOwner: vi.fn(),
  attachHeldCapture: vi.fn(),
  confirmReconnect: vi.fn(),
  listNightHeldCaptures: vi.fn(),
  addNightCount: vi.fn(),
  canRunNight: vi.fn(),
  getCampus: vi.fn(),
  getLiveNightLink: vi.fn(),
  getPersonForAssign: vi.fn(),
  ensureNightLink: vi.fn(),
  listActiveCampuses: vi.fn(),
  listInboxPeople: vi.fn(),
  listCampusTeam: vi.fn(),
  listReconnectRequests: vi.fn(),
  listMyPeople: vi.fn(),
  listNightTypes: vi.fn(),
  readAcceptance: vi.fn(),
  currentAgreementVersion: vi.fn(),
  listOwnAcceptedVersions: vi.fn(),
  readNightCounts: vi.fn(),
  readNightState: vi.fn(),
  acceptAgreement: vi.fn(),
}));
vi.mock("@/lib/hulc/store", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/hulc/store")>()),
  ...store,
}));

import { POST as countsPOST } from "./nights/[nightId]/counts/route";
import { GET as inboxGET } from "./inbox/route";
import { GET as agreementGET, POST as agreementPOST } from "./agreement/route";
import { GET as campusesGET } from "./campuses/route";
import { GET as nightTypesGET } from "./night-types/route";
import { GET as myPeopleGET } from "./my-people/route";
import { POST as unassignPOST } from "./people/[personId]/unassign/route";
import { GET as linkGET, POST as linkPOST } from "./nights/[nightId]/connect-link/route";
import { POST as confirmPOST } from "./reconnect-requests/[requestId]/confirm/route";
import { GET as heldGET } from "./nights/[nightId]/held-captures/route";
import { POST as attachPOST } from "./nights/[nightId]/held-captures/[captureId]/attach/route";
import { HULC_AGREEMENT_VERSION, type HulcRoleGrant, type HulcViewer } from "@/lib/hulc/contract";

const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAMPUS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CAMPUS_2 = "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2";
const CAMPUS_3 = "c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3";
const REGION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const REGION_2 = "d2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2";
const NIGHT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const PERSON = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const KEY = "batch_0123456789abcdef";

const ok = <T>(data: T) => ({ data, error: null });
const fail = (code: string) => ({ data: null, error: { code, message: code } });
const grant = (role: HulcRoleGrant["role"], scopeType: HulcRoleGrant["scopeType"] = "campus", scopeId: string | null = CAMPUS): HulcRoleGrant => ({ role, scopeType, scopeId, expiresAt: null });
const asViewer = (grants: HulcRoleGrant[], isFfsaAdmin = false): HulcViewer => ({ canUseHulcFollowUp: isFfsaAdmin || grants.length > 0, fieldOnly: false, isFfsaAdmin, grants });

const url = (path: string) => `https://hub.test/api/departments/hulk/hulc${path}`;
const get = (path: string) => new Request(url(path));
const post = (path: string, body: unknown) => new Request(url(path), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve({ slug: "hulk", ...p }) });
async function json(res: Response) {
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const USER = { session: "user" };
const ADMIN = { session: "service" };
const campusRow = (id = CAMPUS, region_id = REGION) => ({ id, name: id === CAMPUS ? "Wits" : "Other", region_id, is_active: true });
const nightRow = (over: Record<string, unknown> = {}) => ({ id: NIGHT, campus_id: CAMPUS, title: null, location: null, starts_at: "2026-12-05T17:00:00Z", status: "open", campus: { name: "Wits" }, night_type: { name: "Jesus Night" }, ...over });
const link = (over: Record<string, unknown> = {}) => ({ id: "11111111-1111-4111-8111-111111111111", token: "T".repeat(32), campus_id: CAMPUS, night_id: NIGHT, created_at: "2026-12-02T20:00:00Z", ...over });

beforeEach(() => {
  vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
  vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false"); // the gate is on by default; the agreement block turns it on
  open.openDepartment.mockResolvedValue({ supabase: USER, admin: ADMIN, userId: ME, department: { slug: "hulk" }, access: {} });
  viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
  gate.hulcSkipsStaffProfileGate.mockResolvedValue(true);
  store.canRunNight.mockResolvedValue(ok(true));
  store.addNightCount.mockResolvedValue(ok(12));
  store.readNightCounts.mockResolvedValue(ok({ in_room: 12 }));
  store.getCampus.mockImplementation(async (_c: unknown, id: string) => ok(campusRow(id)));
  store.readNightState.mockResolvedValue(ok({ night: nightRow() }));
  store.currentAgreementVersion.mockResolvedValue(ok(HULC_AGREEMENT_VERSION));
  store.listOwnAcceptedVersions.mockResolvedValue(ok([]));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("counts: Data's hulc_add_count (484)", () => {
  const send = (body: unknown) => countsPOST(post(`/nights/${NIGHT}/counts`, body), params({ nightId: NIGHT }));
  const UUID = /^[A-Za-z0-9_-]{16,100}$/;

  it("a live tap sends no key: the server gives hulc_add_count a fresh valid key (an atomic add, no dedupe), a new key every tap", async () => {
    const res = await json(await send({ kind: "in_room", delta: 3 }));
    expect(res.status).toBe(200);
    await send({ kind: "in_room", delta: 3 });
    const [first, second] = store.addNightCount.mock.calls;
    expect(first.slice(0, 4)).toEqual([USER, NIGHT, "in_room", 3]);
    expect(first[4]).toMatch(UUID);
    expect(second[4]).toMatch(UUID);
    expect(first[4]).not.toBe(second[4]);
    expect(store.canRunNight).not.toHaveBeenCalled();
    expect((res.body.counts as Record<string, number>).in_room).toBe(12);
  });

  it("an offline batch: one summed delta with the client's key; a replay answers the current sums, not the stale first result (S1)", async () => {
    expect((await send({ kind: "in_room", delta: 7, idempotencyKey: KEY })).status).toBe(200);
    expect(store.addNightCount).toHaveBeenCalledWith(USER, NIGHT, "in_room", 7, KEY);
    // Data still returns the stored first result (40); another host has since added, so the table is 50.
    store.addNightCount.mockResolvedValue(ok(40));
    store.readNightCounts.mockResolvedValue(ok({ in_room: 50, gave_life: 3 }));
    const again = await json(await send({ kind: "in_room", delta: 7, idempotencyKey: KEY }));
    expect(again.status).toBe(200);
    expect(again.body.counts).toMatchObject({ in_room: 50, gave_life: 3 });
    expect(store.addNightCount).toHaveBeenCalledTimes(2);
    expect(store.addNightCount.mock.calls[1]![4]).toBe(KEY);
    // Fresh read failed: fall back to the RPC result for that kind only.
    store.addNightCount.mockResolvedValueOnce(ok(40));
    store.readNightCounts.mockResolvedValueOnce(fail("XX000"));
    const fallback = await json(await send({ kind: "in_room", delta: 7, idempotencyKey: KEY }));
    expect(fallback.status).toBe(200);
    expect((fallback.body.counts as Record<string, number>).in_room).toBe(40);
  });

  it("Data's errors map: closed night 409, not allowed 403, unknown night 404, a bad key from the database 400; the app keeps no key state", async () => {
    for (const [code, status] of [["HU004", 409], ["42501", 403], ["P0002", 404], ["22023", 400]] as const) {
      store.addNightCount.mockResolvedValueOnce(fail(code));
      expect((await send({ kind: "in_room", delta: 7, idempotencyKey: KEY })).status).toBe(status);
    }
  });

  it("rejects a bad key, a zero delta, and the legacy value body (removed: the UI sends deltas)", async () => {
    expect((await send({ kind: "in_room", delta: 1, idempotencyKey: "short" })).status).toBe(400);
    expect((await send({ kind: "in_room", delta: 0 })).status).toBe(400);
    expect((await send({ kind: "in_room", delta: 1, value: 4 })).status).toBe(400);
    expect((await send({ kind: "in_room", value: 4, idempotencyKey: KEY })).status).toBe(400);
    expect((await send({ kind: "in_room", value: 40 })).status).toBe(400);
    expect(store.addNightCount).not.toHaveBeenCalled();
  });
});

describe("volunteer agreement (item C, provisional, default ON; \"false\" turns it off)", () => {
  const inbox = () => inboxGET(get(`/inbox?campusId=${CAMPUS}`), params({}));
  const GATED = () => {
    vi.stubEnv("HULC_AGREEMENT_REQUIRED", ""); // unset-like: the default is ON
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    store.currentAgreementVersion.mockResolvedValue(ok(HULC_AGREEMENT_VERSION));
    store.listOwnAcceptedVersions.mockResolvedValue(ok([]));
  };
  beforeEach(() => {
    store.listInboxPeople.mockResolvedValue(ok([]));
    store.listCampusTeam.mockResolvedValue(ok([]));
    store.listReconnectRequests.mockResolvedValue(ok([]));
  });

  it("explicitly off (\"false\"): nothing is gated and nothing is read", async () => {
    vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false");
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    expect((await inbox()).status).toBe(200);
    expect(store.currentAgreementVersion).not.toHaveBeenCalled();
    expect(store.listOwnAcceptedVersions).not.toHaveBeenCalled();
    expect(gate.hulcSkipsStaffProfileGate).not.toHaveBeenCalled();
  });

  it("flag on: a gated volunteer who has not accepted gets 403 agreement_required on data routes", async () => {
    GATED();
    expect(await json(await inbox())).toMatchObject({ status: 403, body: { code: "agreement_required" } });
    expect((await json(await myPeopleGET(get("/my-people"), params({})))).body.code).toBe("agreement_required");
    expect((await json(await countsPOST(post(`/nights/${NIGHT}/counts`, { kind: "in_room", delta: 1 }), params({ nightId: NIGHT })))).body.code).toBe("agreement_required");
    expect(store.addNightCount).not.toHaveBeenCalled();
  });

  it("flag on: an accepted older version is 403 agreement_required after the active version is bumped", async () => {
    GATED();
    store.listOwnAcceptedVersions.mockResolvedValue(ok([HULC_AGREEMENT_VERSION]));
    store.currentAgreementVersion.mockResolvedValue(ok("2026-12-draft-2"));
    expect(await json(await inbox())).toMatchObject({ status: 403, body: { code: "agreement_required" } });
  });

  it("flag on: accepted the current version (from Data's RPC) passes", async () => {
    GATED();
    store.listOwnAcceptedVersions.mockResolvedValue(ok([HULC_AGREEMENT_VERSION]));
    expect((await inbox()).status).toBe(200);
    expect(store.currentAgreementVersion).toHaveBeenCalledWith(USER);
    expect(store.listOwnAcceptedVersions).toHaveBeenCalledWith(USER, ME);
  });

  it("follow-up flag off: the whole feature (and so the gate) is 404, nothing is read", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "false");
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    expect((await inbox()).status).toBe(404);
    expect(store.currentAgreementVersion).not.toHaveBeenCalled();
  });

  it("flag on: FFSA admins and staff (who do not skip the staff profile gate) are not asked", async () => {
    GATED();
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([], true));
    expect((await inbox()).status).toBe(200);
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
    gate.hulcSkipsStaffProfileGate.mockResolvedValue(false);
    expect((await inbox()).status).toBe(200);
  });

  it("flag on and storage failing: 500, never a fake pass", async () => {
    GATED();
    store.currentAgreementVersion.mockResolvedValue(fail("42883"));
    expect((await inbox()).status).toBe(500);
  });

  it("GET /agreement never gated: { accepted, version, required }", async () => {
    GATED();
    expect(await json(await agreementGET(get("/agreement"), params({})))).toMatchObject({
      status: 200,
      body: { accepted: false, version: HULC_AGREEMENT_VERSION, required: true },
    });
    store.listOwnAcceptedVersions.mockResolvedValue(ok([HULC_AGREEMENT_VERSION]));
    expect((await json(await agreementGET(get("/agreement"), params({})))).body).toMatchObject({ accepted: true, required: false });
  });

  it("GET /agreement explicitly off and no table yet: not accepted, not required, no error", async () => {
    vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false");
    store.currentAgreementVersion.mockResolvedValue(fail("42P01"));
    store.listOwnAcceptedVersions.mockResolvedValue(fail("42P01"));
    expect(await json(await agreementGET(get("/agreement"), params({})))).toMatchObject({
      status: 200,
      body: { accepted: false, version: "", required: false },
    });
  });

  it("POST /agreement records the current version for the caller (201) and is never gated", async () => {
    GATED();
    store.acceptAgreement.mockResolvedValue(ok(true));
    const res = await json(await agreementPOST(post("/agreement", { version: HULC_AGREEMENT_VERSION }), params({})));
    expect(res).toMatchObject({ status: 201, body: { accepted: true } });
    // Data's hulc_accept_agreement with the caller's own session (no service role write, no table insert from the app)
    expect(store.acceptAgreement).toHaveBeenCalledWith(USER, HULC_AGREEMENT_VERSION);
    store.acceptAgreement.mockResolvedValue(fail("42501"));
    expect((await agreementPOST(post("/agreement", { version: HULC_AGREEMENT_VERSION }), params({}))).status).toBe(403);
  });

  it("POST /agreement with any version other than the current one: 400 invalid_input, nothing stored", async () => {
    GATED();
    const res = await json(await agreementPOST(post("/agreement", { version: "2020-old" }), params({})));
    expect(res).toMatchObject({
      status: 400,
      body: { code: "invalid_input", fieldErrors: { version: expect.any(String) }, version: HULC_AGREEMENT_VERSION },
    });
    expect(store.acceptAgreement).not.toHaveBeenCalled();
    expect((await json(await agreementPOST(post("/agreement", { version: "2026-12-draft-2" }), params({})))).status).toBe(400);
    expect((await agreementPOST(post("/agreement", {}), params({}))).status).toBe(400);
  });

  it("the pickers stay open to an unaccepted volunteer (bootstrap)", async () => {
    GATED();
    store.listActiveCampuses.mockResolvedValue(ok([]));
    store.listNightTypes.mockResolvedValue(ok([]));
    expect((await campusesGET(get("/campuses"), params({}))).status).toBe(200);
    expect((await nightTypesGET(get("/night-types"), params({}))).status).toBe(200);
  });
});

describe("pickers and my people", () => {
  it("campuses: only what the caller's grants cover, with what they can do there", async () => {
    store.listActiveCampuses.mockResolvedValue(
      ok([
        { id: CAMPUS, name: "Wits", region_id: REGION, city: "Johannesburg" },
        { id: CAMPUS_2, name: "UJ", region_id: REGION, city: null },
        { id: CAMPUS_3, name: "UCT", region_id: REGION_2, city: "Cape Town" },
      ])
    );
    // A campus core-team member at Wits and region captain of REGION_2.
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team"), grant("captain", "region", REGION_2)]));
    const res = await json(await campusesGET(get("/campuses"), params({})));
    const campuses = res.body.campuses as Array<{ id: string; roles: string[]; can: Record<string, boolean> }>;
    expect(campuses.map((c) => c.id)).toEqual([CAMPUS, CAMPUS_3]);
    expect(campuses[0]).toMatchObject({ roles: ["core_team"], can: { inbox: true, createNight: false, assign: false, manageTeam: false } });
    expect(campuses[1]).toMatchObject({ roles: ["captain"], can: { inbox: true, createNight: true, assign: true, manageTeam: true } });
  });

  it("campuses: national admins and FFSA admins see them all; a host sees only theirs", async () => {
    const all = [
      { id: CAMPUS, name: "Wits", region_id: REGION, city: null },
      { id: CAMPUS_3, name: "UCT", region_id: REGION_2, city: null },
    ];
    store.listActiveCampuses.mockResolvedValue(ok(all));
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([], true));
    expect(((await json(await campusesGET(get("/campuses"), params({})))).body.campuses as unknown[]).length).toBe(2);
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("national_admin", "national", null)]));
    expect(((await json(await campusesGET(get("/campuses"), params({})))).body.campuses as unknown[]).length).toBe(2);
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("host")]));
    const host = (await json(await campusesGET(get("/campuses"), params({})))).body.campuses as Array<{ id: string; can: { createNight: boolean; inbox: boolean } }>;
    expect(host.map((c) => c.id)).toEqual([CAMPUS]);
    expect(host[0]!.can).toMatchObject({ createNight: true, inbox: false });
  });

  it("night types: active ones in Data's order, camelCased", async () => {
    store.listNightTypes.mockResolvedValue(ok([{ id: NIGHT, slug: "jesus-night", name: "Jesus Night", counts_responses: true }]));
    expect(await json(await nightTypesGET(get("/night-types"), params({})))).toMatchObject({
      status: 200,
      body: { nightTypes: [{ id: NIGHT, slug: "jesus-night", name: "Jesus Night", countsResponses: true }] },
    });
  });

  it("my people: owner = me through the session client", async () => {
    store.listMyPeople.mockResolvedValue(
      ok([
        {
          id: PERSON, campus_id: CAMPUS, first_name: "Lerato", last_name: "Mokoena", stage: "assigned", side_state: null, first_source: "connect_card",
          created_at: "2026-12-02T18:00:00Z", is_minor: false, owner_user_id: ME, owner_assigned_at: "2026-12-02T19:00:00Z", next_step: "Call", next_step_at: null,
          responses: [{ response: "gave_life" }], captures: [{ night: { night_type: { name: "Jesus Night" } } }],
        },
      ])
    );
    const res = await json(await myPeopleGET(get("/my-people"), params({})));
    expect(store.listMyPeople).toHaveBeenCalledWith(USER, ME);
    expect(res.body.people).toEqual([
      {
        id: PERSON, campusId: CAMPUS, displayName: "Lerato M.", stage: "assigned", sideState: null, source: "connect_card",
        summary: "Gave their life · Jesus Night · scanned", isMinor: false, createdAt: "2026-12-02T18:00:00Z",
        ownerAssignedAt: "2026-12-02T19:00:00Z", nextStep: "Call", nextStepAt: null,
        // Wave 4: overdue flag + WhatsApp template (no phone visible in this mock).
        hoursWaiting: expect.any(Number), isOverdue48h: expect.any(Boolean),
        whatsappTemplate: expect.objectContaining({ message: expect.stringContaining("Hi Lerato!"), url: null, phoneE164: null }),
      },
    ]);
  });
});

describe("unassign (item 9)", () => {
  const send = () => unassignPOST(post(`/people/${PERSON}/unassign`, {}), params({ personId: PERSON }));
  const person = (owner: string | null) => ok({ id: PERSON, campus_id: CAMPUS, owner_user_id: owner, stage: owner ? "assigned" : "new" });

  // Data keeps next_step, clears next_step_at, and the trigger writes the timeline; the route does not rewrite those columns.
  it("a captain: Data's hulc_assign_owner(person, null) with the session", async () => {
    store.getPersonForAssign.mockResolvedValue(person(OTHER));
    store.assignOwner.mockResolvedValue(ok({ id: PERSON, campus_id: CAMPUS, owner_user_id: null, stage: "new" }));
    expect(await json(await send())).toMatchObject({ status: 200, body: { person: { id: PERSON, ownerUserId: null, stage: "new" } } });
    expect(store.assignOwner).toHaveBeenCalledWith(USER, PERSON, null);
  });

  it("the current owner (core team): the same RPC, hulc_assign_owner(person, null) with the session; no service-role write (484)", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    store.getPersonForAssign.mockResolvedValue(person(ME));
    store.assignOwner.mockResolvedValue(ok({ id: PERSON, campus_id: CAMPUS, owner_user_id: null, stage: "new" }));
    expect((await send()).status).toBe(200);
    expect(store.assignOwner).toHaveBeenCalledWith(USER, PERSON, null);
  });

  it("core team who do not own the person: 403; a person nobody can see: 404", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("core_team")]));
    store.getPersonForAssign.mockResolvedValue(person(OTHER));
    expect((await send()).status).toBe(403);
    expect(store.assignOwner).not.toHaveBeenCalled();
    store.getPersonForAssign.mockResolvedValue(ok(null));
    expect((await send()).status).toBe(404);
  });

  it("already unowned: success, nothing written (a double tap is harmless)", async () => {
    store.getPersonForAssign.mockResolvedValue(person(null));
    expect(await json(await send())).toMatchObject({ status: 200, body: { person: { ownerUserId: null } } });
    expect(store.assignOwner).not.toHaveBeenCalled();
  });

  it("opted out or merged: Data's person_not_contactable (409) comes through", async () => {
    store.getPersonForAssign.mockResolvedValue(person(OTHER));
    store.assignOwner.mockResolvedValue(fail("HU009"));
    expect((await json(await send())).body.code).toBe("person_not_contactable");
  });
});

describe("host QR (item 4)", () => {
  const send = (method: "GET" | "POST", body: unknown = {}) =>
    method === "GET" ? linkGET(get(`/nights/${NIGHT}/connect-link`), params({ nightId: NIGHT })) : linkPOST(post(`/nights/${NIGHT}/connect-link`, body), params({ nightId: NIGHT }));

  it("GET: the live link, or null when there is none yet", async () => {
    store.getLiveNightLink.mockResolvedValue(ok(null));
    expect(await json(await send("GET"))).toMatchObject({ status: 200, body: { link: null } });
    store.getLiveNightLink.mockResolvedValue(ok(link()));
    const res = await json(await send("GET"));
    expect(res.body.link).toEqual({
      nightId: NIGHT, campusId: CAMPUS, token: "T".repeat(32), path: `/connect/hulc/${"T".repeat(32)}`,
      url: `https://hub.test/connect/hulc/${"T".repeat(32)}`, createdAt: "2026-12-02T20:00:00Z",
    });
  });

  it("only someone who can run the night (checked with the session): 403 otherwise, and the link table is not touched", async () => {
    store.canRunNight.mockResolvedValue(ok(false));
    expect((await send("GET")).status).toBe(403);
    expect((await send("POST")).status).toBe(403);
    expect(store.getLiveNightLink).not.toHaveBeenCalled();
    store.canRunNight.mockResolvedValue(ok(true));
    store.readNightState.mockResolvedValue(ok(null));
    expect((await send("GET")).status).toBe(404);
  });

  it("POST: Data's hulc_ensure_night_link(night, rotate=false) with the session creates or returns the live link (201); the app mints no token", async () => {
    store.ensureNightLink.mockResolvedValue(ok(link()));
    const res = await json(await send("POST"));
    expect(res.status).toBe(201);
    expect(store.ensureNightLink).toHaveBeenCalledWith(USER, NIGHT, false);
    expect((res.body.link as { token: string }).token).toBe("T".repeat(32));
    expect(store.getLiveNightLink).not.toHaveBeenCalled();
  });

  it("POST again returns the same link (the RPC is idempotent); Data's refusals map (42501 403, P0002 404)", async () => {
    store.ensureNightLink.mockResolvedValue(ok(link()));
    expect((await send("POST")).status).toBe(201);
    expect((await send("POST")).status).toBe(201);
    store.ensureNightLink.mockResolvedValueOnce(fail("42501"));
    expect((await send("POST")).status).toBe(403);
    store.ensureNightLink.mockResolvedValueOnce(fail("P0002"));
    expect((await send("POST")).status).toBe(404);
  });

  it("rotate: a host may not (Backend's rule, checked before the RPC); a captain rotates in one RPC call", async () => {
    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("host")]));
    expect((await send("POST", { rotate: true })).status).toBe(403);
    expect(store.ensureNightLink).not.toHaveBeenCalled();

    viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
    store.ensureNightLink.mockResolvedValue(ok(link({ token: "N".repeat(32) })));
    const res = await json(await send("POST", { rotate: true }));
    expect(res.status).toBe(201);
    expect(store.ensureNightLink).toHaveBeenCalledWith(USER, NIGHT, true);
    expect((res.body.link as { token: string }).token).toBe("N".repeat(32));
  });

  it("a failed rotate is an error and the app keeps nothing half done (the RPC is one transaction)", async () => {
    store.ensureNightLink.mockResolvedValue(fail("XX000"));
    expect((await send("POST", { rotate: true })).status).toBe(500);
  });

  it("a closed night gets no new link", async () => {
    store.readNightState.mockResolvedValue(ok({ night: nightRow({ status: "closed" }) }));
    expect((await send("POST")).status).toBe(409);
    expect(store.ensureNightLink).not.toHaveBeenCalled();
  });

  it("if the night closes between the route check and the RPC, HU004 is 409 night_closed", async () => {
    store.ensureNightLink.mockResolvedValueOnce(fail("HU004"));
    expect(await json(await send("POST"))).toMatchObject({ status: 409, body: { code: "night_closed" } });
  });
});

describe("Data efef1b18: confirm a reconnect request, held captures (D4b), attach held answers", () => {
  const REQ = "99999999-9999-4999-8999-999999999999";
  const CAP = "88888888-8888-4888-8888-888888888888";
  const confirm = (body: unknown, requestId = REQ) => confirmPOST(post(`/reconnect-requests/${requestId}/confirm`, body), params({ requestId }));
  const attach = (body: unknown, captureId = CAP) => attachPOST(post(`/nights/${NIGHT}/held-captures/${captureId}/attach`, body), params({ nightId: NIGHT, captureId }));

  it("confirm: session client, request id, reason; 200 { confirmed: true }", async () => {
    store.confirmReconnect.mockResolvedValue(ok(true));
    expect(await json(await confirm({ reason: "  Spoke to her on the phone  " }))).toEqual({ status: 200, body: { confirmed: true } });
    // Reason is passed through as posted (no pre-RPC trim / length check); Data decides.
    expect(store.confirmReconnect).toHaveBeenCalledWith(USER, REQ, "  Spoke to her on the phone  ");
  });

  it("confirm: in-scope empty, zero-width, missing or over-long (>500) reason is 400 from the RPC's 22023; a bad id is still 404 before the body is read", async () => {
    store.confirmReconnect.mockResolvedValue(fail("22023"));
    const cases: [unknown, string][] = [
      [{ reason: "" }, ""],
      [{ reason: "\u200B\u200B" }, "\u200B\u200B"],
      [{}, ""],
      [{ reason: "x".repeat(501) }, "x".repeat(501)],
    ];
    for (const [body, sent] of cases) {
      const res = await json(await confirm(body));
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: "invalid_input" });
      expect(store.confirmReconnect).toHaveBeenLastCalledWith(USER, REQ, sent);
    }
    expect(store.confirmReconnect).toHaveBeenCalledTimes(4);
    store.confirmReconnect.mockClear();
    expect((await confirm({ reason: "ok" }, "not-a-uuid")).status).toBe(404);
    expect(store.confirmReconnect).not.toHaveBeenCalled();
  });

  it("confirm: a body over the 10k cap is 400 and Data is not called", async () => {
    store.confirmReconnect.mockResolvedValue(fail("22023"));
    expect((await confirm({ reason: "x".repeat(10_001) })).status).toBe(400);
    expect(store.confirmReconnect).not.toHaveBeenCalled();
  });

  it("confirm / attach: an unauthorised caller gets P0002 from Data even with a blank reason or an already-resolved row: always a plain 404, never a 400 or 409 that would confirm the row exists", async () => {
    store.confirmReconnect.mockResolvedValue(fail("P0002"));
    store.attachHeldCapture.mockResolvedValue(fail("P0002"));
    const outOfScope = [{ reason: "" }, { reason: "\u200B\u200B" }, { reason: "x".repeat(501) }, { reason: "ok" }];
    for (const body of outOfScope) {
      expect(await json(await confirm(body))).toMatchObject({ status: 404, body: { code: "not_found" } });
      expect(await json(await attach(body))).toMatchObject({ status: 404, body: { code: "not_found" } });
    }
    expect(store.confirmReconnect).toHaveBeenCalledWith(USER, REQ, "");
    expect(store.attachHeldCapture).toHaveBeenCalledWith(USER, CAP, "");
    expect(store.confirmReconnect).toHaveBeenCalledWith(USER, REQ, "\u200B\u200B");
    expect(store.attachHeldCapture).toHaveBeenCalledWith(USER, CAP, "\u200B\u200B");
    expect(store.confirmReconnect).toHaveBeenCalledWith(USER, REQ, "x".repeat(501));
    expect(store.attachHeldCapture).toHaveBeenCalledWith(USER, CAP, "x".repeat(501));
  });

  it("confirm: out-of-scope callers get P0002 404; already resolved 409; under-18 (HU005) 400 (42501 is not a normal confirm refusal)", async () => {
    const err = (code: string, message = code) => ({ data: null, error: { code, message } });
    const cases: [ReturnType<typeof err>, number, string?][] = [
      [err("P0002"), 404],
      [err("22023", "already_resolved: this reconnect request has already been resolved"), 409, "already_resolved"],
      [err("HU005"), 400, "minor_not_allowed"],
      [err("42501"), 403], // not the out-of-campus path (that's P0002); other 42501 still map to 403
    ];
    for (const [result, status, code] of cases) {
      store.confirmReconnect.mockResolvedValueOnce(result);
      const res = await json(await confirm({ reason: "ok" }));
      expect(res.status).toBe(status);
      if (code) expect(res.body.code).toBe(code);
    }
  });

  it("held captures (D4b): typed fields and held answers keyed by capture id; no person id", async () => {
    store.listNightHeldCaptures.mockResolvedValue(
      ok([{ capture_id: CAP, night_id: NIGHT, source: "connect_card", captured_at: "2026-12-05T18:00:00Z", first_name: "Typed", last_name: null, email: "t@example.com", responses: ["need_prayer"], prayer_need: "healing", applied_at: null }])
    );
    const res = await json(await heldGET(get(`/nights/${NIGHT}/held-captures`), params({ nightId: NIGHT })));
    expect(res).toEqual({
      status: 200,
      body: { held: [{ captureId: CAP, source: "connect_card", capturedAt: "2026-12-05T18:00:00Z", firstName: "Typed", lastName: null, email: "t@example.com", responses: ["need_prayer"], prayerNeed: "healing", appliedAt: null }] },
    });
    expect(store.listNightHeldCaptures).toHaveBeenCalledWith(USER, NIGHT);
    expect(JSON.stringify(res.body)).not.toMatch(/person/i);
    store.listNightHeldCaptures.mockResolvedValueOnce(fail("42501"));
    expect((await heldGET(get(`/nights/${NIGHT}/held-captures`), params({ nightId: NIGHT }))).status).toBe(403);
    expect((await heldGET(get("/nights/x/held-captures"), params({ nightId: "x" }))).status).toBe(404);
  });

  it("attach: 200 { attached: true } with no person in the answer; in-scope empty reason is 400 from 22023; Data's refusals map", async () => {
    store.attachHeldCapture.mockResolvedValue(ok(true));
    expect(await json(await attach({ reason: "Checked with captain" }))).toEqual({ status: 200, body: { attached: true } });
    expect(store.attachHeldCapture).toHaveBeenCalledWith(USER, CAP, "Checked with captain");
    store.attachHeldCapture.mockResolvedValueOnce(fail("22023"));
    expect(await json(await attach({}))).toMatchObject({ status: 400, body: { code: "invalid_input" } });
    expect(store.attachHeldCapture).toHaveBeenCalledWith(USER, CAP, "");
    store.attachHeldCapture.mockResolvedValueOnce({ data: null, error: { code: "22023", message: "use_confirm_reconnect: this capture has an open reconnect request" } });
    expect(await json(await attach({ reason: "ok" }))).toMatchObject({ status: 409, body: { code: "use_confirm_reconnect" } });
    store.attachHeldCapture.mockResolvedValueOnce({ data: null, error: { code: "22023", message: "opt_out_locked: reverse or confirm" } });
    expect(await json(await attach({ reason: "ok" }))).toMatchObject({ status: 409, body: { code: "opt_out_locked" } });
    store.attachHeldCapture.mockResolvedValueOnce(fail("HU005"));
    expect(await json(await attach({ reason: "ok" }))).toMatchObject({ status: 400, body: { code: "minor_not_allowed" } });
    // Out-of-campus / not fully in scope is P0002 → 404 (Data r10). A residual 42501 (e.g. no uid) is still 403.
    store.attachHeldCapture.mockResolvedValueOnce(fail("P0002"));
    expect((await attach({ reason: "ok" })).status).toBe(404);
    store.attachHeldCapture.mockResolvedValueOnce(fail("42501"));
    expect((await attach({ reason: "ok" })).status).toBe(403);
    expect((await attach({ reason: "ok" }, "bad")).status).toBe(404);
  });
});
