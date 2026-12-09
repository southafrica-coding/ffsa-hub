import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./flags", async (orig) => ({ ...(await orig<typeof import("./flags")>()), PCO_MATCH_ENABLED: true }));

import { livePcoSearchPort } from "./pco-client";
import { sharedLimiter } from "./pco-services";
import { PcoUnavailableError } from "./match-pco";

describe("livePcoSearchPort", () => {
  beforeEach(() => {
    vi.stubEnv("PCO_APP_ID", "test-app");
    vi.stubEnv("PCO_SECRET", "test-secret");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("takes from the shared PCO limiter before each People search", async () => {
    const take = vi.spyOn(sharedLimiter, "take").mockResolvedValue();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const port = livePcoSearchPort()!;
    await port.searchByEmail("someone@example.org");
    await port.searchByPhoneE164("+27000000001");
    expect(take).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails as unavailable without calling PCO when the limiter refuses", async () => {
    vi.spyOn(sharedLimiter, "take").mockRejectedValue(new Error("limit"));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const err = await livePcoSearchPort()!.searchByEmail("someone@example.org").catch((e) => e);
    expect(err).toBeInstanceOf(PcoUnavailableError);
    expect((err as PcoUnavailableError).status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
