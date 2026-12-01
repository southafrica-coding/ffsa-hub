import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const admin = vi.hoisted(() => ({ createAdminClient: vi.fn(() => ({ from: () => { throw new Error("service-role client used"); } })) }));
vi.mock("@/lib/supabase/admin", () => admin);
import { hashSundayFeedbackToken } from "./hash";
import { inviteIsOpen, isInviteExpired, loadLastSundayDebrief, loadSundayFeedbackForm, lookupPcoTeamName } from "./load";
import type { MissioSundayFeedbackInviteRow } from "@/lib/missio/db-types";

const ON = { feedbackEnabled: true, pcoSundaysEnabled: true };
const TOKEN = "A".repeat(20) + "b".repeat(20) + "_-9"; // 43 chars, base64url
const HASH = hashSundayFeedbackToken(TOKEN);

const invite: MissioSundayFeedbackInviteRow = {
  id: "invite-1",
  org_id: "org-missio",
  service_date: "2026-11-29",
  pco_plan_id: "100",
  pco_team_id: "200",
  pco_person_id: "300",
  team_name: "Audio/Visual",
  hub_team_id: "tech-team",
  position: "Lead",
  channel: "whatsapp",
  status: "sent",
  token_hash: HASH,
  expires_at: "2026-12-05T21:59:59.000Z",
  sent_at: "2026-11-30T06:00:00.000Z",
  reminded_at: null,
  submitted_at: null,
  created_at: "2026-11-30T06:00:00.000Z",
  updated_at: "2026-11-30T06:00:00.000Z",
};

type Call = { table: string; filters: Array<[string, string, unknown]>; select: string | null };

/** A Supabase-shaped stub that records every table, filter and select. */
function dbStub(handlers: Record<string, { data: unknown; error: unknown }>) {
  const calls: Call[] = [];
  const db = {
    calls,
    from(table: string) {
      const call: Call = { table, filters: [], select: null };
      calls.push(call);
      const result = handlers[table] ?? { data: null, error: null };
      const api: Record<string, unknown> = {
        select: (cols: string) => ((call.select = cols), api),
        eq: (col: string, value: unknown) => (call.filters.push(["eq", col, value]), api),
        order: () => api,
        limit: () => api,
        maybeSingle: async () => result,
        then: (resolve: (value: unknown) => void) => resolve(result),
      };
      return api;
    },
  };
  return db;
}

const now = new Date("2026-12-01T13:00:00.000Z");

describe("isInviteExpired / inviteIsOpen", () => {
  it("uses status and expires_at", () => {
    expect(isInviteExpired({ status: "expired", expires_at: "2026-12-10T00:00:00.000Z" }, now)).toBe(true);
    expect(isInviteExpired({ status: "sent", expires_at: "2026-11-30T00:00:00.000Z" }, now)).toBe(true);
    expect(isInviteExpired({ status: "sent", expires_at: "2026-12-06T22:00:00.000Z" }, now)).toBe(false);
  });

  it("opens only sent or reminded, unexpired invites with the same hash", () => {
    expect(inviteIsOpen(invite, HASH, now)).toBe(true);
    expect(inviteIsOpen({ ...invite, status: "reminded" }, HASH, now)).toBe(true);
    for (const status of ["pending", "submitted", "expired", "cancelled"]) {
      expect(inviteIsOpen({ ...invite, status: status as never }, HASH, now)).toBe(false);
    }
    expect(inviteIsOpen({ ...invite, expires_at: "2026-12-01T13:00:00.000Z" }, HASH, now)).toBe(false);
    expect(inviteIsOpen({ ...invite, expires_at: null }, HASH, now)).toBe(false);
    expect(inviteIsOpen(invite, hashSundayFeedbackToken("other"), now)).toBe(false);
    expect(inviteIsOpen({ ...invite, token_hash: null }, HASH, now)).toBe(false);
  });
});

describe("loadSundayFeedbackForm", () => {
  const db = (inviteRow: unknown) =>
    dbStub({
      missio_sunday_feedback_invites: { data: inviteRow, error: null },
      missio_pco_team_map: { data: { pco_team_name: "Audio/Visual" }, error: null },
    });

  it("is invalid with the flag off, before any read", async () => {
    const stub = db(invite);
    expect(await loadSundayFeedbackForm(TOKEN, { db: stub, now })).toEqual({ status: "invalid" });
    expect(await loadSundayFeedbackForm(TOKEN, { db: stub, now, flags: { feedbackEnabled: true, pcoSundaysEnabled: false } })).toEqual({
      status: "invalid",
    });
    expect(stub.calls).toHaveLength(0);
  });

  it("refuses malformed tokens without a read", async () => {
    const stub = db(invite);
    for (const bad of ["", "short", "x".repeat(44), "A".repeat(42) + "=", `${"A".repeat(42)}/`]) {
      expect(await loadSundayFeedbackForm(bad, { db: stub, now, flags: ON })).toEqual({ status: "invalid" });
    }
    expect(stub.calls).toHaveLength(0);
  });

  it("looks the invite up by SHA-256 hash only, never the raw token", async () => {
    const stub = db(invite);
    await loadSundayFeedbackForm(TOKEN, { db: stub, now, flags: ON });
    const lookup = stub.calls.find((c) => c.table === "missio_sunday_feedback_invites")!;
    expect(lookup.filters).toEqual([["eq", "token_hash", HASH]]);
    expect(JSON.stringify(stub.calls)).not.toContain(TOKEN);
  });

  it("gives the same invalid answer for unknown, pending, used, expired and cancelled links", async () => {
    const cases = [
      null,
      { ...invite, status: "pending", token_hash: HASH },
      { ...invite, status: "submitted", submitted_at: "2026-11-30T10:00:00.000Z" },
      { ...invite, status: "expired" },
      { ...invite, expires_at: "2026-12-01T12:59:59.000Z" },
      { ...invite, status: "cancelled" },
    ];
    for (const row of cases) {
      expect(await loadSundayFeedbackForm(TOKEN, { db: db(row), now, flags: ON })).toEqual({ status: "invalid" });
    }
    const failing = dbStub({ missio_sunday_feedback_invites: { data: null, error: { code: "XX000" } } });
    expect(await loadSundayFeedbackForm(TOKEN, { db: failing, now, flags: ON })).toEqual({ status: "invalid" });
  });

  it("returns the form for a sent or reminded link", async () => {
    for (const row of [invite, { ...invite, status: "reminded", reminded_at: "2026-12-01T16:00:00.000Z" }]) {
      const view = await loadSundayFeedbackForm(TOKEN, { db: db(row), now, flags: ON });
      expect(view.status).toBe("ok");
      if (view.status === "ok") {
        expect(view.invite.chip).toBe("Audio/Visual · Lead");
        expect(view.invite.teamKind).toBe("tech-team");
        expect(view.existing).toBeNull();
        expect(JSON.stringify(view)).not.toContain(HASH);
      }
    }
  });
});

describe("lookupPcoTeamName", () => {
  it("filters the team map by pco_team_id only (460 has no org_id column)", async () => {
    const stub = dbStub({ missio_pco_team_map: { data: { pco_team_name: " Audio/Visual " }, error: null } });
    expect(await lookupPcoTeamName(stub, "org-missio", "200")).toBe("Audio/Visual");
    expect(stub.calls[0].filters).toEqual([["eq", "pco_team_id", "200"]]);
    expect(stub.calls[0].select).toBe("pco_team_name");
  });

  it("only uses columns that migration 460 actually creates", () => {
    const sql = readFileSync(path.resolve(__dirname, "../../../../supabase/migrations/460_missio_pco_team_map.sql"), "utf8");
    const table = sql.slice(sql.indexOf("CREATE TABLE IF NOT EXISTS public.missio_pco_team_map"));
    const body = table.slice(0, table.indexOf(");"));
    for (const column of ["pco_team_name", "pco_team_id", "sort"]) expect(body).toMatch(new RegExp(`\\n\\s*${column}\\s`));
    expect(body).not.toMatch(/\n\s*org_id\s/);
  });

  it("returns null (quietly while 460 is unapplied) on a read error or a bad id", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await lookupPcoTeamName(dbStub({ missio_pco_team_map: { data: null, error: { code: "42P01" } } }), "o", "200")).toBeNull();
    expect(errors).not.toHaveBeenCalled();
    expect(await lookupPcoTeamName(dbStub({ missio_pco_team_map: { data: null, error: { code: "42703" } } }), "o", "200")).toBeNull();
    expect(errors).toHaveBeenCalledWith("[missio-sunday-feedback] team map lookup failed", "42703");
    const stub = dbStub({});
    expect(await lookupPcoTeamName(stub, "o", "not-digits")).toBeNull();
    expect(stub.calls).toHaveLength(0);
    errors.mockRestore();
  });
});

describe("loadLastSundayDebrief", () => {
  it("groups invites into submitted, sent, and missing, and hides empty weeks", async () => {
    const empty = await loadLastSundayDebrief("org-missio", {
      serviceDate: "2026-11-29",
      db: dbStub({ missio_sunday_feedback_invites: { data: [], error: null } }),
    });
    expect(empty.teams).toEqual([]);
    expect(empty.serviceDateLabel).toBe("Sunday 29 November");

    const sent = { ...invite, id: "i-sent", status: "sent" };
    const missing = { ...invite, id: "i-missing", status: "pending", pco_team_id: "201", hub_team_id: "hospitality" };
    const submitted = { ...invite, id: "i-sub", status: "submitted", pco_team_id: "202", hub_team_id: "welcoming" };
    const db = dbStub({
      missio_sunday_feedback_invites: { data: [sent, missing, submitted], error: null },
      missio_sunday_feedback: {
        data: [
          {
            id: "fb",
            invite_id: "i-sub",
            rating: 5,
            went_well: "Warm welcome.",
            improve: "More signs.",
            issues: null,
            celebrate_followup: null,
            team_answers: {},
            submitted_at: "2026-11-30T16:00:00.000Z",
          },
        ],
        error: null,
      },
      missio_pco_team_map: { data: { pco_team_name: "Audio/Visual" }, error: null },
    });
    const view = await loadLastSundayDebrief("org-missio", { serviceDate: "2026-11-29", db });
    const states = view.teams.flatMap((team) => team.notes.map((note) => note.state)).sort();
    expect(states).toEqual(["missing", "sent", "submitted"]);
    for (const call of db.calls.filter((c) => c.table === "missio_pco_team_map")) {
      expect(call.filters.map(([, col]) => col)).toEqual(["pco_team_id"]);
    }
  });

  it("reads only through the signed-in user's client it is given (RLS applies); never the service role", async () => {
    admin.createAdminClient.mockClear();
    const userClient = dbStub({ missio_sunday_feedback_invites: { data: [{ ...invite, status: "sent" }], error: null }, missio_sunday_feedback: { data: [], error: null } });
    const view = await loadLastSundayDebrief("org-missio", { serviceDate: "2026-11-29", db: userClient as never });
    expect(view.teams).toHaveLength(1);
    expect(userClient.calls.map((c) => c.table)).toContain("missio_sunday_feedback_invites");
    expect(admin.createAdminClient).not.toHaveBeenCalled();
  });

  it("what RLS hides stays hidden: an empty user-client read is an empty debrief", async () => {
    // A team leader's client: 472 RLS returns no rows.
    const leaderClient = dbStub({ missio_sunday_feedback_invites: { data: [], error: null } });
    const view = await loadLastSundayDebrief("org-missio", { serviceDate: "2026-11-29", db: leaderClient as never });
    expect(view.teams).toEqual([]);
    expect(admin.createAdminClient).not.toHaveBeenCalled();
  });

  it("no client → empty view, with no service-role fallback", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    admin.createAdminClient.mockClear();
    const view = await loadLastSundayDebrief("org-missio", { serviceDate: "2026-11-29" } as never);
    expect(view).toEqual({ serviceDate: "2026-11-29", serviceDateLabel: "Sunday 29 November", teams: [] });
    expect(admin.createAdminClient).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("labels teams from invites.team_name (no 460 team-map read): PCO-only teams show their real names", async () => {
    const pcoOnly = (id: string, team: string, name: string) => ({ ...invite, id, status: "sent" as const, pco_team_id: team, hub_team_id: null, team_name: name });
    const userClient = dbStub({
      missio_sunday_feedback_invites: {
        data: [
          { ...invite, id: "i-av", status: "sent" },
          pcoOnly("i-sl", "208", "Service Leaders"),
          pcoOnly("i-host", "209", "Host"),
          pcoOnly("i-wt", "207", "Worship Team"),
          pcoOnly("i-new", "210", "Prayer Walkers"),
          pcoOnly("i-blank", "211", "PCO team 211"),
        ],
        error: null,
      },
      missio_sunday_feedback: { data: [], error: null },
    });
    const view = await loadLastSundayDebrief("org-missio", { serviceDate: "2026-11-29", db: userClient as never });
    expect(view.teams.map((t) => t.label)).toEqual(["Audio/Visual", "Service Leaders", "Host", "Worship Team", "Prayer Walkers", "team"]);
    expect(view.teams.find((t) => t.label === "Service Leaders")!.kind).toBe("service-leaders");
    expect(view.teams.find((t) => t.label === "Host")!.kind).toBe("host");
    expect(userClient.calls.some((c) => c.table === "missio_pco_team_map")).toBe(false);
    expect(userClient.calls.find((c) => c.table === "missio_sunday_feedback_invites")!.select).toContain("team_name");
  });

  it("the form resolves the team from invites.team_name too (no team-map read)", async () => {
    const db = dbStub({ missio_sunday_feedback_invites: { data: { ...invite, hub_team_id: null, team_name: " Host " }, error: null } });
    const form = await loadSundayFeedbackForm(TOKEN, { db: db as never, now, flags: ON });
    expect(form.status).toBe("ok");
    if (form.status === "ok") expect(form.invite).toMatchObject({ pcoTeamName: "Host", teamKind: "host" });
    expect(db.calls.some((c) => c.table === "missio_pco_team_map")).toBe(false);
  });
});
