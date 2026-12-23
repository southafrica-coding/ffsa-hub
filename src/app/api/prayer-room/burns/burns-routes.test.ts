import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAdminClient: vi.fn(),
  getAuthedUser: vi.fn(),
  accountIsActive: vi.fn(),
  isPrayerRoomStaff: vi.fn(),
  isApprovedMember: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: m.createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: m.createAdminClient }));
vi.mock("@/lib/api-auth", () => ({ getAuthedUser: m.getAuthedUser }));
vi.mock("@/lib/auth/grant-scope", () => ({ accountIsActive: m.accountIsActive }));
vi.mock("@/lib/auth/prayer-room-access", () => ({ isPrayerRoomStaff: m.isPrayerRoomStaff, isApprovedMember: m.isApprovedMember }));

import { GET as listBurns, POST as createBurn } from "./route";
import { DELETE as deleteBurn, GET as getBurn } from "./[id]/route";
import { POST as claimSlot } from "./[id]/slots/[slotId]/claim/route";

const BURN = "11111111-1111-4111-8111-111111111111";
const SLOT = "22222222-2222-4222-8222-222222222222";

function jsonReq(url: string, method: string, body: unknown) {
  return new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

describe("prayer-room burns API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.createClient.mockResolvedValue({});
    m.getAuthedUser.mockResolvedValue({ id: "user-1" });
    m.accountIsActive.mockResolvedValue(true);
    m.isPrayerRoomStaff.mockResolvedValue(false);
    m.isApprovedMember.mockResolvedValue(true);
  });

  it("returns 401 when unauthenticated", async () => {
    m.getAuthedUser.mockResolvedValue(null);
    expect((await listBurns(new Request("http://localhost/api/prayer-room/burns"))).status).toBe(401);
  });

  it("returns 403 for users who are neither members nor staff", async () => {
    m.isApprovedMember.mockResolvedValue(false);
    expect((await listBurns(new Request("http://localhost/api/prayer-room/burns"))).status).toBe(403);
  });

  it("returns 403 when a non-manager creates a burn", async () => {
    const res = await createBurn(jsonReq("http://localhost/api/prayer-room/burns", "POST", { title: "Burn", startsAt: "2026-12-26T18:00:00Z", endsAt: "2026-12-26T20:00:00Z" }));
    expect(res.status).toBe(403);
  });

  it("creates a burn and generates slots for a manager", async () => {
    m.isPrayerRoomStaff.mockResolvedValue(true);
    const inserted: unknown[] = [];
    m.createAdminClient.mockReturnValue({
      from: (table: string) =>
        table === "prayer_burns"
          ? { insert: () => ({ select: () => ({ single: async () => ({ data: { id: BURN, title: "24h Burn", starts_at: "2026-12-26T18:00:00.000Z", ends_at: "2026-12-26T20:00:00.000Z", slot_minutes: 60, status: "open", created_at: null }, error: null }) }) }) }
          : { insert: (rows: unknown[]) => { inserted.push(...rows); return { select: () => ({ order: async () => ({ data: rows.map((r, i) => ({ ...(r as object), id: `s${i}`, worship_leader_id: null, intercessor_id: null, notes: null })), error: null }) }) }; } },
    });
    const res = await createBurn(jsonReq("http://localhost/api/prayer-room/burns", "POST", { title: "24h Burn", startsAt: "2026-12-26T18:00:00Z", endsAt: "2026-12-26T20:00:00Z", slotMinutes: 60 }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.slots).toHaveLength(2);
    expect(body.burn.summary.openSlots).toBe(2);
  });

  it("rejects invalid burn ids with 404", async () => {
    m.createAdminClient.mockReturnValue({});
    const res = await getBurn(new Request("http://localhost/x"), { params: Promise.resolve({ id: "not-a-uuid" }) });
    expect(res.status).toBe(404);
  });

  it("returns 409 when a member claims a seat held by someone else", async () => {
    m.createAdminClient.mockReturnValue({
      from: (table: string) =>
        table === "prayer_burns"
          ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: BURN, status: "open" }, error: null }) }) }) }
          : { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: SLOT, burn_id: BURN, starts_at: "", ends_at: "", worship_leader_id: "other", intercessor_id: null, notes: null }, error: null }) }) }) }) },
    });
    const res = await claimSlot(jsonReq("http://localhost/x", "POST", { role: "worship_leader", action: "claim" }), { params: Promise.resolve({ id: BURN, slotId: SLOT }) });
    expect(res.status).toBe(409);
  });

  it("refuses to delete a burn that has claimed seats", async () => {
    m.isPrayerRoomStaff.mockResolvedValue(true);
    m.createAdminClient.mockReturnValue({
      from: (table: string) =>
        table === "prayer_burns"
          ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: BURN }, error: null }) }) }) }
          : { select: () => ({ eq: async () => ({ data: [{ id: SLOT, worship_leader_id: "u9", intercessor_id: null }], error: null }) }) },
    });
    const res = await deleteBurn(new Request("http://localhost/x"), { params: Promise.resolve({ id: BURN }) });
    expect(res.status).toBe(409);
  });
});
