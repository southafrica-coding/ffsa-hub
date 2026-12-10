import type { Metadata } from "next";
import { DEFAULT_OG_IMAGE } from "@/lib/og/defaults";
import { shareMetadata } from "@/lib/og/share-metadata";
import type { PublicPageLoad } from "./server";

const FALLBACK_DESCRIPTION = "Sign up with Fire & Fragrance South Africa.";

/** Trim to share-card length on a word boundary. */
export function previewDescription(blurb: string | null, max = 200): string {
  const s = (blurb ?? "").replace(/\s+/g, " ").trim();
  if (!s) return FALLBACK_DESCRIPTION;
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[,.;:\s]+$/, "")}…`;
}

/**
 * Branded link preview for /interest/<slug>: title, blurb and cover on Open
 * Graph and Twitter, falling back to the default 1200×630 FFSA card when
 * there is no cover. Closed pages keep their title; unknown ones get a
 * neutral card and stay out of search.
 */
export function interestShareMetadata(load: PublicPageLoad): Metadata {
  if (load.kind === "not_available") {
    return shareMetadata("Interest sign-up", FALLBACK_DESCRIPTION, { robots: { index: false }, openGraph: { type: "website" } });
  }
  if (load.kind === "closed") {
    return shareMetadata(load.title, previewDescription(load.closedMessage), { robots: { index: false }, openGraph: { type: "website" } });
  }
  const p = load.page;
  const title = p.title;
  const description = previewDescription(p.blurb);
  const cover = p.cover_image_url && /^https:\/\//i.test(p.cover_image_url) ? p.cover_image_url : null;
  const image = cover ? { url: cover, width: 1200, height: 540, alt: title } : DEFAULT_OG_IMAGE;
  return {
    title,
    description,
    openGraph: { type: "website", title, description, url: `/interest/${encodeURIComponent(p.slug)}`, siteName: "Fire & Fragrance South Africa", images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
