import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CANONICAL_SITE_ORIGIN,
  DEFAULT_OG_IMAGE,
  absoluteDefaultOgImageUrl,
  publicSiteUrl,
} from "./defaults";

describe("publicSiteUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("resolves og:image against https://www.ffsahub.com, never localhost, when the site URL env is unset", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(CANONICAL_SITE_ORIGIN).toBe("https://www.ffsahub.com");
    expect(publicSiteUrl()).toBe("https://www.ffsahub.com");
    const og = absoluteDefaultOgImageUrl();
    expect(og).toBe("https://www.ffsahub.com/brand/og-default.png");
    expect(og).toBe(
      new URL(DEFAULT_OG_IMAGE.url, `${CANONICAL_SITE_ORIGIN}/`).href
    );
    expect(og.toLowerCase()).not.toContain("localhost");
    expect(publicSiteUrl().toLowerCase()).not.toContain("localhost");
  });

  it("prefers NEXT_PUBLIC_SITE_URL, then NEXT_PUBLIC_APP_URL, and strips a trailing slash", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://preview.example/");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://ignored.example");
    expect(publicSiteUrl()).toBe("https://preview.example");
    expect(absoluteDefaultOgImageUrl()).toBe(
      "https://preview.example/brand/og-default.png"
    );

    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example");
    expect(publicSiteUrl()).toBe("https://app.example");
  });

  it("ignores a malformed or non-https env and falls back to https://www.ffsahub.com", () => {
    vi.stubEnv("NODE_ENV", "test");
    for (const bad of [
      "not a url",
      "://broken",
      "javascript:alert(1)",
      "ftp://files.example",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ]) {
      vi.stubEnv("NEXT_PUBLIC_SITE_URL", bad);
      vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
      expect(publicSiteUrl(), bad).toBe("https://www.ffsahub.com");
      expect(absoluteDefaultOgImageUrl().toLowerCase()).not.toContain("localhost");
    }
    // A bad SITE_URL must not block a valid APP_URL.
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "not a url");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://preview.example");
    expect(publicSiteUrl()).toBe("https://preview.example");
  });

  it("allows http only in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(publicSiteUrl()).toBe("http://localhost:3000");
  });
});
