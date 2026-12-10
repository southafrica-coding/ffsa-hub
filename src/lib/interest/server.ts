import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { defaultFormDefinition, type PublicInterestPage } from "./types";
import { interestPageStatus, readDefinition } from "./validation";

export type PublicPageLoad =
  | { kind: "ok"; page: PublicInterestPage }
  /** Closed page: only its title and closed message leave the server. */
  | { kind: "closed"; title: string; closedMessage: string; slug: string }
  /** Unknown, not yet open, or a read that failed. */
  | { kind: "not_available" };

/**
 * Read one public interest page for the server-rendered page and its link
 * preview (cache() lets generateMetadata and the page share one read).
 *
 * 1. The public view (contract §4) returns open pages only.
 * 2. No row: read the table with the service role for the title and
 *    closed_message ONLY, and only when the page is closed (admin closed or
 *    past its close date). Not-yet-open and unknown slugs are "not available".
 *
 * TODO(contract): if Backend ships a public read route or service for the
 * closed message, call that here instead. Only this file changes.
 */
export const loadPublicInterestPage = cache(async (slug: string): Promise<PublicPageLoad> => {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 60) return { kind: "not_available" };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("v_comms_interest_pages_public")
      .select("slug, title, blurb, cover_image_url, form_definition, opens_at, closes_at")
      .eq("slug", slug)
      .maybeSingle();
    if (error) return { kind: "not_available" };
    if (data?.slug && data.title) {
      return {
        kind: "ok",
        page: {
          slug: data.slug,
          title: data.title,
          blurb: data.blurb,
          cover_image_url: data.cover_image_url,
          form_definition: readDefinition(data.form_definition, defaultFormDefinition()),
          opens_at: data.opens_at,
          closes_at: data.closes_at,
        },
      };
    }
    const admin = createAdminClient();
    const { data: row } = await admin
      .from("comms_interest_pages")
      .select("slug, title, form_definition, is_closed, opens_at, closes_at")
      .eq("slug", slug)
      .maybeSingle();
    if (!row || interestPageStatus(row) !== "closed") return { kind: "not_available" };
    const def = readDefinition(row.form_definition, defaultFormDefinition());
    return { kind: "closed", slug: row.slug, title: row.title, closedMessage: def.wording.closed_message };
  } catch {
    return { kind: "not_available" };
  }
});
