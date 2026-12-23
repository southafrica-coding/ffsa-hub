// POST /api/vehicles/fleet/inspections/[id]/files — add files to a saved inspection.

import { beforeEach, describe, expect, it, vi } from "vitest";

const I = "00000000-0000-0000-0000-0000000000a1";
const fid = (n: number) => String(n).padStart(32, "b");
let canManage = true;
let row: Record<string, unknown> | null = null;
const updates: unknown[] = [];

vi.mock("@/lib/fleet/api", async (orig) => ({
  ...(await orig<object>()),
  fleetAuth: async () => (canManage ? { ok: true, supabase: {}, user: { id: "u1" }, access: {} } : { ok: false, response: new Response(null, { status: 403 }) }),
}));
vi.mock("@/lib/fleet/rules", async (orig) => ({ ...(await orig<object>()), todayInSA: () => "2026-12-01" }));
vi.mock("@/services/fleet", () => ({
  getFleetInspection: async () => ({ data: row, error: null }),
  getFleetFile: async (_s: unknown, id: string) => ({
    data:
      id === fid(9)
        ? null
        : { id, content_type: id === fid(1) ? "image/jpeg" : id === fid(6) ? "text/html" : "application/pdf", name: "Invoice.pdf", owner_type: id === fid(7) ? "visit" : "inspection", owner_id: id === fid(8) ? "00000000-0000-0000-0000-0000000000b2" : I },
    error: null,
  }),
  updateFleetInspectionFiles: vi.fn(async (_s: unknown, _id: string, f: unknown) => (updates.push(f), { data: { id: I }, error: null })),
}));

import { POST } from "./route";
const post = (body: unknown, id = I) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

describe("POST …/inspections/[id]/files", () => {
  beforeEach(() => {
    canManage = true;
    updates.length = 0;
    row = { id: I, vehicle_id: "v", type: "weekly", date: "2026-11-20", results: {}, docs: [], extra: [], counts: {} };
  });

  it("adds a photo and a PDF, and only touches docs and extra", async () => {
    const res = await post({ files: [fid(1), fid(2)] });
    expect(res.status).toBe(200);
    expect((await res.json()).message).toBe("2 files added to the inspection.");
    expect(updates).toEqual([{ extra: [fid(1)], docs: [{ id: fid(2), name: "Invoice.pdf", type: "application/pdf", added: "2026-12-01" }] }]);
  });
  it("refuses a file that doesn't exist, an unknown inspection, and viewers", async () => {
    expect((await post({ files: [fid(9)] })).status).toBe(400);
    // Only files uploaded for this inspection (Jack's review of #794).
    expect((await post({ files: [fid(7)] })).status).toBe(400); // a workshop visit's file
    expect((await post({ files: [fid(8)] })).status).toBe(400); // another inspection's file
    expect((await post({ files: [fid(6)] })).status).toBe(415); // not a photo or PDF, checked again on append
    row = null;
    expect((await post({ files: [fid(1)] })).status).toBe(404);
    canManage = false;
    expect((await post({ files: [fid(1)] })).status).toBe(403);
    expect(updates).toHaveLength(0);
  });
});
