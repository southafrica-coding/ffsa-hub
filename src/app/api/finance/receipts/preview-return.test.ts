import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const { mockOpenFinance, mockOpenDepartment, adminHolder } = vi.hoisted(() => ({
  mockOpenFinance: vi.fn(),
  mockOpenDepartment: vi.fn(),
  adminHolder: { admin: null as unknown },
}));
vi.mock("@/lib/finance/receipts-access", () => ({
  openFinance: mockOpenFinance,
  isFinanceOpen: (r: Record<string, unknown>) => !("response" in r),
}));
vi.mock("@/lib/departments/internal/open", () => ({
  openDepartment: mockOpenDepartment,
  isOpened: (r: Record<string, unknown>) => !("response" in r),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminHolder.admin }));

import { GET as financeFileUrl } from "./[id]/file-url/route";
import { POST as financeReturn } from "./[id]/return/route";
import { GET as deptFileUrl } from "@/app/api/departments/[slug]/receipts/[id]/file-url/route";

const RID = "33333333-3333-4333-8333-333333333333";
const DEPT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
type Call = { table: string; op: string; payload?: unknown; filters: Array<[string, unknown]> };

function fakeAdmin(row: Record<string, unknown> | null, opts: { loadError?: unknown; updateReturnsEmpty?: boolean; signedError?: unknown } = {}) {
  const calls: Call[] = [];
  const signed: Array<[string, number]> = [];
  const current = row ? { ...row } : null;
  const admin = {
    calls,
    signed,
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, ttl: number) => {
          signed.push([path, ttl]);
          if (opts.signedError) return { data: null, error: opts.signedError };
          return { data: { signedUrl: "https://storage.test/" + bucket + "/" + path + "?token=t" }, error: null };
        },
      }),
    },
    from(table: string) {
      const call: Call = { table, op: "select", filters: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      for (const m of ["select", "in", "order", "limit", "neq"]) chain[m] = self;
      chain.eq = (c: string, v: unknown) => { call.filters.push([c, v]); return chain; };
      chain.update = (p: unknown) => { call.op = "update"; call.payload = p; return chain; };
      chain.insert = (p: unknown) => { call.op = "insert"; call.payload = p; return chain; };
      const matches = () => {
        if (!current || table !== "department_receipts") return null;
        for (const [c, v] of call.filters) if ((current as Record<string, unknown>)[c] !== v) return null;
        return current;
      };
      const run = () => {
        if (table === "department_receipts" && opts.loadError && call.op === "select") return { data: null, error: opts.loadError };
        if (call.op === "update") {
          const m = matches();
          if (!m || opts.updateReturnsEmpty) return { data: [], error: null };
          Object.assign(m, call.payload as object);
          return { data: [m], error: null };
        }
        if (call.op === "insert") return { data: null, error: null };
        const m = matches();
        return { data: m ? [m] : [], error: null };
      };
      chain.maybeSingle = async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; };
      chain.then = (resolve: (v: unknown) => void) => resolve(run());
      return chain;
    },
  };
  return admin;
}

const receipt = (extra: Record<string, unknown> = {}) => ({
  id: RID, department_id: DEPT, submitted_by: "member-1", amount_cents: 5000, currency: "ZAR", merchant: "Engen", receipt_date: "2026-12-20",
  storage_path: DEPT + "/member-1/abc-fuel-slip.pdf", category: "general", status: "submitted", payment_method: "base_card",
  reviewed_by: null, reviewed_at: null, decision_note: null, ocr_status: "done", source_channel: "hub", ...extra,
});

const finance = (userId: string, staff: boolean, reader: boolean) => ({ supabase: {}, userId, isFinanceStaff: staff, isFinanceReader: reader });
const denied = (status: number) => ({ response: NextResponse.json({ error: "no" }, { status }) });

function openDept(admin: unknown, userId: string, access: Record<string, boolean>) {
  return { userId, department: { id: DEPT, slug: "prayer-worship", name: "P&W" }, access, admin, supabase: {} };
}
const deptParams = (id = RID) => ({ params: Promise.resolve({ slug: "prayer-worship", id }) });
const idParams = (id = RID) => ({ params: Promise.resolve({ id }) });
const get = () => new Request("http://localhost/x");
const post = (body: unknown) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) });

describe("GET /api/finance/receipts/[id]/file-url", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 401 when not signed in", async () => {
    mockOpenFinance.mockResolvedValue(denied(401));
    expect((await financeFileUrl(get(), idParams())).status).toBe(401);
  });

  it("returns 403 for non-finance users", async () => {
    mockOpenFinance.mockResolvedValue(denied(403));
    expect((await financeFileUrl(get(), idParams())).status).toBe(403);
  });

  it("returns 400 for an invalid id", async () => {
    mockOpenFinance.mockResolvedValue(finance("coreen", true, true));
    adminHolder.admin = fakeAdmin(receipt());
    expect((await financeFileUrl(get(), idParams("nope"))).status).toBe(400);
  });

  it("gives read-only finance.view a 60s signed URL with mime type and file name", async () => {
    mockOpenFinance.mockResolvedValue(finance("viewer", false, true));
    const admin = fakeAdmin(receipt());
    adminHolder.admin = admin;
    const res = await financeFileUrl(get(), idParams());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ mimeType: "application/pdf", fileName: "abc-fuel-slip.pdf", expiresInSeconds: 60 });
    expect(body.url).toContain("department-receipts");
    expect(admin.signed).toEqual([[DEPT + "/member-1/abc-fuel-slip.pdf", 60]]);
    expect(mockOpenFinance).toHaveBeenCalledWith("read");
  });

  it("returns 404 when the receipt is missing, has no file, or has an unsafe path", async () => {
    mockOpenFinance.mockResolvedValue(finance("coreen", true, true));
    adminHolder.admin = fakeAdmin(null);
    expect((await financeFileUrl(get(), idParams())).status).toBe(404);
    adminHolder.admin = fakeAdmin(receipt({ storage_path: null }));
    expect((await financeFileUrl(get(), idParams())).status).toBe(404);
    adminHolder.admin = fakeAdmin(receipt({ storage_path: "../secret.pdf" }));
    expect((await financeFileUrl(get(), idParams())).status).toBe(404);
  });

  it("returns 503 when the receipts table is missing", async () => {
    mockOpenFinance.mockResolvedValue(finance("coreen", true, true));
    adminHolder.admin = fakeAdmin(null, { loadError: { code: "42P01" } });
    expect((await financeFileUrl(get(), idParams())).status).toBe(503);
  });
});

describe("GET /api/departments/[slug]/receipts/[id]/file-url", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOpenFinance.mockResolvedValue(denied(403));
  });

  it("propagates department access denials", async () => {
    mockOpenDepartment.mockResolvedValue({ response: NextResponse.json({}, { status: 404 }) });
    expect((await deptFileUrl(get(), deptParams())).status).toBe(404);
  });

  it("returns 400 for an invalid id", async () => {
    const admin = fakeAdmin(receipt());
    mockOpenDepartment.mockResolvedValue(openDept(admin, "member-1", { canEditBudget: false }));
    expect((await deptFileUrl(get(), deptParams("bad"))).status).toBe(400);
  });

  it("lets the submitter preview their own receipt (image)", async () => {
    const admin = fakeAdmin(receipt({ storage_path: DEPT + "/member-1/x-photo.jpg" }));
    mockOpenDepartment.mockResolvedValue(openDept(admin, "member-1", { canEditBudget: false }));
    const res = await deptFileUrl(get(), deptParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ mimeType: "image/jpeg", fileName: "x-photo.jpg", expiresInSeconds: 60 });
  });

  it("forbids a plain member from previewing someone else's receipt", async () => {
    const admin = fakeAdmin(receipt());
    mockOpenDepartment.mockResolvedValue(openDept(admin, "member-2", { canEditBudget: false }));
    expect((await deptFileUrl(get(), deptParams())).status).toBe(403);
    expect(admin.signed).toHaveLength(0);
  });

  it("lets a department leader preview any receipt in the department", async () => {
    mockOpenDepartment.mockResolvedValue(openDept(fakeAdmin(receipt()), "leader-1", { canEditBudget: true }));
    expect((await deptFileUrl(get(), deptParams())).status).toBe(200);
  });

  it("lets read-only finance preview a department receipt", async () => {
    mockOpenFinance.mockResolvedValue(finance("viewer", false, true));
    mockOpenDepartment.mockResolvedValue(openDept(fakeAdmin(receipt()), "viewer", { canEditBudget: false }));
    expect((await deptFileUrl(get(), deptParams())).status).toBe(200);
  });

  it("returns 404 for a receipt in another department and scopes the query to the department", async () => {
    const admin = fakeAdmin(receipt({ department_id: "other-dept" }));
    mockOpenDepartment.mockResolvedValue(openDept(admin, "leader-1", { canEditBudget: true }));
    expect((await deptFileUrl(get(), deptParams())).status).toBe(404);
    expect(admin.calls[0].filters).toContainEqual(["department_id", DEPT]);
  });

  it("returns 404 when the receipt has no stored file", async () => {
    mockOpenDepartment.mockResolvedValue(openDept(fakeAdmin(receipt({ storage_path: null })), "member-1", {}));
    expect((await deptFileUrl(get(), deptParams())).status).toBe(404);
  });
});

describe("POST /api/finance/receipts/[id]/return", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOpenFinance.mockResolvedValue(finance("coreen", true, true));
  });

  it("returns 401 when signed out and 403 for read-only finance.view", async () => {
    mockOpenFinance.mockResolvedValue(denied(401));
    expect((await financeReturn(post({ action: "reject", reason: "x" }), idParams())).status).toBe(401);
    mockOpenFinance.mockResolvedValue(denied(403));
    expect((await financeReturn(post({ action: "reject", reason: "x" }), idParams())).status).toBe(403);
    expect(mockOpenFinance).toHaveBeenCalledWith("write");
  });

  it("validates id, action and reason", async () => {
    adminHolder.admin = fakeAdmin(receipt());
    expect((await financeReturn(post({ action: "reject", reason: "x" }), idParams("bad"))).status).toBe(400);
    expect((await financeReturn(post({ action: "approve", reason: "x" }), idParams())).status).toBe(400);
    expect((await financeReturn(post({ action: "reject" }), idParams())).status).toBe(400);
    expect((await financeReturn(post({ action: "reject", reason: "   " }), idParams())).status).toBe(400);
    expect((await financeReturn(post({ action: "needs_info", reason: "a".repeat(501) }), idParams())).status).toBe(400);
  });

  it("returns 404 when the receipt does not exist", async () => {
    adminHolder.admin = fakeAdmin(null);
    expect((await financeReturn(post({ action: "reject", reason: "Blurry" }), idParams())).status).toBe(404);
  });

  for (const status of ["needs_info", "approved", "synced_xero", "rejected"]) {
    it("returns 409 when the receipt is " + status, async () => {
      const admin = fakeAdmin(receipt({ status }));
      adminHolder.admin = admin;
      expect((await financeReturn(post({ action: "needs_info", reason: "Fix amount" }), idParams())).status).toBe(409);
      expect(admin.calls.some((c) => c.op === "update")).toBe(false);
    });
  }

  it("returns 409 when the status changed during the update", async () => {
    adminHolder.admin = fakeAdmin(receipt(), { updateReturnsEmpty: true });
    expect((await financeReturn(post({ action: "reject", reason: "Duplicate" }), idParams())).status).toBe(409);
  });

  it("blocks finance from returning their own receipt", async () => {
    adminHolder.admin = fakeAdmin(receipt({ submitted_by: "coreen" }));
    expect((await financeReturn(post({ action: "reject", reason: "Mine" }), idParams())).status).toBe(403);
  });

  it("sends a submitted receipt back as needs_info with the reason in decision_note and audits needs_info_requested", async () => {
    const admin = fakeAdmin(receipt());
    adminHolder.admin = admin;
    const res = await financeReturn(post({ action: "needs_info", reason: "  Please add the amount  " }), idParams());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ action: "needs_info", reason: "Please add the amount" });
    expect(body.receipt).toMatchObject({ status: "needs_info", decisionNote: "Please add the amount", reviewedBy: "coreen" });
    const upd = admin.calls.find((c) => c.op === "update")!;
    expect(upd.payload).toMatchObject({ status: "needs_info", decision_note: "Please add the amount", reviewed_by: "coreen" });
    expect(upd.filters).toContainEqual(["status", "submitted"]);
    const audit = admin.calls.find((c) => c.table === "department_receipt_audit_log" && c.op === "insert")!;
    expect(audit.payload).toMatchObject({ receipt_id: RID, actor_user_id: "coreen", action: "needs_info_requested", changes_json: { reason: "Please add the amount" } });
  });

  it("rejects a submitted receipt and audits rejected", async () => {
    const admin = fakeAdmin(receipt());
    adminHolder.admin = admin;
    const res = await financeReturn(post({ action: "reject", reason: "Not a ministry expense" }), idParams());
    expect(res.status).toBe(200);
    expect((await res.json()).receipt.status).toBe("rejected");
    const audit = admin.calls.find((c) => c.table === "department_receipt_audit_log" && c.op === "insert")!;
    expect(audit.payload).toMatchObject({ action: "rejected" });
  });
});

// ── PR #912 M1: storage_path ownership before signing ──────────────────────
describe("file-url routes only sign paths the receipt owns (545 v2 dept_receipt_storage_path_owned)", () => {
  const OTHER_DEPT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  beforeEach(() => {
    vi.clearAllMocks();
    mockOpenFinance.mockResolvedValue(finance("coreen", true, true));
  });

  const cases: Array<{ name: string; extra: Record<string, unknown>; status: number }> = [
    { name: "cross-department path", extra: { storage_path: OTHER_DEPT + "/member-1/f.jpg" }, status: 404 },
    { name: "cross-submitter path", extra: { storage_path: DEPT + "/member-2/f.jpg" }, status: 404 },
    { name: "another user's personal-prefix path", extra: { storage_path: "member-2/personal.jpg" }, status: 404 },
    { name: "Hub prefix <dept>/<submitter>/", extra: { storage_path: DEPT + "/member-1/f.jpg" }, status: 200 },
    { name: "Hub prefix <submitter>/", extra: { storage_path: "member-1/f.jpg" }, status: 200 },
    { name: "Slack prefix slack/<dept>/ on a slack receipt", extra: { source_channel: "slack", storage_path: "slack/" + DEPT + "/F1-f.jpg" }, status: 200 },
    { name: "Slack prefix <dept>/ on a slack receipt", extra: { source_channel: "slack", storage_path: DEPT + "/F1-f.jpg" }, status: 200 },
    { name: "Slack prefix slack/<dept>/ on a hub receipt", extra: { source_channel: "hub", storage_path: "slack/" + DEPT + "/F1-f.jpg" }, status: 404 },
    { name: "Slack prefix of another department", extra: { source_channel: "slack", storage_path: "slack/" + OTHER_DEPT + "/F1-f.jpg" }, status: 404 },
  ];

  for (const c of cases) {
    it("finance route: " + c.name + " -> " + c.status, async () => {
      const admin = fakeAdmin(receipt(c.extra));
      adminHolder.admin = admin;
      const res = await financeFileUrl(get(), idParams());
      expect(res.status).toBe(c.status);
      expect(admin.signed).toHaveLength(c.status === 200 ? 1 : 0);
    });

    it("department route: " + c.name + " -> " + c.status, async () => {
      const admin = fakeAdmin(receipt(c.extra));
      mockOpenDepartment.mockResolvedValue(openDept(admin, "leader-1", { canEditBudget: true }));
      const res = await deptFileUrl(get(), deptParams());
      expect(res.status).toBe(c.status);
      expect(admin.signed).toHaveLength(c.status === 200 ? 1 : 0);
    });
  }

  it("department route: the submitter cannot get a signed URL for another department's file", async () => {
    const admin = fakeAdmin(receipt({ storage_path: OTHER_DEPT + "/finance-user/f.jpg" }));
    mockOpenDepartment.mockResolvedValue(openDept(admin, "member-1", { canEditBudget: false }));
    expect((await deptFileUrl(get(), deptParams())).status).toBe(404);
    expect(admin.signed).toHaveLength(0);
  });
});
