import { describe, expect, it, vi } from "vitest";
import {
  FEEDBACK_ENTRIES_PATH,
  answeredOnly,
  entriesUrl,
  fetchEntries,
  historyWindow,
  parseEntries,
} from "./entries-client";

function reply(status: number, body: unknown) {
  return vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status }));
}

const body = {
  range: { from: "2026-11-29", to: "2026-11-29" },
  namesPartial: false,
  sundays: [
    {
      serviceDate: "2026-11-29",
      serviceDateLabel: "Sunday 29 November",
      counts: { entries: 2 },
      teams: [
        {
          key: "welcoming",
          teamKey: "welcoming",
          displayName: "Ushers",
          answered: true,
          lastRemindedAt: null,
          nextAllowedAt: null,
          entries: [
            { id: "e2", source: "open_link", submitterName: "Example Lead", position: null, overall: 5, details: "A lovely morning", submittedAt: "2026-11-30T10:00:00.000Z" },
            { id: "e1", source: "invite", submitterName: null, position: "Lead", overall: 9, wentWell: "Tight.", submittedAt: "2026-11-29T10:00:00.000Z" },
          ],
          pending: [],
        },
        {
          key: "host",
          teamKey: "host",
          displayName: "Host",
          answered: false,
          lastRemindedAt: "2026-12-02T08:00:00.000Z",
          nextAllowedAt: "2026-12-02T14:00:00.000Z",
          entries: [],
          pending: [{ inviteId: "i1", status: "reminded", position: "Lead", name: "Example Person" }, { status: "expired" }],
        },
        { key: "pco:77", teamKey: null, displayName: "Car Park", answered: false, entries: [], pending: [] },
      ],
    },
  ],
};

describe("entries client", () => {
  it("builds the three query shapes on the single path constant", () => {
    expect(FEEDBACK_ENTRIES_PATH).toBe("/api/missio/sundays/feedback-entries");
    expect(entriesUrl()).toBe("/api/missio/sundays/feedback-entries");
    expect(entriesUrl({ sunday: "2026-11-29" })).toBe("/api/missio/sundays/feedback-entries?sunday=2026-11-29");
    expect(entriesUrl({ from: "2026-08-30", to: "2026-11-22" })).toBe("/api/missio/sundays/feedback-entries?from=2026-08-30&to=2026-11-22");
  });

  it("parses Sundays, teams, entries (newest first as sent) and pending invites", () => {
    const result = parseEntries(body)!;
    expect(result.ok && result.range).toEqual({ from: "2026-11-29", to: "2026-11-29" });
    const [sunday] = result.ok ? result.sundays : [];
    expect(sunday.teams.map((team) => team.key)).toEqual(["welcoming", "host", "pco:77"]);
    const ushers = sunday.teams[0];
    expect(ushers.entries.map((entry) => entry.id)).toEqual(["e2", "e1"]);
    expect(ushers.entries[0]).toMatchObject({ source: "open_link", submitterName: "Example Lead", rating: 5, details: "A lovely morning" });
    expect(ushers.entries[1].rating).toBeNull();
    const host = sunday.teams[1];
    expect(host.pending).toEqual([{ status: "reminded", position: "Lead", name: "Example Person" }]);
    expect(host.nextAllowedAt).toBe("2026-12-02T14:00:00.000Z");
    expect(sunday.teams[2].teamKey).toBeNull();
  });

  it("derives a missing teamKey with teamKeyForFeedback", () => {
    const result = parseEntries({ sundays: [{ serviceDate: "2026-11-29", teams: [{ displayName: "Worship Team", entries: [] }] }] })!;
    expect(result.ok && result.sundays[0].teams[0]).toMatchObject({ key: "worship", teamKey: "worship" });
  });

  it("treats a plain 404 as not available yet, and never passes server text", async () => {
    expect(await fetchEntries({}, reply(404, undefined))).toEqual({ ok: false, code: "not_deployed" });
    expect(await fetchEntries({}, reply(404, { code: "no_org", error: "Not found" }))).toEqual({ ok: false, code: "forbidden" });
    expect(await fetchEntries({}, reply(401, { error: "x" }))).toEqual({ ok: false, code: "unauthenticated" });
    expect(await fetchEntries({}, reply(403, { code: "forbidden" }))).toEqual({ ok: false, code: "forbidden" });
    expect(await fetchEntries({}, reply(400, { code: "invalid_input", error: "Pick a Sunday" }))).toEqual({ ok: false, code: "server_error" });
    expect(await fetchEntries({}, reply(500, { code: "server_error" }))).toEqual({ ok: false, code: "server_error" });
    expect(await fetchEntries({}, reply(200, { nope: true }))).toEqual({ ok: false, code: "server_error" });
    const throws = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(await fetchEntries({}, throws)).toEqual({ ok: false, code: "network" });
  });

  it("pages history in 91-day inclusive windows, each ending the day before the last one began", () => {
    expect(historyWindow("2026-11-29")).toEqual({ from: "2026-08-30", to: "2026-11-28" });
    const days = (Date.parse("2026-11-28") - Date.parse("2026-08-30")) / 86_400_000 + 1;
    expect(days).toBe(91);
    expect(historyWindow("2026-08-30")).toEqual({ from: "2026-05-31", to: "2026-08-29" });
  });

  it("keeps only Sundays and teams with notes for history", () => {
    const result = parseEntries(body)!;
    const kept = answeredOnly(result.ok ? result.sundays : []);
    expect(kept[0].teams.map((team) => team.key)).toEqual(["welcoming"]);
    expect(answeredOnly([{ serviceDate: "2026-11-22", serviceDateLabel: "x", teams: [] }])).toEqual([]);
  });
});
