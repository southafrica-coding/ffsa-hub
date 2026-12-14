import { describe, expect, it, vi } from "vitest";
import {
  dailySendCapTooHigh,
  normalizeDailySendCap,
  orderRecipientsByEngagement,
  planCampaignSend,
  sastDayRange,
  type EngagementSignal,
} from "@/services/campaign-pace";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-06-15T12:00:00Z");

function person(id: string) {
  return { contact_id: id, email: `${id}@example.com` };
}

describe("normalizeDailySendCap", () => {
  it("treats blank and non-positive values as no cap", () => {
    expect(normalizeDailySendCap(null)).toBeNull();
    expect(normalizeDailySendCap(undefined)).toBeNull();
    expect(normalizeDailySendCap("")).toBeNull();
    expect(normalizeDailySendCap(0)).toBeNull();
    expect(normalizeDailySendCap(-3)).toBeNull();
    expect(normalizeDailySendCap(1.5)).toBeNull();
    expect(normalizeDailySendCap(40)).toBe(40);
    expect(normalizeDailySendCap("25")).toBe(25);
    expect(normalizeDailySendCap(100_000)).toBe(100_000);
    expect(dailySendCapTooHigh(100_001)).toBe(true);
    expect(dailySendCapTooHigh(100_000)).toBe(false);
    expect(dailySendCapTooHigh(null)).toBe(false);
  });
});

describe("sastDayRange", () => {
  it("uses Johannesburg midnight, including just before and after it", () => {
    const before = sastDayRange(new Date("2026-06-15T21:30:00Z"));
    expect(before.start.toISOString()).toBe("2026-06-14T22:00:00.000Z");
    expect(before.end.toISOString()).toBe("2026-06-15T22:00:00.000Z");
    const after = sastDayRange(new Date("2026-06-15T22:30:00Z"));
    expect(after.start.toISOString()).toBe("2026-06-15T22:00:00.000Z");
    expect(after.end.toISOString()).toBe("2026-06-16T22:00:00.000Z");
  });
});

describe("orderRecipientsByEngagement", () => {
  it("puts recent delivery or Hub activity first and never-emailed last", () => {
    const signals = new Map<string, EngagementSignal>([
      [
        "recent-mail",
        {
          lastDeliveredAt: new Date(now.getTime() - 2 * DAY).toISOString(),
          lastInteractionAt: null,
          everEmailed: true,
        },
      ],
      [
        "older-mail",
        {
          lastDeliveredAt: new Date(now.getTime() - 10 * DAY).toISOString(),
          lastInteractionAt: null,
          everEmailed: true,
        },
      ],
      [
        "hub",
        {
          lastDeliveredAt: null,
          lastInteractionAt: new Date(now.getTime() - 1 * DAY).toISOString(),
          everEmailed: false,
        },
      ],
      [
        "stale",
        {
          lastDeliveredAt: new Date(now.getTime() - 200 * DAY).toISOString(),
          lastInteractionAt: new Date(now.getTime() - 200 * DAY).toISOString(),
          everEmailed: true,
        },
      ],
      ["cold-b", { lastDeliveredAt: null, lastInteractionAt: null, everEmailed: false }],
      ["cold-a", { lastDeliveredAt: null, lastInteractionAt: null, everEmailed: false }],
    ]);
    const ordered = orderRecipientsByEngagement(
      ["cold-b", "stale", "older-mail", "cold-a", "recent-mail", "hub"].map(person),
      signals,
      now.getTime()
    ).map((p) => p.contact_id);
    expect(ordered).toEqual(["hub", "recent-mail", "older-mail", "stale", "cold-a", "cold-b"]);
  });
});

describe("planCampaignSend", () => {
  it("refuses a cap above 100000 instead of sending with no cap", async () => {
    const from = vi.fn(() => {
      throw new Error("no query");
    });
    const plan = await planCampaignSend({ from }, {
      campaignId: "cmp",
      pending: [person("a"), person("b")],
      maxRecipients: 100,
      dailySendCap: 100_001,
      now,
    });
    expect(plan.error).toMatch(/100000/);
    expect(plan.toSend).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it("does not reorder or query when no cap is set", async () => {
    const from = vi.fn(() => {
      throw new Error("no query");
    });
    const pending = [person("b"), person("a")];
    const plan = await planCampaignSend({ from }, {
      campaignId: "cmp",
      pending,
      maxRecipients: 1,
      dailySendCap: null,
      now,
    });
    expect(plan.toSend.map((p) => p.contact_id)).toEqual(["b"]);
    expect(plan.held).toBe(false);
    expect(plan.dailyCap).toBeNull();
    expect(from).not.toHaveBeenCalled();
  });

  it("holds the run when today's cap is already full", async () => {
    const supabase = fakeSupabase({ sentToday: 10, contacts: [], sends: [] });
    const plan = await planCampaignSend(supabase, {
      campaignId: "cmp",
      pending: [person("a")],
      maxRecipients: 100,
      dailySendCap: 10,
      now,
    });
    expect(plan.held).toBe(true);
    expect(plan.toSend).toEqual([]);
    expect(plan.sentToday).toBe(10);
  });

  it("slices the engaged order to the remaining room", async () => {
    const supabase = fakeSupabase({
      sentToday: 1,
      contacts: [{ id: "cold", last_interaction_at: null }, { id: "hub", last_interaction_at: now.toISOString() }],
      sends: [],
    });
    const plan = await planCampaignSend(supabase, {
      campaignId: "cmp",
      pending: [person("cold"), person("hub")],
      maxRecipients: 100,
      dailySendCap: 2,
      now,
    });
    expect(plan.toSend.map((p) => p.contact_id)).toEqual(["hub"]);
    expect(plan.held).toBe(false);
  });
});

function fakeSupabase(seed: {
  sentToday: number;
  contacts: { id: string; last_interaction_at: string | null }[];
  sends: { contact_id: string; delivered_at: string | null; sent_at: string | null }[];
}) {
  return {
    from(table: string) {
      const query: { head?: boolean; count?: string } = {};
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      for (const method of ["select", "eq", "gte", "lt", "in", "order", "range"]) {
        builder[method] = (...args: unknown[]) => {
          if (method === "select" && args[1] && typeof args[1] === "object") {
            query.head = (args[1] as { head?: boolean }).head;
            query.count = (args[1] as { count?: string }).count;
          }
          return chain();
        };
      }
      builder.then = (resolve: (v: unknown) => unknown) => {
        if (table === "campaign_recipients" && query.head) {
          return Promise.resolve({ count: seed.sentToday, error: null, data: null }).then(resolve);
        }
        if (table === "contacts") {
          return Promise.resolve({ data: seed.contacts, error: null }).then(resolve);
        }
        if (table === "campaign_recipients") {
          return Promise.resolve({ data: seed.sends, error: null }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return builder;
    },
  };
}
