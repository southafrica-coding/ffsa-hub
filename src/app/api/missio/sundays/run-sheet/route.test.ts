import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const loader = vi.hoisted(() => ({
  loadMissioSundayRunSheet: vi.fn(),
}));
vi.mock("@/lib/missio/serve-join/pco-plan-items", () => loader);

import { GET } from "./route";

beforeEach(() => vi.clearAllMocks());

describe("GET /api/missio/sundays/run-sheet", () => {
  it("returns 401 when the loader refuses a signed-out caller", async () => {
    loader.loadMissioSundayRunSheet.mockResolvedValueOnce({
      response: NextResponse.json({ error: "Not authenticated", code: "unauthenticated" }, { status: 401 }),
    });
    const res = await GET(new Request("http://x/api/missio/sundays/run-sheet"));
    expect(res.status).toBe(401);
  });

  it("returns 403 when the loader refuses another role", async () => {
    loader.loadMissioSundayRunSheet.mockResolvedValueOnce({
      response: NextResponse.json({ error: "Not authorized", code: "forbidden" }, { status: 403 }),
    });
    const res = await GET(new Request("http://x/api/missio/sundays/run-sheet"));
    expect(res.status).toBe(403);
  });

  it("passes serviceDate through and returns the run sheet, never-store", async () => {
    loader.loadMissioSundayRunSheet.mockResolvedValueOnce({
      result: { status: "ok", serviceTypeId: "1846441", runSheet: { plan: { pcoPlanId: "1" }, items: [] }, fetchedAt: "t" },
    });
    const res = await GET(new Request("http://x/api/missio/sundays/run-sheet?serviceDate=2026-12-06"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(loader.loadMissioSundayRunSheet).toHaveBeenCalledWith({ serviceDate: "2026-12-06" });
    expect(await res.json()).toMatchObject({ status: "ok", runSheet: { plan: { pcoPlanId: "1" } } });
  });

  it("returns not_configured from the loader as 200 with that code", async () => {
    loader.loadMissioSundayRunSheet.mockResolvedValueOnce({
      result: { status: "not_configured", serviceTypeId: "1846441", runSheet: null, fetchedAt: null },
    });
    const res = await GET(new Request("http://x/api/missio/sundays/run-sheet"));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("not_configured");
  });

  it("still calls the loader for a malformed serviceDate so a signed-out caller gets 401", async () => {
    loader.loadMissioSundayRunSheet.mockResolvedValueOnce({
      response: NextResponse.json({ error: "Not authenticated", code: "unauthenticated" }, { status: 401 }),
    });
    const res = await GET(new Request("http://x/api/missio/sundays/run-sheet?serviceDate=06-12-2026"));
    expect(res.status).toBe(401);
    expect(loader.loadMissioSundayRunSheet).toHaveBeenCalledWith({ serviceDate: "06-12-2026" });
    expect(await res.json()).toMatchObject({ code: "unauthenticated" });
  });

  it("returns 403 for a forbidden caller with a malformed serviceDate: the loader's refusal, not a date error", async () => {
    loader.loadMissioSundayRunSheet.mockResolvedValueOnce({
      response: NextResponse.json({ error: "Not authorized", code: "forbidden" }, { status: 403 }),
    });
    const res = await GET(new Request("http://x/api/missio/sundays/run-sheet?serviceDate=06-12-2026"));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "forbidden" });
    expect(loader.loadMissioSundayRunSheet).toHaveBeenCalledWith({ serviceDate: "06-12-2026" });
  });

  it("returns no_upcoming_plan from the loader after the gate when serviceDate is malformed", async () => {
    loader.loadMissioSundayRunSheet.mockResolvedValueOnce({
      result: { status: "no_upcoming_plan", serviceTypeId: "1846441", runSheet: null, fetchedAt: null },
    });
    const res = await GET(new Request("http://x/api/missio/sundays/run-sheet?serviceDate=06-12-2026"));
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("no_upcoming_plan");
    expect(loader.loadMissioSundayRunSheet).toHaveBeenCalledWith({ serviceDate: "06-12-2026" });
  });
});
