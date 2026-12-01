import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));
const access = vi.hoisted(() => ({ requireOrgRole: vi.fn(), MISSIO_SLUG: "missio" }));
vi.mock("@/lib/missio/access", () => access);
const grant = vi.hoisted(() => ({ accountIsActive: vi.fn(async () => true) }));
vi.mock("@/lib/auth/grant-scope", () => grant);
vi.mock("@/lib/missio/sunday-feedback/server/live", () => ({ liveSummaryDeps: () => ({}) }));
const loader = vi.hoisted(() => ({ loadSundayFeedbackSummary: vi.fn() }));
vi.mock("@/lib/missio/sunday-feedback/server/summary-load", () => loader);
const flags = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/missio/sunday-feedback/flags", () => ({ sundayFeedbackActive: () => flags.on }));

import { GET } from "./route";

const get = (q = "") => GET(new Request(`https://hub.test/api/missio/sundays/feedback-summary${q}`));
const pastor = { user: { id: "u1" }, supabase: {} };

beforeEach(() => {
  vi.clearAllMocks();
  flags.on = true;
  access.requireOrgRole.mockResolvedValue(pastor);
  grant.accountIsActive.mockResolvedValue(true);
});

describe("GET /api/missio/sundays/feedback-summary", () => {
  it("flag off → 404 before any auth or DB call", async () => {
    flags.on = false;
    const res = await get();
    expect(res.status).toBe(404);
    expect(access.requireOrgRole).not.toHaveBeenCalled();
    expect(loader.loadSundayFeedbackSummary).not.toHaveBeenCalled();
  });

  it("pastors only: the role check asks for pastor, and its refusal is returned as is", async () => {
    access.requireOrgRole.mockResolvedValue({ response: NextResponse.json({ error: "no" }, { status: 403 }) });
    expect((await get()).status).toBe(403);
    expect(access.requireOrgRole).toHaveBeenCalledWith("missio", ["pastor"]);
    expect(loader.loadSundayFeedbackSummary).not.toHaveBeenCalled();
  });

  it("an inactive account is refused", async () => {
    grant.accountIsActive.mockResolvedValue(false);
    expect((await get()).status).toBe(403);
    expect(loader.loadSundayFeedbackSummary).not.toHaveBeenCalled();
  });

  it("returns the summary, private and uncached; passes the date through", async () => {
    loader.loadSundayFeedbackSummary.mockResolvedValue({ status: "ok", summary: { serviceDate: "2026-11-22" } });
    const res = await get("?date=2026-11-22");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ serviceDate: "2026-11-22" });
    expect(loader.loadSundayFeedbackSummary.mock.calls[0][1]).toEqual({ serviceDate: "2026-11-22" });
  });

  it("a non-Sunday date → 400", async () => {
    loader.loadSundayFeedbackSummary.mockResolvedValue({ status: "invalid_date" });
    expect((await get("?date=2026-11-23")).status).toBe(400);
  });
});
