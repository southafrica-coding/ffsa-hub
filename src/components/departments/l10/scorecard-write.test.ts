import { describe, expect, it, vi } from "vitest";
import { existingValueId, planScorecardWrite } from "./scorecard-write";
import { createL10V2Api } from "./v2-api";
import { tabFromSearch } from "./team-view";
import type { L10MeasurableValue } from "./types";

const values: L10MeasurableValue[] = [
  { id: "val-1", measurable_id: "m-1", week_start: "2026-12-21", value: 24 },
  { id: "val-2", measurable_id: "m-1", week_start: "2026-12-14", value: 22 },
  { id: "val-3", measurable_id: "m-2", week_start: "2026-12-21", value: 0 },
  { measurable_id: "m-3", week_start: "2026-12-21", value: 5 },
];

describe("scorecard write planning (M2)", () => {
  it("PATCHes the existing row when this week already has a value", () => {
    expect(existingValueId(values, "m-1", "2026-12-21")).toBe("val-1");
    expect(planScorecardWrite(values, { measurable_id: "m-1", week_start: "2026-12-21", value: 26, note: "fixed" })).toEqual({
      method: "PATCH",
      id: "val-1",
      body: { value: 26, note: "fixed" },
    });
    // A stored 0 (Yes/No "No") is still an existing row.
    expect(planScorecardWrite(values, { measurable_id: "m-2", week_start: "2026-12-21", value: 1 })).toEqual({
      method: "PATCH",
      id: "val-3",
      body: { value: 1 },
    });
  });

  it("POSTs when this week has no row yet, or the row carries no id", () => {
    expect(planScorecardWrite(values, { measurable_id: "m-2", week_start: "2026-12-28", value: 90 })).toEqual({
      method: "POST",
      body: { measurable_id: "m-2", week_start: "2026-12-28", value: 90 },
    });
    expect(planScorecardWrite(values, { measurable_id: "m-3", week_start: "2026-12-21", value: 6 }).method).toBe("POST");
  });

  it("sends PATCH .../measurable_values/:id with only { value, note }", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({ success: true, measurable_value: { id: "val-1" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const api = createL10V2Api("operations", fetcher);
    const res = await api.updateMeasurableValue("team-1", "val-1", { value: 26, note: null });
    expect(res.ok).toBe(true);
    expect(calls[0]).toEqual({
      url: "/api/departments/operations/l10/teams/team-1/measurable_values/val-1",
      method: "PATCH",
      body: { value: 26, note: null },
    });
    await api.updateMeasurableValue("team-1", "val-3", { value: 1 });
    expect(calls[1].body).toEqual({ value: 1 });
  });
});

describe("tab deep links (S6)", () => {
  it("reads a valid ?tab= and ignores unknown values", () => {
    expect(tabFromSearch("?tab=scorecard")).toBe("scorecard");
    expect(tabFromSearch("?tab=meetings")).toBe("meetings");
    expect(tabFromSearch("?tab=nope")).toBeNull();
    expect(tabFromSearch("")).toBeNull();
  });
});
