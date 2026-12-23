import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPcoBasicAuth, clearPcoScheduleCache, fetchFfsaPcoSchedule, PcoReadOnlyClient, SlidingWindowLimiter } from "./index";

const env = {
  PCO_APP_ID: "app-id",
  PCO_SECRET: "secret",
  PCO_FFSA_PRAYER_ROOM_SERVICE_TYPE_ID: "101",
  PCO_FFSA_MINISTRY_NIGHTS_SERVICE_TYPE_ID: "202",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/vnd.api+json" } });
}

describe("shared read-only PCO adapter", () => {
  afterEach(() => clearPcoScheduleCache());

  it("builds Basic auth only when both credentials are set", () => {
    expect(buildPcoBasicAuth({})).toBeNull();
    expect(buildPcoBasicAuth({ PCO_APP_ID: "id-only" })).toBeNull();
    expect(buildPcoBasicAuth({ PCO_APP_ID: "app123", PCO_SECRET: "sec456" })).toBe(`Basic ${Buffer.from("app123:sec456").toString("base64")}`);
  });

  it("enforces the sliding window limit", () => {
    let now = 1000;
    const limiter = new SlidingWindowLimiter(2, 10_000, () => now);
    expect(limiter.tryTake()).toBe(true);
    expect(limiter.tryTake()).toBe(true);
    expect(limiter.tryTake()).toBe(false);
    now += 10_001;
    expect(limiter.tryTake()).toBe(true);
  });

  it("refuses to send credentials to another origin", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const client = new PcoReadOnlyClient({ authHeader: "Basic x", fetchImpl: fetchMock as unknown as typeof fetch });
    await expect(client.getList("https://evil.example/services/v2/service_types")).rejects.toThrow(/different origin/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns not_configured without credentials", async () => {
    const res = await fetchFfsaPcoSchedule({ env: {} });
    expect(res.status).toBe("not_configured");
    expect(res.plans).toEqual([]);
  });

  it("normalizes Prayer Room and Ministry Nights plans with GET-only calls", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/service_types/101/plans?")) return json({ data: [{ id: "plan-pr-1", type: "Plan", attributes: { title: "Morning Prayer Set", dates: "Dec 24, 2026", sort_date: "2026-12-24T08:00:00Z" } }] });
      if (url.includes("/service_types/202/plans?")) return json({ data: [{ id: "plan-mn-1", type: "Plan", attributes: { title: "Ministry Night", series_title: "Encounter", dates: "Dec 27, 2026", sort_date: "2026-12-27T18:30:00Z" } }] });
      if (url.includes("/team_members")) return json({
        data: [{ id: "tm-1", type: "PlanPerson", attributes: { name: "Jack K", team_position_name: "Lyrics", status: "C" }, relationships: { team: { data: { id: "team-av", type: "Team" } } } }],
        included: [{ id: "team-av", type: "Team", attributes: { name: "Audio/Visual" } }],
      });
      if (url.includes("/items")) return json({
        data: [{ id: "item-1", type: "Item", attributes: { title: "Worthy Of It All", item_type: "song", length: 360, service_position: "during", description: "Acoustic lead-in" }, relationships: { key: { data: { id: "key-g", type: "Key" } } } }],
        included: [{ id: "key-g", type: "Key", attributes: { name: "G" } }],
      });
      return new Response("Not found", { status: 404 });
    });

    const res = await fetchFfsaPcoSchedule({ env, fetchImpl: fetchMock as unknown as typeof fetch, limitPerService: 3 });
    expect(res.status).toBe("ok");
    expect(res.serviceTypes).toHaveLength(2);
    expect(res.plans.map((p) => p.serviceKey)).toEqual(["prayer_room", "ministry_nights"]);
    expect(res.plans[0].assignments[0]).toEqual({ id: "tm-1", teamName: "Audio/Visual", positionName: "Lyrics", personName: "Jack K", status: "confirmed" });
    expect(res.plans[0].items[0]).toEqual({ id: "item-1", title: "Worthy Of It All", itemType: "song", lengthSeconds: 360, keyName: "G", servicePosition: "during", description: "Acoustic lead-in" });
    for (const call of fetchMock.mock.calls) expect((call as unknown as [string, RequestInit])[1].method).toBe("GET");

    const calls = fetchMock.mock.calls.length;
    await fetchFfsaPcoSchedule({ env, fetchImpl: fetchMock as unknown as typeof fetch, limitPerService: 3 });
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it("resolves service types by name when ids are not pinned", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/service_types?")) return json({ data: [
        { id: "9", type: "ServiceType", attributes: { name: "Missio Sunday" } },
        { id: "7", type: "ServiceType", attributes: { name: "FFSA Prayer Room" } },
        { id: "8", type: "ServiceType", attributes: { name: "Ministry Nights" } },
      ] });
      return json({ data: [] });
    });
    const res = await fetchFfsaPcoSchedule({ env: { PCO_APP_ID: "a", PCO_SECRET: "b" }, fetchImpl: fetchMock as unknown as typeof fetch });
    expect(res.serviceTypes.map((s) => s.id)).toEqual(["7", "8"]);
  });

  it("returns unavailable with a generic message on PCO errors", async () => {
    const fetchMock = vi.fn(async () => new Response("Service Unavailable", { status: 503 }));
    const res = await fetchFfsaPcoSchedule({ env, services: ["prayer_room"], fetchImpl: fetchMock as unknown as typeof fetch, bypassCache: true });
    expect(res.status).toBe("unavailable");
    expect(res.plans).toEqual([]);
    expect(res.error).toBe("Planning Center is unavailable right now");
  });
});
