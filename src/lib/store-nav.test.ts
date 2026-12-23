/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText, isStoreEntryActive, storeShareUrl } from "./store-nav";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("isStoreEntryActive", () => {
  it("is active on the public store only", () => {
    expect(isStoreEntryActive("/store")).toBe(true);
    expect(isStoreEntryActive("/store/")).toBe(true);
  });

  it("is not active on the staff side or other store pages", () => {
    expect(isStoreEntryActive("/store/admin")).toBe(false);
    expect(isStoreEntryActive("/store/admin/orders")).toBe(false);
    expect(isStoreEntryActive("/store/p/some-book")).toBe(false);
    expect(isStoreEntryActive("/storefront")).toBe(false);
    expect(isStoreEntryActive("/dashboard")).toBe(false);
    expect(isStoreEntryActive(null)).toBe(false);
  });
});

describe("storeShareUrl", () => {
  it("is absolute and falls back to the canonical origin", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(storeShareUrl()).toBe("https://www.ffsahub.com/store");
  });

  it("follows the configured public site URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://hub.example.org/");
    expect(storeShareUrl()).toBe("https://hub.example.org/store");
  });
});

describe("copyText", () => {
  it("copies with the async clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    await expect(copyText("https://x/store", { writeText })).resolves.toBe("copied");
    expect(writeText).toHaveBeenCalledWith("https://x/store");
  });

  it("falls back to execCommand when the clipboard is missing", async () => {
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    await expect(copyText("https://x/store", null)).resolves.toBe("copied");
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("falls back to execCommand when the clipboard rejects", async () => {
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    await expect(copyText("https://x/store", { writeText })).resolves.toBe("copied");
  });

  it("asks for a manual copy when nothing works", async () => {
    Object.defineProperty(document, "execCommand", { value: () => false, configurable: true });
    await expect(copyText("https://x/store", null)).resolves.toBe("manual");
  });
});
