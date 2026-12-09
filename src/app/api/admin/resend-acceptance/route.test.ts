import { beforeEach, describe, expect, it, vi } from "vitest";

// Mail, database and permission helper are all mocked: nothing is sent and no
// row is read or written.

const state = vi.hoisted(() => ({
  user: { id: "44444444-4444-4444-8444-444444444444" } as { id: string } | null,
  canManage: true,
  response: { id: "11111111-1111-4111-8111-111111111111", status: "accepted", program_id: "22222222-2222-4222-8222-222222222222" } as
    | { id: string; status: string; program_id: string }
    | null,
  readError: false,
  adminThrows: false,
  resend: vi.fn(),
  canManageCalls: [] as unknown[][],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (state.adminThrows) throw new Error("missing env");
    return {
      from: () => {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: state.response, error: state.readError ? { message: "x" } : null }) };
        return q;
      },
    };
  },
}));
vi.mock("@/lib/auth/check-schools-access", () => ({
  userCanManageProgram: vi.fn(async (...args: unknown[]) => {
    state.canManageCalls.push(args);
    return state.canManage;
  }),
}));
vi.mock("@/lib/schools/resend-acceptance", () => ({ resendAcceptanceEmail: (...a: unknown[]) => state.resend(...a) }));

import { POST } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const call = (body: unknown) =>
  POST(new Request("https://hub.test/api/admin/resend-acceptance", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  state.user = { id: "44444444-4444-4444-8444-444444444444" };
  state.canManage = true;
  state.response = { id: ID, status: "accepted", program_id: "22222222-2222-4222-8222-222222222222" };
  state.readError = false;
  state.adminThrows = false;
  state.canManageCalls = [];
  state.resend = vi.fn(async () => ({ ok: true, email: "sam@example.test", template: "application_accepted", accountNote: "none" }));
});

describe("POST /api/admin/resend-acceptance", () => {
  it("401 unauthenticated with no session; nothing sent", async () => {
    state.user = null;
    const res = await call({ response_id: ID });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
    expect(state.resend).not.toHaveBeenCalled();
  });

  it.each([{}, { response_id: 5 }, { response_id: "not-a-uuid" }, { response_id: "" }, "not json", "null"])(
    "400 invalid_request for body %j",
    async (body) => {
      const res = await call(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_request" });
      expect(state.resend).not.toHaveBeenCalled();
    }
  );

  it("404 not_found for an unknown application", async () => {
    state.response = null;
    const res = await call({ response_id: ID });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("403 forbidden without applicant-review permission for that program; nothing sent", async () => {
    state.canManage = false;
    const res = await call({ response_id: ID });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
    expect(state.canManageCalls[0]?.slice(1)).toEqual(["44444444-4444-4444-8444-444444444444", "22222222-2222-4222-8222-222222222222"]);
    expect(state.resend).not.toHaveBeenCalled();
  });

  it("forbidden wins over not_accepted, so a non-reviewer learns nothing about status", async () => {
    state.canManage = false;
    state.response = { id: ID, status: "rejected", program_id: "22222222-2222-4222-8222-222222222222" };
    expect(await (await call({ response_id: ID })).json()).toEqual({ error: "forbidden" });
  });

  it.each(["submitted", "waitlisted", "rejected", "in_review", "cancelled"])("409 not_accepted when the application is %s", async (status) => {
    state.response = { id: ID, status, program_id: "22222222-2222-4222-8222-222222222222" };
    const res = await call({ response_id: ID });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "not_accepted" });
    expect(state.resend).not.toHaveBeenCalled();
  });

  it("500 server_error when the read fails or the service key is missing", async () => {
    state.readError = true;
    expect((await call({ response_id: ID })).status).toBe(500);
    state.readError = false;
    state.adminThrows = true;
    expect((await call({ response_id: ID })).status).toBe(500);
    expect(state.resend).not.toHaveBeenCalled();
  });

  it("200 on success, with the address the admin sees in the toast", async () => {
    const res = await call({ response_id: ID });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, email: "sam@example.test" });
    expect(state.resend).toHaveBeenCalledWith(expect.anything(), { responseId: ID, actorId: "44444444-4444-4444-8444-444444444444" });
  });

  it.each([
    ["recently_sent", 429],
    ["no_email", 409],
    ["email_suppressed", 409],
    ["send_failed", 502],
    ["not_accepted", 409],
    ["server_error", 500],
  ] as const)("maps %s to %i with a code-only body", async (code, status) => {
    state.resend = vi.fn(async () => ({ ok: false, code }));
    const res = await call({ response_id: ID });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: code });
  });

  it("recently_sent carries retryAfterSeconds", async () => {
    state.resend = vi.fn(async () => ({ ok: false, code: "recently_sent", retryAfterSeconds: 420 }));
    const res = await call({ response_id: ID });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "recently_sent", retryAfterSeconds: 420 });
  });
});
