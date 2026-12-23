import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/lms/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/lms/auth")>("@/lib/lms/auth");
  return { ...actual, authorizeLmsGrader: vi.fn() };
});
vi.mock("@/lib/lms/notifications", () => ({ runDueDateReminders: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ admin: true }) }));
let preview = false;
vi.mock("@/lib/preview-writes", () => ({
  previewWriteRefusal: () =>
    preview ? { status: 403, body: { error: "preview_writes_disabled", message: "no" } } : null,
}));

import { authorizeLmsGrader } from "@/lib/lms/auth";
import { runDueDateReminders } from "@/lib/lms/notifications";
import { POST } from "./route";
import { GET as cronGET } from "@/app/api/cron/lms-due-reminders/route";

const mockedAuth = vi.mocked(authorizeLmsGrader);
const mockedRun = vi.mocked(runDueDateReminders);

const summary = {
  evaluated: 0, dueSoon: 0, recipients: 0, skippedMuted: 0, skippedDuplicate: 0,
  inApp: 0, slack: 0, email: 0, dryRun: true,
};

function post(body: unknown) {
  return new NextRequest("http://localhost/api/lms/notifications/due-reminders", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("due reminders routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    preview = false;
    mockedRun.mockResolvedValue(summary as never);
    process.env.CRON_SECRET = "test-cron-secret";
  });

  it("manual: 403 for program-scoped graders", async () => {
    mockedAuth.mockResolvedValue({ supabase: {} as never, userId: "u", access: { authorized: true, scope: ["p1"], reasons: [] } });
    expect((await POST(post({}))).status).toBe(403);
  });

  it("manual: defaults to dryRun and passes the admin client", async () => {
    mockedAuth.mockResolvedValue({ supabase: {} as never, userId: "u", access: { authorized: true, scope: "all", reasons: [] } });
    expect((await POST(post({}))).status).toBe(200);
    expect(mockedRun).toHaveBeenCalledWith({ windowHours: 24 }, { admin: { admin: true }, dryRun: true });
  });

  it("manual: refuses a non-dry run on preview", async () => {
    preview = true;
    mockedAuth.mockResolvedValue({ supabase: {} as never, userId: "u", access: { authorized: true, scope: "all", reasons: [] } });
    expect((await POST(post({ dryRun: false }))).status).toBe(403);
    expect(mockedRun).not.toHaveBeenCalled();
  });

  it("manual: 401 when signed out", async () => {
    mockedAuth.mockResolvedValue({ response: NextResponse.json({}, { status: 401 }) });
    expect((await POST(post({}))).status).toBe(401);
  });

  it("cron: 401 without the secret, 200 with it, refused on preview", async () => {
    const url = "http://localhost/api/cron/lms-due-reminders";
    expect((await cronGET(new Request(url))).status).toBe(401);
    const ok = await cronGET(new Request(url, { headers: { authorization: "Bearer test-cron-secret" } }));
    expect(ok.status).toBe(200);
    expect(mockedRun).toHaveBeenCalledWith({ windowHours: 24 }, { admin: { admin: true }, dryRun: false });
    preview = true;
    expect((await cronGET(new Request(url, { headers: { authorization: "Bearer test-cron-secret" } }))).status).toBe(403);
  });
});
