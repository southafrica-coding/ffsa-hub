import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { pcoChurchCenterSignupUrl, pcoInviteSettings } from "./pco-invite";

describe("pco invite settings", () => {
  it("returns a Church Center URL only when it is a real http(s) URL", () => {
    expect(pcoChurchCenterSignupUrl({})).toBe(null);
    expect(pcoChurchCenterSignupUrl({ PCO_CHURCH_CENTER_SIGNUP_URL: "not-a-url" })).toBe(null);
    expect(pcoChurchCenterSignupUrl({ PCO_CHURCH_CENTER_SIGNUP_URL: "https://missio.churchcenter.com/people/signup" })).toBe(
      "https://missio.churchcenter.com/people/signup"
    );
  });

  it("keeps resend off while the invite flag is off", () => {
    expect(pcoInviteSettings({ PCO_CHURCH_CENTER_SIGNUP_URL: "https://example.com/signup" }).resendEnabled).toBe(false);
    expect(pcoInviteSettings({}).copyUrl).toBe(null);
  });
});
