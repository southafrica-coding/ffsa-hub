import { beforeEach, describe, expect, it, vi } from "vitest";

// Route-level tests: auth / permission gates, member-safe responses, the
// fail-open gate, export-only-when-final and the cron gate. Supabase is an
// in-memory fake; Slack and Resend are mocks that must never be reached
// unless a test says so.
const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  manager: false,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: null as any,
  openConversation: vi.fn(async (id: string) => ({ ok: true, channel: { id: `D-${id}` } })),
  postMessage: vi.fn(async () => ({ ok: true, ts: "1" })),
  sendTransactional: vi.fn(async () => ({ ok: true as const, id: "e" })),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    ...h.db,
    from: h.db.from,
    auth: { getUser: async () => ({ data: { user: h.user } }) },
    rpc: async (fn: string, args?: unknown) =>
      fn === "can_manage_prayer_sets" ? { data: !!h.user && h.manager, error: null } : h.db.rpc(fn, args),
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.db }));
vi.mock("@/lib/slack/client", () => ({
  openConversation: h.openConversation,
  postMessage: h.postMessage,
  lookupUserByEmail: vi.fn(async () => ({ ok: false })),
}));
vi.mock("@/lib/email/send-transactional", () => ({ sendTransactional: h.sendTransactional }));

import { schemaDb } from "@/lib/prayer-sets/__tests__/fake-db";
import { GET as peopleGET, POST as peoplePOST } from "./people/route";
import { PATCH as personPATCH } from "./people/[id]/route";
import { GET as rotationsGET, POST as rotationsPOST } from "./rotations/route";
import { PATCH as rotationPATCH } from "./rotations/[id]/route";
import { GET as pendingGET } from "./availability/pending/route";
import { GET as meGET, PUT as mePUT } from "./rotations/[id]/availability/me/route";
import { GET as availGET } from "./rotations/[id]/availability/route";
import { PUT as availPersonPUT } from "./rotations/[id]/availability/[personId]/route";
import { GET as gridGET } from "./rotations/[id]/grid/route";
import { PATCH as slotPATCH } from "./rotations/[id]/slots/[slotId]/route";
import { GET as exportGET } from "./rotations/[id]/export/route";
import { GET as subsGET } from "./rotations/[id]/subs/route";
import { POST as remindPOST } from "./rotations/[id]/remind/route";
import { GET as subReqGET, POST as subReqPOST } from "./sub-requests/route";
import { POST as claimPOST } from "./sub-requests/[id]/claim/route";
import { POST as resolvePOST } from "./sub-requests/[id]/resolve/route";
import { GET as cronGET } from "../cron/prayer-set-form-reminders/route";

const MANAGER = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const P_MEMBER = "aaaaaaaa-0000-4000-8000-000000000001";
const P_OTHER = "aaaaaaaa-0000-4000-8000-000000000002";
const R = "bbbbbbbb-0000-4000-8000-000000000001";
const ZERO = "00000000-0000-4000-8000-000000000000";

const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) as never });
const req = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init);
const json = (path: string, method: string, body: unknown) =>
  req(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function seed() {
  h.db = schemaDb({
    tables: {
      prayer_set_people: [
        { id: P_MEMBER, user_id: MEMBER, display_name: "Mia Member", eligible: true, cleared_positions: ["keys"], carry_over_notes: "SECRET NOTE", evaluation_level: "prayer_set", current_team: "Blue Tue", email: "mia@example.com", in_pco: true, pco_person_id: null, added_by: null },
        { id: P_OTHER, user_id: OTHER, display_name: "Oli Other", eligible: true, cleared_positions: ["keys"], carry_over_notes: "OTHER NOTE", evaluation_level: "event", current_team: null, email: null, in_pco: true, pco_person_id: null, added_by: null },
      ],
      prayer_set_rotations: [
        { id: R, name: "Q1 2027", start_date: "2027-01-12", end_date: "2027-01-15", week1_colour: "blue", status: "availability_open", gate_enabled: true, form_opens_at: null, form_closes_at: null, reminder_days_before: [3, 1], finalized_at: null, finalized_by: null },
      ],
      prayer_set_rotation_dates: [{ id: "d1", rotation_id: R, set_date: "2027-01-12", weekday: "tue", colour: "blue" }],
      prayer_set_slots: [
        { id: "cccccccc-0000-4000-8000-000000000001", rotation_id: R, date_id: "d1", section: "band", position_id: "keys", slot_index: 1, person_id: P_MEMBER, is_open: false },
      ],
      prayer_set_availability: [
        { id: "a1", rotation_id: R, person_id: P_OTHER, can_serve: true, available_days: ["tue"], positions: ["keys"], away_ranges: [], submitted_at: "2027-01-02T00:00:00Z", source: "hub", reminder_sent_at: {} },
      ],
      users: [
        { id: "3faec837-0db3-4809-9872-b865195ae24e", email: "jaden@example.com", slack_user_id: "UJADEN" },
        { id: MEMBER, email: "mia@example.com", slack_user_id: null },
        { id: OTHER, email: "oli@example.com", slack_user_id: null },
      ],
    },
  });
}

beforeEach(() => {
  seed();
  h.user = null;
  h.manager = false;
  h.openConversation.mockClear();
  h.postMessage.mockClear();
  h.sendTransactional.mockClear();
  vi.unstubAllEnvs();
  vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-test");
});

const asManager = () => {
  h.user = { id: MANAGER };
  h.manager = true;
};
const asMember = (id = MEMBER) => {
  h.user = { id };
  h.manager = false;
};

describe("auth and permissions", () => {
  const managerOnly: [string, () => Promise<Response>][] = [
    ["GET people", () => peopleGET()],
    ["POST people", () => peoplePOST(json("/api/prayer-sets/people", "POST", { display_name: "X" }))],
    ["PATCH person", () => personPATCH(json("/x", "PATCH", { eligible: false }), ctx({ id: P_OTHER }))],
    ["GET rotations", () => rotationsGET()],
    ["POST rotations", () => rotationsPOST(json("/x", "POST", { name: "Q", start_date: "2027-01-12", end_date: "2027-01-15" }))],
    ["PATCH rotation", () => rotationPATCH(json("/x", "PATCH", { status: "final" }), ctx({ id: R }))],
    ["GET availability", () => availGET(req("/x"), ctx({ id: R }))],
    ["PUT availability/[personId]", () => availPersonPUT(json("/x", "PUT", { source: "slack", can_serve: true }), ctx({ id: R, personId: P_OTHER }))],
    ["GET grid", () => gridGET(req("/x"), ctx({ id: R }))],
    ["PATCH slot", () => slotPATCH(json("/x", "PATCH", { is_open: true }), ctx({ id: R, slotId: "cccccccc-0000-4000-8000-000000000001" }))],
    ["GET export", () => exportGET(req("/x?format=md"), ctx({ id: R }))],
    ["POST remind", () => remindPOST(req("/x", { method: "POST" }), ctx({ id: R }))],
  ];

  it.each(managerOnly)("%s → 401 signed out, 403 for a plain member", async (_name, call) => {
    expect((await call()).status).toBe(401);
    asMember();
    expect((await call()).status).toBe(403);
  });

  it("member routes need a signed-in user", async () => {
    expect((await meGET(req("/x"), ctx({ id: R }))).status).toBe(401);
    expect((await subReqGET(req("/api/prayer-sets/sub-requests"))).status).toBe(401);
    expect((await subsGET(req("/x?date=2027-01-12&position=keys"), ctx({ id: R }))).status).toBe(401);
  });
});

describe("eligible list", () => {
  it("managers see carry_over_notes; members never do on their own form", async () => {
    asManager();
    const list = await (await peopleGET()).json();
    expect(list.people.find((p: { id: string }) => p.id === P_MEMBER).carry_over_notes).toBe("SECRET NOTE");
    expect(list.positions).toHaveLength(8);

    asMember();
    const res = await meGET(req("/x"), ctx({ id: R }));
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain("carry_over_notes");
    expect(body).not.toContain("SECRET NOTE");
    expect(body).not.toContain("OTHER NOTE");
  });

  it("POST: single person (no Hub account) and CSV import", async () => {
    asManager();
    const one = await peoplePOST(json("/x", "POST", { display_name: "No Account", evaluation_level: "devo" }));
    expect(one.status).toBe(201);
    expect((await one.json()).person).toMatchObject({ user_id: null, evaluation_level: "devo", added_by: MANAGER });

    const csv = await peoplePOST(
      req("/x", { method: "POST", headers: { "content-type": "text/csv" }, body: "Name,Level,Roles\nOli Other,Ministry Nights,Keys;MD\nNew One,Prayer sets,Vocals\n" })
    );
    const out = await csv.json();
    expect(out).toMatchObject({ created: 1, updated: 1 });
    expect(h.db.tables.prayer_set_people.find((p: { id: string }) => p.id === P_OTHER)).toMatchObject({
      evaluation_level: "ministry_night",
      cleared_positions: ["keys", "md"],
    });
    expect((await peoplePOST(json("/x", "POST", { display_name: "Bad", evaluation_level: "nope" }))).status).toBe(400);
  });

  it("PATCH updates only what it names", async () => {
    asManager();
    const res = await personPATCH(json("/x", "PATCH", { carry_over_notes: "steps back after week 4", in_pco: false }), ctx({ id: P_OTHER }));
    expect(res.status).toBe(200);
    expect((await res.json()).person).toMatchObject({ carry_over_notes: "steps back after week 4", in_pco: false, evaluation_level: "event" });
    expect((await personPATCH(json("/x", "PATCH", { eligible: true }), ctx({ id: ZERO }))).status).toBe(404);
  });
});

describe("rotations", () => {
  it("POST creates with gate off and Thursday cells restricted", async () => {
    asManager();
    const res = await rotationsPOST(json("/x", "POST", { name: "Q1 2027", start_date: "2027-01-12", end_date: "2027-01-15", week1_colour: "red" }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.rotation).toMatchObject({ gate_enabled: false, status: "draft", week1_colour: "red" });
    expect(body.slot_count).toBe(3 * 9 + 4);
  });

  it("PATCH to availability_open seeds pending rows", async () => {
    asManager();
    const created = await (await rotationsPOST(json("/x", "POST", { name: "Q2", start_date: "2027-04-06", end_date: "2027-04-09" }))).json();
    const res = await rotationPATCH(json("/x", "PATCH", { status: "availability_open" }), ctx({ id: created.rotation.id }));
    expect((await res.json()).seeded).toBe(2);
  });
});

describe("availability", () => {
  it("pending gate fails open when the function isn't there", async () => {
    asMember();
    expect(await (await pendingGET()).json()).toEqual({ pending: [] });
    h.db = schemaDb({ rpc: { prayer_set_pending_availability: () => [{ rotation_id: R, rotation_name: "Q1 2027" }] } });
    expect(await (await pendingGET()).json()).toEqual({ pending: [{ rotation_id: R, rotation_name: "Q1 2027" }] });
  });

  it("member PUT saves their own answer as source hub", async () => {
    asMember();
    const res = await mePUT(
      json("/x", "PUT", { can_serve: true, available_days: ["tue"], positions: ["keys"], commitment_accepted: true, away_ranges: [{ from: "2027-01-26", to: "2027-01-29" }] }),
      ctx({ id: R })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.availability).toMatchObject({ source: "hub", available_days: ["tue"], away_ranges: [{ from: "2027-01-26", to: "2027-01-29" }] });
    expect((await mePUT(json("/x", "PUT", { available_days: ["mon"] }), ctx({ id: R }))).status).toBe(400);
  });

  it("manager CSV download and Slack entry", async () => {
    asManager();
    const put = await availPersonPUT(json("/x", "PUT", { source: "slack", can_serve: true, available_days: ["fri"] }), ctx({ id: R, personId: P_MEMBER }));
    expect(put.status).toBe(200);
    expect((await availPersonPUT(json("/x", "PUT", { source: "hub" }), ctx({ id: R, personId: P_MEMBER }))).status).toBe(400);
    const csv = await availGET(req("/x?format=csv"), ctx({ id: R }));
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain("availability.csv");
    const text = await csv.text();
    expect(text.split("\r\n")[0]).toContain("name,email,evaluation_level,state,can_serve");
    expect(text).toContain("Mia Member");
    expect(text).not.toContain("SECRET NOTE");
  });
});

describe("grid, export, subs", () => {
  it("grid returns options per slot", async () => {
    asManager();
    const body = await (await gridGET(req("/x"), ctx({ id: R }))).json();
    expect(Object.keys(body)).toEqual(["rotation", "dates", "positions", "slots", "optionsBySlotId"]);
    expect(body.optionsBySlotId["cccccccc-0000-4000-8000-000000000001"].map((o: { person_id: string }) => o.person_id)).toEqual([P_OTHER]);
  });

  it("export: 409 until final, then md / csv / json", async () => {
    asManager();
    expect((await exportGET(req("/x?format=md"), ctx({ id: R }))).status).toBe(409);
    expect((await exportGET(req("/x?format=pdf"), ctx({ id: R }))).status).toBe(400);
    h.db.tables.prayer_set_rotations[0].status = "final";
    const md = await exportGET(req("/x?format=md"), ctx({ id: R }));
    expect(md.status).toBe(200);
    expect(md.headers.get("content-type")).toContain("text/markdown");
    expect(await md.text()).toContain("## By Date");
    const csv = await exportGET(req("/x?format=csv"), ctx({ id: R }));
    expect((await csv.text()).split("\r\n")[1]).toBe("2027-01-12,blue,Tuesday,Band,Keys,Mia Member");
    const js = await (await exportGET(req("/x?format=json"), ctx({ id: R }))).json();
    expect(js.format).toBe("ffsa-prayer-set-rotation/v1");
  });

  it("sub finder: managers get detail, members only names and only on final rotations", async () => {
    asManager();
    const m = await (await subsGET(req("/x?date=2027-01-12&position=keys"), ctx({ id: R }))).json();
    expect(m.candidates[0]).toMatchObject({ person_id: P_OTHER, evaluation_level: "event" });
    asMember();
    expect((await subsGET(req("/x?date=2027-01-12&position=keys"), ctx({ id: R }))).status).toBe(404);
    h.db.tables.prayer_set_rotations[0].status = "final";
    const mem = await (await subsGET(req("/x?date=2027-01-12&position=keys"), ctx({ id: R }))).json();
    expect(mem.candidates).toEqual([{ person_id: P_OTHER, display_name: "Oli Other" }]);
    expect((await subsGET(req("/x?date=12-01-2027&position=keys"), ctx({ id: R }))).status).toBe(400);
  });

  it("sub request lifecycle over HTTP; Jaden DM'd on post and claim", async () => {
    h.db.tables.prayer_set_rotations[0].status = "final";
    asMember();
    const posted = await subReqPOST(json("/x", "POST", { slot_id: "cccccccc-0000-4000-8000-000000000001", reason: "Away" }));
    expect(posted.status).toBe(201);
    const { request } = await posted.json();
    expect(h.openConversation).toHaveBeenLastCalledWith("UJADEN");

    asMember(OTHER);
    const list = await (await subReqGET(req("/api/prayer-sets/sub-requests?status=open"))).json();
    expect(list.requests[0]).toMatchObject({ id: request.id, can_claim: true });
    const claimed = await claimPOST(req("/x", { method: "POST" }), ctx({ id: request.id }));
    expect(claimed.status).toBe(200);
    expect(h.openConversation).toHaveBeenCalledTimes(2);

    expect((await resolvePOST(json("/x", "POST", { action: "fill" }), ctx({ id: request.id }))).status).toBe(403);
    asManager();
    const filled = await resolvePOST(json("/x", "POST", { action: "fill" }), ctx({ id: request.id }));
    expect((await filled.json()).request.status).toBe("filled");
    expect(h.db.tables.prayer_set_slots[0].person_id).toBe(P_OTHER);
    expect((await resolvePOST(json("/x", "POST", { action: "nope" }), ctx({ id: request.id }))).status).toBe(400);
  });
});

describe("reminders", () => {
  it("cron: 401 without the secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await cronGET(req("/api/cron/prayer-set-form-reminders"))).status).toBe(401);
    expect((await cronGET(req("/x", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
  });

  it("cron and manual trigger send nothing unless PRAYER_SET_REMINDERS_ENABLED=1", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    const res = await cronGET(req("/x", { headers: { authorization: "Bearer s3cret" } }));
    expect(await res.json()).toMatchObject({ ok: true, enabled: false, sent: 0 });
    asManager();
    expect(await (await remindPOST(req("/x", { method: "POST" }), ctx({ id: R }))).json()).toMatchObject({ enabled: false, sent: 0 });
    expect(h.sendTransactional).not.toHaveBeenCalled();
    expect(h.postMessage).not.toHaveBeenCalled();
  });

  it("manual trigger with reminders on reminds pending linked people only", async () => {
    vi.stubEnv("PRAYER_SET_REMINDERS_ENABLED", "1");
    asManager();
    const out = await (await remindPOST(req("/x", { method: "POST" }), ctx({ id: R }))).json();
    expect(out.sent).toBe(1); // Mia (pending); Oli already answered
    expect(h.sendTransactional).toHaveBeenCalledTimes(1);
    expect((h.sendTransactional.mock.calls[0] as unknown as [{ to: string }])[0].to).toBe("mia@example.com");
    expect((await remindPOST(req("/x", { method: "POST" }), ctx({ id: ZERO }))).status).toBe(404);
  });
});
