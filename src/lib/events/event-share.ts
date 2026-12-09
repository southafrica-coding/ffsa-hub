import type { Metadata } from "next";
import { defaultOgCard } from "@/lib/og/default-card";
import { eventOgCard } from "@/lib/og/event-card";
import { heroOgImages, readHeroImageUrl } from "@/lib/og/hero-image-url";
import { formatEventDateRange } from "@/lib/events/og";
import { eventDescriptionToPlainText } from "@/lib/events/rich-text";
import { publicEventListing, type PublicEventRow } from "./public-visibility";

export const EVENT_UNAVAILABLE_TITLE = "Event not available";
export const EVENT_UNAVAILABLE_DESCRIPTION =
  "This event may have ended, been moved, or the link is incorrect.";

type EventShareRow = PublicEventRow & {
  location?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  description?: string | null;
  brand?: string | null;
  public_slug?: string | null;
  logo_url?: string | null;
  hero_image_url?: string | null;
};

/** Metadata for /e/[slug]. Hidden events get generic copy only — no
 *  title, dates, location, or hero_image_url. Cancelled events keep
 *  the public cancellation message, matching the page. */
export function eventShareMetadata(event: EventShareRow | null | undefined): Metadata {
  const listing = publicEventListing(event);

  if (listing.kind === "cancelled") {
    const title = `${listing.event.title} has been cancelled`;
    const description =
      listing.event.cancellation_message?.trim() ||
      "This event is no longer going ahead.";
    return {
      title,
      description,
      openGraph: { title, description, type: "website" },
      twitter: { card: "summary_large_image", title, description },
    };
  }

  if (listing.kind === "hidden") {
    return {
      title: EVENT_UNAVAILABLE_TITLE,
      description: EVENT_UNAVAILABLE_DESCRIPTION,
      openGraph: {
        title: EVENT_UNAVAILABLE_TITLE,
        description: EVENT_UNAVAILABLE_DESCRIPTION,
        type: "website",
      },
      twitter: {
        card: "summary_large_image",
        title: EVENT_UNAVAILABLE_TITLE,
        description: EVENT_UNAVAILABLE_DESCRIPTION,
      },
    };
  }

  const ev = listing.event;
  const title = ev.title ?? "Event";
  const dateLine = [formatEventDateRange(ev.start_date, ev.end_date), ev.location]
    .filter(Boolean)
    .join(" · ");
  const description =
    eventDescriptionToPlainText(ev.description).slice(0, 200) ||
    dateLine ||
    title;

  const hero = readHeroImageUrl(ev);
  const images = hero ? [...heroOgImages(hero, title)] : undefined;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      ...(images ? { images } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...(images ? { images } : {}),
    },
  };
}

/** Image for /e/[slug]/opengraph-image. Hidden events get the generic
 *  branded default card, not a typographic card of the real event. */
export async function eventShareCard(
  event: EventShareRow | null | undefined,
  slug: string
) {
  const listing = publicEventListing(event);
  if (listing.kind === "hidden") return defaultOgCard();
  const ev = listing.event;
  return eventOgCard({
    title: ev.title ?? "FFSA Hub",
    start_date: ev.start_date,
    end_date: ev.end_date,
    location: ev.location,
    brand: ev.brand,
    public_slug: ev.public_slug ?? slug,
    logo_url: ev.logo_url,
    status: ev.status,
  });
}
