import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: { id: "u-fin" } as { id: string } | null, finance: true }));
const svc = vi.hoisted(() => ({
  listApproveCandidates: vi.fn(),
  previewApproveAndEmail: vi.fn(),
  sendApproveAndEmail: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ admin: true }) }));
vi.mock("@/lib/api-auth", () => ({ canManageFinance: vi.fn(async () => state.finance) }));
vi.mock("@/services/approve-and-email", () => svc);

import { GET, POST } from "./route";

const post = (body: unknown) =>
  POST(new Request("http://x/api/finance/school-fees/approve-email", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "u-fin" };
  state.finance = true;
  svc.previewApproveAndEmail.mockResolvedValue({ units: [], rejected: [] });
  svc.sendApproveAndEmail.mockResolvedValue({ results: [], sent: 0, stopped: false, rejected: [] });
  svc.listApproveCandidates.mockResolvedValue([]);
});

describe("approve-email route", () => {
  it("401 signed out, 403 without finance access, and nothing runs", async () => {
    state.user = null;
    expect((await post({ programId: "p", chargeIds: ["c"], mode: "send" })).status).toBe(401);
    state.user = { id: "u-staff" };
    state.finance = false;
    expect((await post({ programId: "p", chargeIds: ["c"], mode: "send" })).status).toBe(403);
    expect((await GET(new Request("http://x/?programId=p"))).status).toBe(403);
    expect(svc.sendApproveAndEmail).not.toHaveBeenCalled();
    expect(svc.previewApproveAndEmail).not.toHaveBeenCalled();
    expect(svc.listApproveCandidates).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ programId: "p", chargeIds: [], mode: "send" }],
    [{ programId: "p", chargeIds: ["c"] }],
    [{ programId: "p", chargeIds: ["c"], mode: "approve" }],
    [{ programId: "p", chargeIds: Array.from({ length: 26 }, (_, i) => `c${i}`), mode: "preview" }],
  ])("400 for a bad body %#", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(svc.sendApproveAndEmail).not.toHaveBeenCalled();
  });

  it("preview runs only the read-only preview", async () => {
    const res = await post({ programId: "p", chargeIds: ["c1", "c1", "c2"], mode: "preview" });
    expect(res.status).toBe(200);
    expect(svc.previewApproveAndEmail).toHaveBeenCalledWith({ admin: true }, { programId: "p", chargeIds: ["c1", "c2"] });
    expect(svc.sendApproveAndEmail).not.toHaveBeenCalled();
  });

  it("send passes the signed-in finance user as the actor", async () => {
    await post({ programId: "p", chargeIds: ["c1"], mode: "send" });
    expect(svc.sendApproveAndEmail).toHaveBeenCalledWith({ admin: true }, { programId: "p", chargeIds: ["c1"], actorId: "u-fin" });
  });

  it("GET lists the school's charges", async () => {
    await GET(new Request("http://x/?programId=p&includeScheduled=1"));
    expect(svc.listApproveCandidates).toHaveBeenCalledWith({ admin: true }, "p", { includeScheduled: true });
    expect((await GET(new Request("http://x/"))).status).toBe(400);
  });

  it("a thrown error is a 500 with no partial send claimed", async () => {
    svc.sendApproveAndEmail.mockRejectedValueOnce(new Error("db down"));
    const res = await post({ programId: "p", chargeIds: ["c1"], mode: "send" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db down" });
  });
});
