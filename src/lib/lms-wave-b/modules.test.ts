import { describe, expect, it, vi } from "vitest";
import { listCourseModules, reorderSiblings, validateAttachmentPayload } from "./modules";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const MOD_1 = "22222222-2222-4222-8222-222222222221";
const MOD_2 = "22222222-2222-4222-8222-222222222222";
const LES_1 = "33333333-3333-4333-8333-333333333331";
const LES_2 = "33333333-3333-4333-8333-333333333332";
const ENROLL_ID = "44444444-4444-4444-8444-444444444444";

describe("lms-wave-b modules & attachments", () => {
  it("validates video_embed and file attachment payloads strictly per mig 544", () => {
    const ytOk = validateAttachmentPayload({
      kind: "video_embed",
      title: "Week 1 Teaching",
      provider: "youtube",
      embedUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      durationSeconds: 320,
    });
    expect(ytOk.ok).toBe(true);

    const ytBadHost = validateAttachmentPayload({
      kind: "video_embed",
      title: "Spoofed",
      provider: "youtube",
      embedUrl: "https://evil.example.com/watch?v=123",
    });
    expect(ytBadHost.ok).toBe(false);

    const httpBad = validateAttachmentPayload({
      kind: "video_embed",
      title: "Insecure",
      provider: "custom",
      embedUrl: "http://video.example.com/1",
    });
    expect(httpBad.ok).toBe(false);

    const fileOk = validateAttachmentPayload({
      kind: "file",
      title: "Study Guide PDF",
      storageBucket: "lms-materials",
      storagePath: "courses/c1/guide.pdf",
      fileName: "guide.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 12000,
    });
    expect(fileOk.ok).toBe(true);

    const fileTraversal = validateAttachmentPayload({
      kind: "file",
      title: "Bad Path",
      storageBucket: "lms-materials",
      storagePath: "../secret.env",
      fileName: "secret.env",
      fileSizeBytes: 100,
    });
    expect(fileTraversal.ok).toBe(false);

    const fileBadBucket = validateAttachmentPayload({
      kind: "file",
      title: "Bad Bucket",
      storageBucket: "private-bucket",
      storagePath: "a/b.pdf",
      fileName: "b.pdf",
      fileSizeBytes: 100,
    });
    expect(fileBadBucket.ok).toBe(false);
  });

  it("computes sequential unlock state for students based on previous module completion", async () => {
    const supabase = {
      from: vi.fn((table: string) => {
        const state: { publishedOnly?: boolean } = {};
        const chain = {
          select: () => chain,
          eq: (col: string, val: unknown) => {
            if (col === "published" && val === true) state.publishedOnly = true;
            return chain;
          },
          in: () => chain,
          order: () => chain,
          range: async () => {
            if (table === "lms_modules") {
              return {
                data: [
                  { id: MOD_1, course_id: COURSE_ID, title: "Mod 1", sort_order: 0, published: true, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
                  { id: MOD_2, course_id: COURSE_ID, title: "Mod 2", sort_order: 1, published: true, created_at: "2026-01-02T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
                ],
                error: null,
              };
            }
            return { data: [], error: null };
          },
          then: (resolve: (v: unknown) => void) => {
            if (table === "lms_lessons") {
              resolve({
                data: [
                  { id: LES_1, module_id: MOD_1, title: "L1", content_type: "rich_text", body: "Hello", link_url: null, sort_order: 0, published: true, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
                  { id: LES_2, module_id: MOD_2, title: "L2", content_type: "rich_text", body: "World", link_url: null, sort_order: 0, published: true, created_at: "2026-01-02T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
                ],
                error: null,
              });
            } else if (table === "lms_lesson_attachments") {
              resolve({ data: [], error: null });
            } else if (table === "lms_lesson_progress") {
              resolve({
                data: [
                  { lesson_id: LES_1, status: "in_progress", progress_pct: 50, last_position_seconds: 12, completed_at: null },
                ],
                error: null,
              });
            }
          },
        };
        return chain;
      }),
    };

    const res = await listCourseModules(supabase, COURSE_ID, {
      isStaff: false,
      enrollmentId: ENROLL_ID,
    });
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.data.modules).toHaveLength(2);
      expect(res.data.modules[0].unlockState).toEqual({
        unlocked: true,
        reason: "first_module",
        prerequisiteModuleId: null,
      });
      expect(res.data.modules[1].unlockState).toEqual({
        unlocked: false,
        reason: "previous_incomplete",
        prerequisiteModuleId: MOD_1,
      });
    }
  });

  it("rejects stale or duplicate IDs during sibling reorder", async () => {
    const supabase = {
      from: vi.fn(() => ({
        select: () => ({
          eq: async () => ({ data: [{ id: MOD_1 }, { id: MOD_2 }], error: null }),
        }),
      })),
    };

    const dup = await reorderSiblings(supabase, "lms_modules", "course_id", COURSE_ID, [MOD_1, MOD_1]);
    expect(dup.status).toBe("bad_request");

    const missing = await reorderSiblings(supabase, "lms_modules", "course_id", COURSE_ID, [MOD_1]);
    expect(missing.status).toBe("bad_request");
  });
});
