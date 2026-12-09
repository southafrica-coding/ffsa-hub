// POST /api/vehicles/fleet/ask: off unless switched on, and what it sends to Claude.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedFleetData } from "@/lib/fleet/testing/seed";

const sent: Record<string, unknown>[] = [];
const logged: Record<string, unknown>[] = [];
let canManage = true;

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    beta = {
      messages: {
        create: async (p: Record<string, unknown>) => {
          sent.push(p);
          return { model: p.model, content: [{ type: "text", text: "Two vehicles are due a check today." }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } };
        },
      },
    };
  },
}));
vi.mock("@/lib/fleet/api", async (orig) => ({
  ...(await orig<object>()),
  fleetAuth: async () => ({ ok: true, supabase: {}, user: { id: "u1" }, access: { canView: true, canManage } }),
}));
vi.mock("@/lib/fleet/load", () => ({ loadFleet: async () => ({ F: seedFleetData("2026-11-17"), coordinator: { name: "Pieter" } }) }));
vi.mock("@/lib/rate-limit", () => ({ getRateLimiter: () => ({ hit: async () => ({ allowed: true, remaining: 29, resetAt: new Date() }) }), retryAfterSeconds: () => 1 }));
let budgetError: unknown = null;
vi.mock("@/services/ai-assistant", () => ({
  sumAssistantTokensSince: async () => ({ tokens: 0, error: budgetError }),
  logAssistantQuery: async (_s: unknown, row: Record<string, unknown>) => (logged.push(row), { error: null }),
}));
vi.mock("@/services/fleet", () => ({ getFleetFixes: vi.fn(), getFleetInspections: vi.fn(), getFleetOdometerReadings: vi.fn(), getFleetVisit: vi.fn() }));

import { POST } from "./route";

const ask = (messages: unknown) => POST(new Request("http://x/api/vehicles/fleet/ask", { method: "POST", body: JSON.stringify({ messages }) }));
const env = { ...process.env };

describe("POST /api/vehicles/fleet/ask", () => {
  beforeEach(() => {
    sent.length = 0;
    logged.length = 0;
    canManage = true;
    budgetError = null;
  });
  afterEach(() => {
    process.env = { ...env };
  });

  it("is a 404 while Ask is off, and nothing is sent", async () => {
    delete process.env.FLEET_ASK_ENABLED;
    process.env.ANTHROPIC_API_KEY = "k";
    expect((await ask([{ role: "user", content: "Hi" }])).status).toBe(404);
    process.env.FLEET_ASK_ENABLED = "true";
    delete process.env.ANTHROPIC_API_KEY;
    expect((await ask([{ role: "user", content: "Hi" }])).status).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it("when on: Claude Opus 5.5, low effort, the server-side fallback, and the answer is logged", async () => {
    process.env.FLEET_ASK_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "k";
    const res = await ask([{ role: "user", content: "What do I need to do today?" }]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ answer: "Two vehicles are due a check today.", proposals: [], links: [] });
    expect(sent[0]).toMatchObject({ model: "claude-opus-5-5", output_config: { effort: "low" }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    expect(sent[0]).not.toHaveProperty("tool_choice");
    expect((sent[0].tools as { name: string }[]).map((t) => t.name)).toContain("log_km");
    expect(logged[0]).toMatchObject({ user_id: "u1", page_path: "/bookings/vehicles/fleet#ask", input_tokens: 10, output_tokens: 5 });
  });

  it("viewers aren't offered the tools that change things", async () => {
    process.env.FLEET_ASK_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "k";
    canManage = false;
    await ask([{ role: "user", content: "Hi" }]);
    expect((sent[0].tools as { name: string }[]).map((t) => t.name)).not.toContain("log_km");
  });

  it("fails closed when today's usage can't be read: nothing is sent", async () => {
    process.env.FLEET_ASK_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "k";
    budgetError = { message: "relation does not exist" };
    expect((await ask([{ role: "user", content: "Hi" }])).status).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it("refuses a conversation that doesn't end with a question", async () => {
    process.env.FLEET_ASK_ENABLED = "true";
    process.env.ANTHROPIC_API_KEY = "k";
    expect((await ask([{ role: "assistant", content: "Hi" }])).status).toBe(400);
  });
});
