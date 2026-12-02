import { describe, expect, it, vi } from "vitest";
import { TEAM_FEEDBACK_WEEK_PATH, fetchWeek, parseWeek } from "./week-client";

function reply(status: number, body: unknown) {
  return vi.fn(async () => new Response(body === undefined ? "<html>" : JSON.stringify(body), { status }));
}

const team = {
  teamKey: "worship",
  displayName: "Worship",
  answered: true,
  entries: [{ rating: 4, wentWell: "Tight set.", improve: "Start on time.", teamAnswers: { overall: 4 }, position: "Lead" }],
  lastRemindedAt: null,
  nextAllowedAt: null,
};

describe("fetchWeek", () => {
  it("GETs the single path constant with the serviceDate", async () => {
    const fetchImpl = reply(200, { teams: [team] });
    const result = await fetchWeek("2026-11-29", fetchImpl);
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toBe(`${TEAM_FEEDBACK_WEEK_PATH}?serviceDate=2026-11-29`);
    expect(result.ok && result.teams[0]).toMatchObject({
      teamKey: "worship",
      displayName: "Worship",
      answered: true,
      entries: [{ rating: 4, wentWell: "Tight set.", improve: "Start on time.", position: "Lead", issues: null }],
    });
  });

  it("accepts a bare array, drops teams without a key, and keeps bad timestamps out", () => {
    const teams = parseWeek([
      { teamKey: "host", displayName: "Host", answered: false, entries: [], lastRemindedAt: "nope", nextAllowedAt: "2026-11-30T18:00:00Z" },
      { displayName: "No key" },
    ]);
    expect(teams).toEqual([
      { teamKey: "host", displayName: "Host", answered: false, entries: [], lastRemindedAt: null, nextAllowedAt: "2026-11-30T18:00:00Z" },
    ]);
    expect(parseWeek({ nope: true })).toBeNull();
  });

  it("drops out-of-range ratings", () => {
    const [parsed] = parseWeek([{ ...team, entries: [{ rating: 9 }] }])!;
    expect(parsed.entries[0].rating).toBeNull();
  });

  it.each([
    [401, { error: "unauthenticated" }, "unauthenticated"],
    [403, { error: "forbidden" }, "forbidden"],
    [404, { error: "not_enabled" }, "not_enabled"],
    [404, undefined, "not_deployed"],
    [405, undefined, "not_deployed"],
    [500, { error: "connection refused at 10.0.0.1" }, "server_error"],
  ])("maps %i to %s", async (status, body, code) => {
    expect(await fetchWeek("2026-11-29", reply(status, body))).toEqual({ ok: false, code });
  });

  it("returns network when fetch throws", async () => {
    expect(
      await fetchWeek("2026-11-29", vi.fn(async () => {
        throw new Error("offline");
      })),
    ).toEqual({ ok: false, code: "network" });
  });
});
