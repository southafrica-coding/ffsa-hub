// Approving a draft approves the version the legal officer read: if it
// changed after she opened it, nothing is rendered, filed or approved.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const READ_AT = "2026-11-30T10:00:00.000000+00:00";
const h = vi.hoisted(() => ({ renders: 0, uploads: 0, updates: [] as unknown[] }));

vi.mock("@/lib/legal/api", async (orig) => {
  const real = await orig<typeof import("@/lib/legal/api")>();
  return {
    ...real,
    legalGate: async () => ({
      supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) },
      userId: "u1",
      error: null,
    }),
  };
});
vi.mock("@/lib/legal/draft-pdf", () => ({
  renderDraftPdf: async () => (h.renders++, Buffer.from("%PDF")),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ upload: async () => (h.uploads++, { error: null }), remove: async () => ({}) }) },
  }),
}));
vi.mock("@/services/legal-documents", () => ({
  LEGAL_BUCKET: "legal-documents",
  legalFilePath: (f: string, id: string, ext: string) => `${f}/${id}.${ext}`,
  getLegalDraft: async () => ({
    data: { id: "d1", status: "awaiting_approval", folder_id: "f1", document_id: null, title: "Letter", kind: "letter", body: "Dear Sir", fields: [], updated_at: READ_AT },
    error: null,
  }),
  isLegalOwner: async () => ({ data: true }),
  createLegalFile: async () => ({ error: null }),
  deleteLegalFile: async () => ({ error: null }),
  updateLegalDraft: async (...args: unknown[]) => {
    h.updates.push(args);
    return { data: { id: "d1", status: "approved" }, error: null };
  },
}));

import { POST } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const call = (body: unknown) =>
  POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: ID }) });

beforeEach(() => {
  h.renders = 0;
  h.uploads = 0;
  h.updates = [];
});

describe("POST /api/legal/drafts/[id]/approve", () => {
  it("needs the version that was read", async () => {
    const res = await call({});
    expect(res.status).toBe(400);
    expect(h.renders).toBe(0);
  });

  it("refuses when the draft changed after it was opened", async () => {
    const res = (await call({ updated_at: "2026-11-30T10:05:00.000000+00:00" })) as NextResponse;
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/changed after you opened it/);
    expect(h.renders + h.uploads + h.updates.length).toBe(0);
  });

  it("approves only that version", async () => {
    const res = await call({ updated_at: READ_AT });
    expect(res.status).toBe(200);
    expect(h.updates).toHaveLength(1);
    expect(h.updates[0]).toEqual([expect.anything(), ID, expect.objectContaining({ status: "approved" }), { expectedUpdatedAt: READ_AT }]);
  });
});
