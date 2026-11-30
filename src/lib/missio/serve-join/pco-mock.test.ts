import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { pcoMatchMockEnabled } from "./service";

describe("pcoMatchMockEnabled", () => {
  it("is on for local PCO_MATCH_MOCK=1, and off in production even if the flag is set", () => {
    expect(pcoMatchMockEnabled({ PCO_MATCH_MOCK: "1" })).toBe(true);
    expect(pcoMatchMockEnabled({ PCO_MATCH_MOCK: "true", NODE_ENV: "development" })).toBe(true);
    expect(pcoMatchMockEnabled({ PCO_MATCH_MOCK: "1", VERCEL_ENV: "preview" })).toBe(true);
    expect(pcoMatchMockEnabled({ PCO_MATCH_MOCK: "1", NODE_ENV: "production" })).toBe(false);
    expect(pcoMatchMockEnabled({ PCO_MATCH_MOCK: "true", VERCEL_ENV: "production" })).toBe(false);
    expect(pcoMatchMockEnabled({ PCO_MATCH_MOCK: "1", NODE_ENV: "production", VERCEL_ENV: "production" })).toBe(false);
    expect(pcoMatchMockEnabled({ PCO_MATCH_MOCK: "0" })).toBe(false);
    expect(pcoMatchMockEnabled({})).toBe(false);
  });
});
