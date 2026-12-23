import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// S1: route-level tests for the Wave 4 HULC fields: minors / no_contact get no
// WhatsApp link, and inbox ('inbox' access) gets no phone. Mocks only.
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
  listMyPeople: vi.fn(),
  listInboxPeople: vi.fn(),
  listCampusTeam: vi.fn(),
  listReconnectRequests: vi.fn(),
  getCampus: vi.fn(),
}));
vi.mock("@/lib/hulc/store", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/hulc/store")>()),
  ...store,
}));

import { GET as myPeopleGET } from "./my-people/route";
import { GET as inboxGET } from "./inbox/route";
import type { HulcRoleGrant, HulcViewer } from "@/lib/hulc/contract";

const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CAMPUS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const REGION = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ADULT = "11111111-1111-4111-8111-111111111111";
const MINOR = "22222222-2222-4222-8222-222222222222";
const NOCONTACT = "33333333-3333-4333-8333-333333333333";

const ok = <T,>(data: T) => ({ data, error: null });
const grant = (role: HulcRoleGrant["role"]): HulcRoleGrant => ({ role, scopeType: "campus", scopeId: CAMPUS, expiresAt: null });
const asViewer = (grants: HulcRoleGrant[]): HulcViewer => ({ canUseHulcFollowUp: grants.length > 0, fieldOnly: false, isFfsaAdmin: false, grants });

/** Session client stub: table reads resolve per table; RLS result is what the test sets. */
const dbState = {
  phones: [] as Array<{ person_id: string; whatsapp_e164: string | null }>,
  noContact: [] as Array<{ id: string }>,
  noContactError: false,
};
function session() {
  return {
    from(table: string) {
      const result = () => {
        if (table === "hulc_person_contacts") return { data: dbState.phones, error: null };
        if (table === "hulc_people") return dbState.noContactError ? { data: null, error: { code: "XX000" } } : { data: dbState.noContact, error: null };
        if (table === "hulc_campuses") return { data: [{ id: CAMPUS, name: "Wits" }], error: null };
        return { data: [], error: null };
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const q: any = {};
      for (const m of ["select", "in", "eq", "is"]) q[m] = () => q;
      q.then = (resolve: (v: unknown) => unknown) => resolve(result());
      return q;
    },
    rpc: async () => ({ data: [{ user_id: ME, display_name: "Thandi Nkosi" }], error: null }),
  };
}

const person = (id: string, over: Record<string, unknown> = {}) => ({
  id, campus_id: CAMPUS, first_name: id === MINOR ? "Sipho" : "Lerato", last_name: "M", stage: "assigned", side_state: null, first_source: "connect_card",
  created_at: "2026-12-01T08:00:00Z", is_minor: id === MINOR, owner_user_id: ME, owner_assigned_at: "2026-12-01T09:00:00Z", next_step: null, next_step_at: null,
  responses: [], captures: [], ...over,
});

const params = () => ({ params: Promise.resolve({ slug: "hulk" }) });
const get = (path: string) => new Request("https://hub.test/api/departments/hulk/hulc" + path);

beforeEach(() => {
  vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
  vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false");
  open.openDepartment.mockResolvedValue({ supabase: session(), admin: {}, userId: ME, department: { slug: "hulk" }, access: {} });
  viewerMock.readHulcViewer.mockResolvedValue(asViewer([grant("captain")]));
  gate.hulcSkipsStaffProfileGate.mockResolvedValue(true);
  store.getCampus.mockResolvedValue(ok({ id: CAMPUS, name: "Wits", region_id: REGION, is_active: true }));
  store.listCampusTeam.mockResolvedValue(ok([]));
  store.listReconnectRequests.mockResolvedValue(ok([]));
  dbState.phones = [
    { person_id: ADULT, whatsapp_e164: "+27821234567" },
    { person_id: MINOR, whatsapp_e164: "+27820000000" },
    { person_id: NOCONTACT, whatsapp_e164: "+27831111111" },
  ];
  dbState.noContact = [{ id: NOCONTACT }];
  dbState.noContactError = false;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

type P = { id: string; isOverdue48h: boolean; hoursWaiting: number; whatsappTemplate: { message: string; url: string | null; phoneE164: string | null } };

describe("GET /my-people: Wave 4 fields", () => {
  it("adult gets a +27 wa.me link; minor and no_contact get none", async () => {
    store.listMyPeople.mockResolvedValue(ok([person(ADULT), person(MINOR), person(NOCONTACT)]));
    const res = await myPeopleGET(get("/my-people"), params());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { people: P[]; overdueAfterHours: number };
    expect(body.overdueAfterHours).toBe(48);
    const by = Object.fromEntries(body.people.map((p) => [p.id, p]));
    expect(by[ADULT]!.whatsappTemplate.phoneE164).toBe("+27821234567");
    expect(by[ADULT]!.whatsappTemplate.url).toMatch(/^https:\/\/wa\.me\/27821234567\?text=/);
    expect(by[ADULT]!.whatsappTemplate.message).toContain("Thandi");
    expect(by[ADULT]!.isOverdue48h).toBe(true);
    for (const id of [MINOR, NOCONTACT]) {
      expect(by[id]!.whatsappTemplate.url).toBeNull();
      expect(by[id]!.whatsappTemplate.phoneE164).toBeNull();
    }
  });

  it("S7: if the no_contact read fails, nobody gets a link (fails closed)", async () => {
    dbState.noContactError = true;
    store.listMyPeople.mockResolvedValue(ok([person(ADULT)]));
    const body = (await (await myPeopleGET(get("/my-people"), params())).json()) as { people: P[] };
    expect(body.people[0]!.whatsappTemplate.url).toBeNull();
  });

  it("404 when the department cannot be opened", async () => {
    open.openDepartment.mockResolvedValue({ response: new Response("{}", { status: 404 }) });
    expect((await myPeopleGET(get("/my-people"), params())).status).toBe(404);
  });
});

describe("GET /inbox: Wave 4 fields", () => {
  const inboxPerson = (id: string, over: Record<string, unknown> = {}) => ({ ...person(id, over), owner_user_id: null });

  it("'inbox' access: RLS returns no contact rows, so phoneE164 and url are null but the message is present", async () => {
    dbState.phones = [];
    store.listInboxPeople.mockResolvedValue(ok([inboxPerson(ADULT)]));
    const res = await inboxGET(get("/inbox?campusId=" + CAMPUS), params());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { people: P[]; overdueAfterHours: number };
    expect(body.overdueAfterHours).toBe(48);
    expect(body.people[0]!.whatsappTemplate.phoneE164).toBeNull();
    expect(body.people[0]!.whatsappTemplate.url).toBeNull();
    expect(body.people[0]!.whatsappTemplate.message).toContain("Hi Lerato!");
    expect(body.people[0]!.whatsappTemplate.message).toContain("Wits");
  });

  it("full access sees the link; a minor never does", async () => {
    store.listInboxPeople.mockResolvedValue(ok([inboxPerson(ADULT), inboxPerson(MINOR)]));
    const body = (await (await inboxGET(get("/inbox?campusId=" + CAMPUS), params())).json()) as { people: P[] };
    const by = Object.fromEntries(body.people.map((p) => [p.id, p]));
    expect(by[ADULT]!.whatsappTemplate.phoneE164).toBe("+27821234567");
    expect(by[MINOR]!.whatsappTemplate.url).toBeNull();
  });
});
