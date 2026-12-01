import { createAdminClient } from "@/lib/supabase/admin";
import { getEventBySlug } from "@/services/events";
import {
  EVENT_OG_ALT,
  EVENT_OG_CONTENT_TYPE,
  EVENT_OG_SIZE,
  eventOgCard,
} from "@/lib/og/event-card";

// Per-event typographic link-preview card. Next wires this file in as
// og:image + twitter:image for /e/[slug] automatically, unless
// generateMetadata sets a hero_image_url as the meta image (that URL is
// never fetched here).
export const runtime = "nodejs";
export const revalidate = 3600;
export const alt = EVENT_OG_ALT;
export const size = EVENT_OG_SIZE;
export const contentType = EVENT_OG_CONTENT_TYPE;

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = createAdminClient();
  const { data: event } = await getEventBySlug(supabase, slug);

  return eventOgCard({
    title: event?.title ?? "FFSA Hub",
    start_date: event?.start_date,
    end_date: event?.end_date,
    location: event?.location,
    brand: event?.brand,
    public_slug: event?.public_slug ?? slug,
    logo_url: event?.logo_url,
    status: event?.status,
  });
}
