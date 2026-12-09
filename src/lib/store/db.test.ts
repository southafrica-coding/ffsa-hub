import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { tryStoreAdminClient } from "./db";

afterEach(() => vi.unstubAllEnvs());

describe("tryStoreAdminClient", () => {
  it("returns undefined, not a throw, when the service role is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(tryStoreAdminClient()).toBeUndefined();
  });

  it("returns a client when configured", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:9");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fake");
    expect(tryStoreAdminClient()).toBeDefined();
  });
});
