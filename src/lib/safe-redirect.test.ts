import { describe, expect, it } from "vitest";
import { SAFE_REDIRECT_MAX_LENGTH, safeRedirect } from "./safe-redirect";

describe("safeRedirect", () => {
  it.each([
    "@evil.com",
    "//evil.com",
    "/\\evil.com",
    "https://evil.com",
    "/%09/evil.com",
    "%09",
    "%0a",
    "%0d",
    "/%0a/evil.com",
    "/%2F%2Fevil.com",
    "%2F%2Fevil.com",
    "/%252F%252Fevil.com",
    "javascript:alert(1)",
  ])("rejects %j", (value) => {
    expect(safeRedirect(value)).toBeNull();
  });

  it("rejects an array value", () => {
    expect(safeRedirect(["/profile"])).toBeNull();
  });

  it("rejects null and undefined", () => {
    expect(safeRedirect(null)).toBeNull();
    expect(safeRedirect(undefined)).toBeNull();
  });

  it("keeps an internal path and its query", () => {
    expect(safeRedirect("/profile?tab=x")).toBe("/profile?tab=x");
  });

  it("keeps a hash", () => {
    expect(safeRedirect("/profile#a")).toBe("/profile#a");
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "https://evil.com",
    "%2F%2Fevil.com",
    "%2f%2fevil.com",
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,x",
    "/%5Cevil.com",
    "/%2F%2Fevil.com?x=1",
    "/%252F%252Fevil.com",
    "/.//evil.com",
    "/%2e//evil.com",
    "/\t/evil.com",
    "///evil.com",
    "\\\\evil.com",
    "/ok?next=https://evil.com&x=\\",
    "",
    " /ok",
    "/ok ",
  ])("open-redirect payload %j is rejected", (value) => {
    expect(safeRedirect(value)).toBeNull();
  });

  it("keeps a query as it was given (single-encoded), not the decoded form", () => {
    expect(safeRedirect("/missio/sundays/volunteers?tab=feedback")).toBe("/missio/sundays/volunteers?tab=feedback");
    expect(safeRedirect("/x?q=hello%20world")).toBe("/x?q=hello%20world");
    expect(safeRedirect("/x?a=b%26c=d&e=f%3Dg")).toBe("/x?a=b%26c=d&e=f%3Dg");
    // A hidden "//" anywhere (here a nested URL in the query) is refused on purpose: the caller falls back to its default.
    expect(safeRedirect("/x?u=https%3A%2F%2Fexample.org%2Fa")).toBeNull();
    expect(safeRedirect("/x?u=https%3A%2Fexample.org")).toBe("/x?u=https%3A%2Fexample.org");
    // Whitespace or control characters in the decoded PATH are still refused (only the query may hold them).
    expect(safeRedirect("/a%20b?x=1")).toBeNull();
  });

  it("a malformed escape is rejected, not thrown", () => {
    expect(safeRedirect("/x?q=%E0%A4%A")).toBeNull();
    expect(safeRedirect("/x%zz")).not.toBe("//evil.com");
  });

  it("rejects a value longer than the 2048-character cap and keeps one at the cap", () => {
    const atCap = `/${"a".repeat(SAFE_REDIRECT_MAX_LENGTH - 1)}`;
    const over = `/${"a".repeat(SAFE_REDIRECT_MAX_LENGTH)}`;
    expect(safeRedirect(atCap)).toBe(atCap);
    expect(safeRedirect(over)).toBeNull();
  });
});
