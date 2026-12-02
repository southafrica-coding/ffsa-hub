import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: { id: "u-fin" } as { id: string } | null, finance: true }));
const svc = vi.hoisted(() => ({ setChargeHold: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ admin: true }) }));
vi.mock("@/lib/api-auth", () => ({ canManageFinance: vi.fn(async () => state.finance) }));
vi.mock("@/services/approve-and-email", () => svc);

import { POST } from "./route";

const post = (body: unknown) => POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "u-fin" };
  state.finance = true;
  svc.setChargeHold.mockResolvedValue({ changed: ["c1"], skipped: [] });
});

describe("charge-hold route", () => {
  it("finance only", async () => {
    state.user = null;
    expect((await post({ programId: "p", chargeIds: ["c1"], hold: true })).status).toBe(401);
    state.user = { id: "u-staff" };
    state.finance = false;
    expect((await post({ programId: "p", chargeIds: ["c1"], hold: true })).status).toBe(403);
    expect(svc.setChargeHold).not.toHaveBeenCalled();
  });

  it("400 without programId, charges or a boolean hold", async () => {
    expect((await post({ programId: "p", chargeIds: ["c1"], hold: "yes" })).status).toBe(400);
    expect((await post({ programId: "p", chargeIds: [], hold: true })).status).toBe(400);
    expect((await post({ chargeIds: ["c1"], hold: true })).status).toBe(400);
  });

  it("holds and unholds as the signed-in user", async () => {
    await post({ programId: "p", chargeIds: ["c1"], hold: true, reason: "special case" });
    expect(svc.setChargeHold).toHaveBeenCalledWith({ admin: true }, { programId: "p", chargeIds: ["c1"], hold: true, reason: "special case", actorId: "u-fin" });
    await post({ programId: "p", chargeIds: ["c1"], hold: false });
    expect(svc.setChargeHold).toHaveBeenLastCalledWith({ admin: true }, { programId: "p", chargeIds: ["c1"], hold: false, reason: null, actorId: "u-fin" });
  });
});
