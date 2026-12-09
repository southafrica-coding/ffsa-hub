import type { Metadata } from "next";
import { DEFAULT_OG_IMAGE } from "./defaults";

type ShareOptions = Omit<Metadata, "title" | "description" | "openGraph" | "twitter"> & {
  /** Use an absolute document title (no "%s · FFSA Hub" suffix). */
  absolute?: boolean;
  /** Leave `images` unset so a sibling `opengraph-image.tsx` can
   *  supply the card. Setting openGraph without images would also
   *  wipe a parent default, so only use this when a sibling exists. */
  omitDefaultImage?: boolean;
  /** Extra Open Graph fields (e.g. `type`). Do not pass `images` —
   *  this helper already sets the default 1200×630 card. A closer
   *  `opengraph-image.tsx` (events, forms) should set its own metadata
   *  and not use this helper, or the default file would replace it. */
  // `Metadata["openGraph"]` is a union; Omit would drop `type`.
  openGraph?: Omit<NonNullable<Metadata["openGraph"]>, "title" | "description" | "images"> & {
    type?: "website";
  };
  twitter?: Omit<NonNullable<Metadata["twitter"]>, "title" | "description" | "images" | "card">;
};

/**
 * Page title + description, mirrored onto Open Graph and Twitter, with
 * the default 1200×630 card at /brand/og-default.png. Setting openGraph
 * without images would drop the image entirely (Next replaces the parent
 * openGraph object).
 */
export function shareMetadata(
  title: string,
  description: string,
  extra: ShareOptions = {}
): Metadata {
  const { absolute, omitDefaultImage, openGraph, twitter, ...rest } = extra;
  const images = omitDefaultImage ? undefined : [DEFAULT_OG_IMAGE];
  return {
    title: absolute ? { absolute: title } : title,
    description,
    openGraph: { title, description, ...(images ? { images } : {}), ...openGraph },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...(images ? { images } : {}),
      ...twitter,
    },
    ...rest,
  };
}
