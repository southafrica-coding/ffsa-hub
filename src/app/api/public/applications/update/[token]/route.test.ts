import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashChangeRequestToken } from "@/lib/schools/change-requests";

const h = vi.hoisted(() => ({
  preview: null as { status: 403; body: { error: string; message: string } } | null,
  resubmit: {
    ok: true as const,
    applicationId: "a1",
    programId: "p1",
    requestedBy: "staff",
    answers: [] as Array<{ question_id: string; question_label: string; answer: string }>,
  } as
    | {
        ok: true;
        applicationId: string;
        programId: string;
        requestedBy: string;
        answers: Array<{ question_id: string; question_label: string; answer: string }>;
      }
    | { ok: false; code: "unknown_token" | "consumed" | "expired" },
  emails: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/preview-writes", () => ({
  previewWriteRefusal: () => h.preview,
}));
vi.mock("@/lib/rate-limit", () => ({
  clientIp: () => "127.0.0.1",
  retryAfterSeconds: () => 60,
  getRateLimiter: () => ({ hit: async () => ({ allowed: true }) }),
}));
vi.mock("@/lib/schools/change-request-actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/schools/change-request-actions")>();
  return {
    ...actual,
    resubmitChangeRequest: async () => h.resubmit,
  };
});
vi.mock("@/lib/schools/change-request-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/schools/change-request-server")>();
  return {
    ...actual,
    sendResubmittedEmail: async (input: Record<string, unknown>) => {
      h.emails.push(input);
    },
    loadUserName: async () => ({
      first_name: "Danielle",
      last_name: null,
      preferred_name: null,
      email: "danielle@ffsouthafrica.com",
    }),
  };
});
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              applicant_info: { first_name: "Thandi", last_name: "Mokoena" },
              applicant_email: "thandi.mokoena@gmail.com",
              programs: { name: "Leadership Track Q1 2027" },
              users: null,
            },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));

const route = await import("./route");

beforeEach(() => {
  h.preview = null;
  h.resubmit = {
    ok: true,
    applicationId: "a1",
    programId: "p1",
    requestedBy: "staff",
    answers: [],
  };
  h.emails = [];
});

function post(token: string, body: unknown) {
  return route.POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ token }),
  });
}

describe("POST /api/public/applications/update/[token]", () => {
  it("resubmits and emails the staff member who requested the changes", async () => {
    const res = await post("raw-token-value-123456", {
      answers: [{ question_id: "church", question_label: "Current church", answer: "Updated" }],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, status: "resubmitted" });
    expect(h.emails[0]).toMatchObject({
      toEmail: "danielle@ffsouthafrica.com",
      applicantName: "Thandi Mokoena",
    });
  });

  it("rejects a second or unknown token", async () => {
    h.resubmit = { ok: false, code: "consumed" };
    const consumed = await post("raw-token-value-123456", { answers: [] });
    expect(consumed.status).toBe(409);
    h.resubmit = { ok: false, code: "unknown_token" };
    const unknown = await post("raw-token-value-123456", { answers: [] });
    expect(unknown.status).toBe(404);
  });

  it("refuses a write on a preview deployment", async () => {
    h.preview = {
      status: 403,
      body: { error: "preview_writes_disabled", message: "This preview deployment cannot change school records." },
    };
    const res = await post("raw-token-value-123456", { answers: [] });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("preview_writes_disabled");
    expect(h.emails).toEqual([]);
  });
});

describe("change request token hashing", () => {
  it("is what the public route uses so a raw token is never stored", () => {
    const hash = hashChangeRequestToken("raw-token-value-123456");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("raw-token");
  });
});
