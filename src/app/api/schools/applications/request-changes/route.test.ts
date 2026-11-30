import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  userId: "staff" as string | null,
  canRead: true,
  canRequest: true,
  preview: null as { status: 403; body: { error: string; message: string } } | null,
  issued: {
    ok: true as const,
    rotated: false,
    emailed: true,
    skipped: false,
    expiresAt: "2026-12-14T09:20:00.000Z",
  } as
    | { ok: true; rotated: boolean; emailed: boolean; skipped: boolean; expiresAt: string }
    | { ok: false; code: "confirm_required" },
  application: {
    id: "a1",
    program_id: "p1",
    status: "references_received",
    applicant_email: "thandi.mokoena@gmail.com",
    applicant_info: { first_name: "Thandi" },
    user_id: null,
    users: null,
    programs: { name: "Leadership Track Q1 2027" },
  },
  issueCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.userId ? { id: h.userId } : null } }) },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: h.application, error: null }),
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/auth/application-expiry", () => ({
  userCanReadApplication: async () => h.canRead,
}));
vi.mock("@/lib/schools/change-request-access", () => ({
  userCanRequestApplicationChanges: async () => h.canRequest,
}));
vi.mock("@/lib/preview-writes", () => ({
  previewWriteRefusal: () => h.preview,
}));
vi.mock("@/lib/schools/change-request-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/schools/change-request-server")>();
  return {
    ...actual,
    issueAndEmail: async (input: Record<string, unknown>) => {
      h.issueCalls.push(input);
      return h.issued;
    },
    listChangeRequests: async () => [],
    loadSectionQuestions: async () => [
      { id: "sec-faith", label: "Faith & church", type: "section_header", sort_order: 0 },
    ],
    loadUserName: async () => ({
      first_name: "Danielle",
      last_name: null,
      preferred_name: null,
      email: "danielle@ffsouthafrica.com",
    }),
  };
}));

const route = await import("./route");

beforeEach(() => {
  h.userId = "staff";
  h.canRead = true;
  h.canRequest = true;
  h.preview = null;
  h.issued = {
    ok: true,
    rotated: false,
    emailed: true,
    skipped: false,
    expiresAt: "2026-12-14T09:20:00.000Z",
  };
  h.application = {
    id: "a1",
    program_id: "p1",
    status: "references_received",
    applicant_email: "thandi.mokoena@gmail.com",
    applicant_info: { first_name: "Thandi" },
    user_id: null,
    users: null,
    programs: { name: "Leadership Track Q1 2027" },
  };
  h.issueCalls = [];
});

function post(body: unknown) {
  return route.POST(new Request("http://x/api", { method: "POST", body: JSON.stringify(body) }));
}

function get(responseId = "a1") {
  return route.GET(new Request(`http://x/api?response_id=${responseId}`));
}

describe("POST /api/schools/applications/request-changes", () => {
  it("lets a program manager (or assigned staff) send an application back", async () => {
    const res = await post({ response_id: "a1", note: "Please update the photo." });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.emailed).toBe(true);
    expect(h.issueCalls[0]).toMatchObject({
      applicationId: "a1",
      actorId: "staff",
      note: "Please update the photo.",
    });
  });

  it("rejects the applicant and anyone without the staff send-back permission", async () => {
    h.canRequest = false;
    const res = await post({ response_id: "a1", note: "Please update the photo." });
    expect(res.status).toBe(403);
    expect(h.issueCalls).toEqual([]);
  });

  it("rejects an unauthenticated request", async () => {
    h.userId = null;
    const res = await post({ response_id: "a1", note: "Please update the photo." });
    expect(res.status).toBe(401);
  });

  it("refuses a write on a preview deployment", async () => {
    h.preview = {
      status: 403,
      body: { error: "preview_writes_disabled", message: "This preview deployment cannot change school records." },
    };
    const res = await post({ response_id: "a1", note: "Please update the photo." });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("preview_writes_disabled");
    expect(h.issueCalls).toEqual([]);
  });

  it("refuses to send an accepted application back", async () => {
    h.application = { ...h.application, status: "accepted" };
    const res = await post({ response_id: "a1", note: "Please update the photo.", confirm: true });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("accepted_blocked");
    expect(h.issueCalls).toEqual([]);
  });

  it("asks for confirm when the application was rejected", async () => {
    h.application = { ...h.application, status: "rejected" };
    const res = await post({ response_id: "a1", note: "Please update the photo." });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("confirm_required");
    expect(h.issueCalls).toEqual([]);
  });
});

describe("GET /api/schools/applications/request-changes", () => {
  it("returns the request history for staff who can read and send back", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("references_received");
    expect(data.sections).toEqual([{ id: "sec-faith", label: "Faith & church" }]);
  });

  it("returns 403, not 404, when the application exists but the caller cannot read it", async () => {
    h.canRead = false;
    const res = await get();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("Not authorized");
  });
});

describe("request-changes authorization", () => {
  it("refuses a deactivated user even if they are the assigned staff", async () => {
    h.canRead = false;
    h.canRequest = true;
    const res = await post({ response_id: "a1", note: "Please update the photo." });
    expect(res.status).toBe(403);
    expect(h.issueCalls).toEqual([]);
  });

  it("refuses sending an archived application back", async () => {
    h.canRead = false;
    h.canRequest = true;
    const res = await post({ response_id: "a1", note: "Please update the photo." });
    expect(res.status).toBe(403);
    expect(h.issueCalls).toEqual([]);
  });
});
