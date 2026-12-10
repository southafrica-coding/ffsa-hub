import { describe, expect, it, vi } from "vitest";

const upsert = vi.hoisted(() => vi.fn());
vi.mock("@/services/contact-upsert", () => ({ upsertContactWithDedup: upsert }));

import { liftTopicOptOut, supabaseInterestContactOps } from "./data";

// Records every builder call so we can assert the exact query shape.
function recordingClient() {
  const log: unknown[][] = [];
  const builder: Record<string, unknown> = {};
  for (const m of ["delete", "update", "insert", "select", "eq", "not", "in", "is", "or", "limit", "like"]) {
    builder[m] = (...args: unknown[]) => {
      log.push([m, ...args]);
      return builder;
    };
  }
  builder.maybeSingle = async () => ({ data: null, error: null });
  builder.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
  return { log, client: { from: (t: string) => (log.push(["from", t]), builder) } };
}

describe("liftTopicOptOut (topic-only re-subscribe)", () => {
  it("deletes only this label's opt-out, never global rows, never complaint/bounce rows, never touches marketing_status", async () => {
    const { log, client } = recordingClient();
    await liftTopicOptOut(client, "c1", { labelId: "label-topic" });
    expect(log).toEqual([
      ["from", "unsubscribes"],
      ["delete"],
      ["eq", "contact_id", "c1"],
      ["eq", "label_id", "label-topic"],
      ["not", "source", "in", "(complaint,bounce_threshold)"],
    ]);
    expect(log.some((e) => e[0] === "from" && e[1] === "contacts")).toBe(false);
    expect(log.some((e) => e[0] === "is")).toBe(false);
  });
});

describe("promoteInterestPending", () => {
  it("only flips 'pending' contacts the interest flow created", async () => {
    const { log, client } = recordingClient();
    await supabaseInterestContactOps(client).promoteInterestPending("c1");
    expect(log).toEqual([
      ["from", "contacts"],
      ["update", { marketing_status: "subscribed" }],
      ["eq", "id", "c1"],
      ["eq", "marketing_status", "pending"],
      ["like", "source", "interest:%"],
    ]);
  });
});

describe("upsertContact", () => {
  it("matches through upsertContactWithDedup with no label, passing marketing_status for a NEW contact only", async () => {
    upsert.mockResolvedValueOnce({ data: { action: "matched", contactId: "c9", enrichedFields: [] }, error: null });
    const ops = supabaseInterestContactOps({});
    const r = await ops.upsertContact({
      firstName: "T", lastName: "M", email: "t@example.test", phone: null, newMarketingStatus: "pending", source: "interest:x",
    });
    expect(r).toEqual({ contactId: "c9", created: false });
    expect(upsert.mock.calls[0][1]).toMatchObject({
      contact: { marketing_status: "pending", email: "t@example.test" },
      labelId: null,
      addedVia: "interest_page",
    });
  });

  it("throws when dedup queues for review (contact_id is NOT NULL)", async () => {
    upsert.mockResolvedValueOnce({ data: { action: "queued_for_review", reviewId: "r" }, error: null });
    await expect(
      supabaseInterestContactOps({}).upsertContact({
        firstName: "T", lastName: "", email: "t@example.test", phone: null, newMarketingStatus: "subscribed", source: "s",
      })
    ).rejects.toThrow();
  });
});
