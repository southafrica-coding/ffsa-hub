import type { Metadata } from "next";
import { defaultOgCard } from "@/lib/og/default-card";
import { DEFAULT_OG_IMAGE, absoluteDefaultOgImageUrl } from "@/lib/og/defaults";
import {
  CONNECT_OG_META,
  JOIN_OG_META,
  connectOgCard,
  joinOgCard,
  serveMissioOgCard,
} from "@/lib/og/missio-card";

/** Tab title stays “Connect · Missio”; the card and og:title use the poster line. */
export const CONNECT_DOCUMENT_TITLE = "Connect · Missio";
export const CONNECT_OG_TITLE = "We’re glad you’re here.";

export const JOIN_DOCUMENT_TITLE = "Serve · Missio";
export const JOIN_OG_TITLE = "I’d like to serve";

export const SERVE_DOCUMENT_TITLE = "Serve · Missio";

const GENERIC_ROBOTS = { index: false, follow: false } as const;

/**
 * Open Graph + Twitter metadata that leaves `images` unset so a sibling
 * `opengraph-image.tsx` can supply the card. Do not use shareMetadata()
 * here — that helper always attaches the default poster and would replace
 * a closer card.
 */
export function missioShareMetadata({
  title,
  description,
  ogTitle,
  referrer,
}: {
  title: string;
  description: string;
  /** When set, Open Graph / Twitter use this instead of the document title. */
  ogTitle?: string;
  referrer?: Metadata["referrer"];
}): Metadata {
  const shareTitle = ogTitle ?? title;
  return {
    title: { absolute: title },
    description,
    openGraph: { title: shareTitle, description },
    twitter: { card: "summary_large_image", title: shareTitle, description },
    robots: GENERIC_ROBOTS,
    ...(referrer ? { referrer } : {}),
  };
}

export function connectShareMetadata(): Metadata {
  return missioShareMetadata({
    title: CONNECT_DOCUMENT_TITLE,
    description: CONNECT_OG_META,
    ogTitle: CONNECT_OG_TITLE,
  });
}

export function joinShareMetadata(): Metadata {
  return missioShareMetadata({
    title: JOIN_DOCUMENT_TITLE,
    description: JOIN_OG_META,
    ogTitle: JOIN_OG_TITLE,
    referrer: "no-referrer",
  });
}

/** Token-gated or personal Missio pages: generic copy only, no names or
 *  tokens. Images are the absolute default card so `og:image` never
 *  goes through `/serve/missio/[token]/opengraph-image` (that path
 *  would repeat the token). */
export function missioPrivateOgImage() {
  return {
    url: absoluteDefaultOgImageUrl(),
    width: DEFAULT_OG_IMAGE.width,
    height: DEFAULT_OG_IMAGE.height,
    alt: DEFAULT_OG_IMAGE.alt,
  } as const;
}

export function missioPrivateShareMetadata(
  title: string,
  description: string
): Metadata {
  const images = [missioPrivateOgImage()];
  const meta = missioShareMetadata({
    title,
    description,
    referrer: "no-referrer",
  });
  return {
    ...meta,
    openGraph: { ...meta.openGraph, images },
    twitter: { ...meta.twitter, images },
  };
}

/** Preview routes use the same generic images and title, but omit
 *  `robots`. Logged-out preview 404s already emit Next's not-found
 *  `noindex`; a second robots tag from the layout would duplicate it. */
export function missioPreviewShareMetadata(
  title: string,
  description: string
): Metadata {
  const meta = missioPrivateShareMetadata(title, description);
  return {
    title: meta.title,
    description: meta.description,
    referrer: meta.referrer,
    openGraph: meta.openGraph,
    twitter: meta.twitter,
  };
}

export function connectShareCard() {
  return connectOgCard();
}

export function joinShareCard() {
  return joinOgCard();
}

export function serveMissioShareCard() {
  return serveMissioOgCard();
}

/** Token-gated / personal / preview routes. */
export function missioPrivateShareCard() {
  return defaultOgCard();
}
