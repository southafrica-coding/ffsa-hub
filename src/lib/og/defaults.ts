/** Shared Open Graph defaults for the Hub's public link previews. */

export const OG_SIZE = { width: 1200, height: 630 } as const;

export const DEFAULT_OG_TITLE = "FFSA Hub";

/** Public-facing default. The old "Internal Operations Platform" line
 *  was leaking onto every share that inherited the root metadata. */
export const DEFAULT_OG_DESCRIPTION = "Fire & Fragrance South Africa";

/** The 4000×474 wordmark. It is not a 1200×630 card and must not be
 *  used as og:image anywhere. */
export const FORBIDDEN_OG_IMAGE_PATHS = [
  "/brand/ff-wordmark-black.png",
  "/brand/ff-wordmark-white.png",
  "/brand/ff-wordmark-black@email.png",
  "/brand/ff-wordmark-white@email.png",
] as const;

/** Public, 1200×630 card. Crawlers fetch this path directly — middleware
 *  skips static image extensions, whereas `/opengraph-image` is not a
 *  public route and would 307 to /login. */
export const DEFAULT_OG_IMAGE = {
  url: "/brand/og-default.png",
  width: 1200,
  height: 630,
  alt: "Fire & Fragrance South Africa",
} as const;

/** Canonical public origin. Email and link helpers already fall back
 *  here; metadataBase must not fall back to localhost, or og:image
 *  would be uncrawlable whenever SITE_URL / APP_URL is unset. */
export const CANONICAL_SITE_ORIGIN = "https://www.ffsahub.com";

export function publicSiteUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    CANONICAL_SITE_ORIGIN;
  return raw.replace(/\/+$/, "");
}

/** Absolute URL for the default card, resolved against publicSiteUrl(). */
export function absoluteDefaultOgImageUrl(): string {
  return new URL(DEFAULT_OG_IMAGE.url, `${publicSiteUrl()}/`).href;
}

