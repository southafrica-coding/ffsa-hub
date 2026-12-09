/**
 * The public event storefront's visibility rule, used by the page,
 * generateMetadata, and /e/[slug]/opengraph-image so they cannot drift.
 *
 * Cancelled events are still shown (with a cancellation notice).
 * Everything else the page would hide — missing, draft, unpublished,
 * completed, or ticketing disabled — is "hidden".
 *
 * `is_public` (Public vs Internal) is not part of this check: the
 * storefront itself does not consult it, so the card and metadata
 * follow the same rule.
 */
export type PublicEventRow = {
  title?: string | null;
  status?: string | null;
  ticketing_enabled?: boolean | null;
  cancellation_message?: string | null;
};

export type PublicEventListing<T extends PublicEventRow> =
  | { kind: "listed"; event: T }
  | { kind: "cancelled"; event: T }
  | { kind: "hidden" };

export function publicEventListing<T extends PublicEventRow>(
  event: T | null | undefined
): PublicEventListing<T> {
  if (event?.status === "cancelled") return { kind: "cancelled", event };
  if (!event || !event.ticketing_enabled || event.status !== "published") {
    return { kind: "hidden" };
  }
  return { kind: "listed", event };
}
