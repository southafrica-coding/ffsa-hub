// PATCH /api/vehicles/fleet/settings — the holiday break and the contact email (Gideon, 1 Dec 2026).

import { beforeEach, describe, expect, it, vi } from "vitest";

let current: Record<string, unknown> = {};
const patches: Record<string, unknown>[] = [];

vi.mock("@/lib/fleet/api", async (orig) => ({
  ...(await orig<object>()),
  fleetAuth: async () => ({ ok: true, supabase: {}, user: { id: "u1" }, access: {} }),
}));
vi.mock("@/services/fleet", () => ({
  getFleetSettings: async () => ({ data: current, error: null }),
  updateFleetSettings: vi.fn(async (_s: unknown, p: Record<string, unknown>) => (patches.push(p), { data: p, error: null })),
}));

import { PATCH } from "./route";
const patch = (body: unknown) => PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }));

describe("PATCH settings: closures and contact email", () => {
  beforeEach(() => {
    current = { notify: { email: true, slack: true, contactEmail: "old@example.org" } };
    patches.length = 0;
  });

  it("saves the break dates, sorted, and the contact email, keeping the reminder switches", async () => {
    const res = await patch({ closures: [{ from: "2027-12-10", to: "2028-01-09" }, { from: "2026-12-11", to: "2027-01-10", label: "Holiday break" }], contactEmail: " gideon@ffsouthafrica.com " });
    expect(res.status).toBe(200);
    expect(patches[0]).toMatchObject({
      closures: [{ from: "2026-12-11", to: "2027-01-10", label: "Holiday break" }, { from: "2027-12-10", to: "2028-01-09", label: "Holiday break" }],
      notify: { email: true, slack: true, contactEmail: "gideon@ffsouthafrica.com" },
    });
  });
  it("the reminder switches no longer wipe the contact email", async () => {
    await patch({ notify: { email: false, slack: true } });
    expect(patches[0].notify).toEqual({ email: false, slack: true, contactEmail: "old@example.org" });
  });
  it("refuses a period that ends before it starts, and a bad email", async () => {
    expect((await patch({ closures: [{ from: "2027-01-10", to: "2026-12-11" }] })).status).toBe(400);
    expect((await patch({ contactEmail: "nope" })).status).toBe(400);
    expect(patches).toHaveLength(0);
  });
});
