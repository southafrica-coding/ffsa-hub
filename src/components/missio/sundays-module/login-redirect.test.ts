import { describe, expect, it } from "vitest";
import { isSameSitePath, loginRedirectHref } from "./login-redirect";

function redirectTarget(href: string): string {
  expect(href.startsWith("/login?redirect=")).toBe(true);
  expect(href.startsWith("//")).toBe(false);
  const decoded = decodeURIComponent(href.slice("/login?redirect=".length));
  expect(isSameSitePath(decoded.split("?")[0] ?? decoded)).toBe(true);
  expect(decoded.startsWith("/")).toBe(true);
  expect(decoded.startsWith("//")).toBe(false);
  return decoded;
}

describe("loginRedirectHref", () => {
  it("round-trips a tab query", () => {
    const href = loginRedirectHref("/missio/sundays/volunteers", { tab: "feedback" });
    const target = "/missio/sundays/volunteers?tab=feedback";
    expect(href).toBe(`/login?redirect=${encodeURIComponent(target)}`);
    expect(redirectTarget(href)).toBe(target);
  });

  it("encodes the path and search", () => {
    const href = loginRedirectHref("/missio/sundays/team/abc", { plan: "p 1" });
    const target = redirectTarget(href);
    expect(href).toBe(`/login?redirect=${encodeURIComponent(target)}`);
    expect(href).toContain("%2F");
    expect(href).not.toContain("/missio/sundays/team/abc?");
    expect(target.startsWith("/missio/sundays/team/abc?plan=")).toBe(true);
  });

  it("unwraps array search params and drops empty values", () => {
    expect(redirectTarget(loginRedirectHref("/missio/sundays/volunteers", { tab: ["feedback", "signups"] }))).toBe(
      "/missio/sundays/volunteers?tab=feedback",
    );
    expect(redirectTarget(loginRedirectHref("/missio/sundays/team/1", { plan: ["", "keep"] }))).toBe(
      "/missio/sundays/team/1",
    );
    expect(redirectTarget(loginRedirectHref("/missio/sundays", { tab: "", plan: undefined }))).toBe("/missio/sundays");
    expect(redirectTarget(loginRedirectHref("/missio/sundays/run-sheet"))).toBe("/missio/sundays/run-sheet");
  });

  it("always yields a same-site path starting with a single '/'", () => {
    for (const path of ["//evil.com", "https://evil.test/x", "missio/sundays", "\\/evil", "", "/missio/sundays/feedback"]) {
      const href = loginRedirectHref(path);
      const target = redirectTarget(href);
      expect(href.startsWith("/login?redirect=")).toBe(true);
      expect(target.startsWith("/")).toBe(true);
      expect(target.startsWith("//")).toBe(false);
      expect(isSameSitePath(target.split("?")[0] ?? target)).toBe(true);
    }
  });
});
