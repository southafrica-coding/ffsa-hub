import { createAdminClient } from "@/lib/supabase/admin";
import { getEventBySlug } from "@/services/events";
import { eventShareCard } from "@/lib/events/event-share";
import {
  EVENT_OG_ALT,
  EVENT_OG_CONTENT_TYPE,
  EVENT_OG_SIZE,
} from "@/lib/og/event-card";

// Per-event typographic link-preview card. Next wires this file in as
// og:image + twitter:image for /e/[slug] automatically, unless
// generateMetadata sets a hero_image_url as the meta image (that URL is
// never fetched here). Unpublished / hidden events get the generic
// branded default card, matching the page's visibility check.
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
  return eventShareCard(event, slug);
}
