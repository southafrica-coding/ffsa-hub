import { describe, expect, it, vi } from "vitest";
import { HULC_CONNECT_SW_SCOPE, HULC_FOLLOW_UP_SW_SCOPE, HULC_SW_URL, isInFollowUpScope, registerHulcServiceWorker } from "./sw";

describe("registerHulcServiceWorker", () => {
  it("skips (null) when service workers aren't supported", async () => {
    expect(await registerHulcServiceWorker(HULC_CONNECT_SW_SCOPE, {})).toBeNull();
    expect(await registerHulcServiceWorker(HULC_CONNECT_SW_SCOPE, undefined)).toBeNull();
    expect(await registerHulcServiceWorker(HULC_CONNECT_SW_SCOPE, { serviceWorker: {} as never })).toBeNull();
  });

  it("registers /hulc-sw.js with the given scope", async () => {
    const registration = { scope: "x" } as unknown as ServiceWorkerRegistration;
    const register = vi.fn(async () => registration);
    expect(await registerHulcServiceWorker(HULC_FOLLOW_UP_SW_SCOPE, { serviceWorker: { register } })).toBe(registration);
    expect(register).toHaveBeenCalledWith(HULC_SW_URL, { scope: "/departments/hulk/follow-up" });
    expect(HULC_SW_URL).toBe("/hulc-sw.js");
  });

  it("never throws when registration fails", async () => {
    const register = vi.fn(async () => {
      throw new Error("SecurityError");
    });
    expect(await registerHulcServiceWorker(HULC_CONNECT_SW_SCOPE, { serviceWorker: { register } })).toBeNull();
  });

  it("the card's scope covers card links; the service scope covers its home and pages", () => {
    expect("/connect/hulc/abc".startsWith(HULC_CONNECT_SW_SCOPE)).toBe(true);
    for (const path of ["/departments/hulk/follow-up", "/departments/hulk/follow-up/nights/n"]) {
      expect(path.startsWith(HULC_FOLLOW_UP_SW_SCOPE)).toBe(true);
      expect(isInFollowUpScope(path)).toBe(true);
    }
    expect("/departments/hulk".startsWith(HULC_FOLLOW_UP_SW_SCOPE)).toBe(false);
  });

  it("isInFollowUpScope never matches a sibling path that only shares the prefix", () => {
    expect(isInFollowUpScope("/departments/hulk/follow-up-anything")).toBe(false);
    expect(isInFollowUpScope("/departments/hulk/follow-upx/team")).toBe(false);
    expect(isInFollowUpScope("/departments/hulk")).toBe(false);
  });
});
