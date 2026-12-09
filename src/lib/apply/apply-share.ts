import type { Metadata } from "next";
import { defaultOgCard } from "@/lib/og/default-card";
import {
  applyOgCard,
  applyPosterTitle,
  isFfxApplyProgram,
} from "@/lib/og/apply-card";
import { publicApplyListing, type PublicApplyProgram } from "./public-visibility";

export const APPLY_UNAVAILABLE_TITLE = "Applications";
export const APPLY_UNAVAILABLE_DESCRIPTION =
  "This application is not available.";

/** Metadata for /apply/[programId]. Hidden programmes get generic copy
 *  only — no programme name. Open programmes keep title and open-state
 *  description; the sibling opengraph-image supplies the card. */
export function applyShareMetadata(
  program: PublicApplyProgram | null | undefined,
  now: Date = new Date()
): Metadata {
  const listing = publicApplyListing(program, now);
  if (listing.kind === "hidden") {
    return {
      title: APPLY_UNAVAILABLE_TITLE,
      description: APPLY_UNAVAILABLE_DESCRIPTION,
      openGraph: {
        title: APPLY_UNAVAILABLE_TITLE,
        description: APPLY_UNAVAILABLE_DESCRIPTION,
        type: "website",
      },
      twitter: {
        card: "summary_large_image",
        title: APPLY_UNAVAILABLE_TITLE,
        description: APPLY_UNAVAILABLE_DESCRIPTION,
      },
    };
  }
  const name = listing.program.name ?? "Apply";
  const title = `Apply · ${name}`;
  const description = `Applications are open for ${name}. Start your application.`;
  return {
    title,
    description,
    openGraph: { title, description, type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** Image for /apply/[programId]/opengraph-image. Hidden programmes get
 *  the generic branded default card. */
export async function applyShareCard(
  program: PublicApplyProgram | null | undefined,
  now: Date = new Date()
) {
  const listing = publicApplyListing(program, now);
  if (listing.kind === "hidden") return defaultOgCard();
  return applyOgCard({
    title: applyPosterTitle(listing.program.name ?? "Apply"),
    open: true,
    useFfxGraphic: isFfxApplyProgram(listing.program),
  });
}
