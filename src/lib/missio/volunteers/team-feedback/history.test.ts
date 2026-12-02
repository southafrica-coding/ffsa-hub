import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { loadTeamFeedbackHistory } from "./history";

type Result = { data: unknown; error: unknown };
type Call = { table: string; select: string; filters: Array<[string, ...unknown[]]> };

/** Supabase-shaped read stub. `results` is consumed per table, in order. */
function dbStub(results: Record<string, Result[]>) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const call: Call = { table, select: "", filters: [] };
      calls.push(call);
      const builder = {
        select(columns: string) {
          call.select = columns;
          return builder;
        },
        eq: (...args: unknown[]) => (call.filters.push(["eq", ...args]), builder),
        lt: (...args: unknown[]) => (call.filters.push(["lt", ...args]), builder),
        in: (...args: unknown[]) => (call.filters.push(["in", ...args]), builder),
        order: () => builder,
        limit: () => builder,
        insert: () => {
          throw new Error("write attempted");
        },
        update: () => {
          throw new Error("write attempted");
        },
        then(resolve: (value: Result) => unknown) {
          const next = results[table]?.shift() ?? { data: [], error: null };
          return Promise.resolve(next).then(resolve);
        },
      };
      return builder;
    },
  };
  return { db, calls };
}

const base = {
  hub_team_id: null,
  position: "Lead",
  went_well: "Tight set.",
  improve: "Start on time.",
  issues: null,
  celebrate_followup: null,
  team_answers: { overall: 4 },
  submitted_at: "2026-11-23T08:00:00Z",
};

describe("loadTeamFeedbackHistory", () => {
  it("reads earlier Sundays only, groups by Sunday then team, newest first", async () => {
    const { db, calls } = dbStub({
      missio_sunday_feedback: [
        {
          data: [
            { ...base, id: "f1", invite_id: "i1", service_date: "2026-11-22", rating: 4 },
            { ...base, id: "f2", invite_id: null, service_date: "2026-11-22", rating: null, source: "open_link", team_kind: "worship", submitter_name: "Example Lead" },
            { ...base, id: "f3", invite_id: "i2", service_date: "2026-11-15", rating: 5 },
          ],
          error: null,
        },
      ],
      missio_sunday_feedback_invites: [
        {
          data: [
            { id: "i1", hub_team_id: null, team_name: "Worship Team", pco_team_id: "10" },
            { id: "i2", hub_team_id: "tech-team", team_name: "Audio/Visual", pco_team_id: "11" },
          ],
          error: null,
        },
      ],
    });
    const result = await loadTeamFeedbackHistory("org-1", { db, before: "2026-11-29" });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.sundays.map((sunday) => sunday.serviceDate)).toEqual(["2026-11-22", "2026-11-15"]);
    expect(result.sundays[0].serviceDateLabel).toBe("Sunday 22 November");
    // Invite row (Worship Team) and open-link row (team_kind worship) land on one team.
    expect(result.sundays[0].teams).toHaveLength(1);
    expect(result.sundays[0].teams[0]).toMatchObject({ teamKey: "worship", displayName: "Worship" });
    expect(result.sundays[0].teams[0].entries.map((entry) => entry.submitterName)).toEqual([null, "Example Lead"]);
    expect(result.sundays[1].teams[0].teamKey).toBe("tech-team");

    expect(calls[0].filters).toContainEqual(["eq", "org_id", "org-1"]);
    expect(calls[0].filters).toContainEqual(["lt", "service_date", "2026-11-29"]);
    expect(calls[1].filters).toContainEqual(["in", "id", ["i1", "i2"]]);
  });

  it("falls back to 472 columns when 475 isn't applied", async () => {
    const { db, calls } = dbStub({
      missio_sunday_feedback: [
        { data: null, error: { code: "42703" } },
        { data: [{ ...base, id: "f1", invite_id: "i1", service_date: "2026-11-22", rating: 3 }], error: null },
      ],
      missio_sunday_feedback_invites: [{ data: [{ id: "i1", hub_team_id: "welcoming", team_name: "Ushers", pco_team_id: "1" }], error: null }],
    });
    const result = await loadTeamFeedbackHistory("org-1", { db, before: "2026-11-29" });
    expect(result.status).toBe("ok");
    expect(calls[0].select).toContain("team_kind");
    expect(calls[1].select).not.toContain("team_kind");
  });

  it("keeps only the newest N Sundays", async () => {
    const rows = ["2026-11-22", "2026-11-15", "2026-11-08"].map((date, index) => ({
      ...base,
      id: `f${index}`,
      invite_id: null,
      service_date: date,
      rating: 4,
      team_kind: "host",
    }));
    const { db } = dbStub({ missio_sunday_feedback: [{ data: rows, error: null }] });
    const result = await loadTeamFeedbackHistory("org-1", { db, before: "2026-11-29", sundays: 2 });
    expect(result.status === "ok" && result.sundays.map((sunday) => sunday.serviceDate)).toEqual(["2026-11-22", "2026-11-15"]);
  });

  it("returns an error (no details) when a read fails, and refuses without a client", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = dbStub({ missio_sunday_feedback: [{ data: null, error: { code: "42501", message: "permission denied" } }] });
    expect(await loadTeamFeedbackHistory("org-1", { db, before: "2026-11-29" })).toEqual({ status: "error" });
    expect(await loadTeamFeedbackHistory("org-1", { db: null, before: "2026-11-29" })).toEqual({ status: "error" });
    quiet.mockRestore();
  });
});
