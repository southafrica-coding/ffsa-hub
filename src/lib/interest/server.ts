import "server-only";
import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { supabaseInterestStore } from "./data";
import { closedView, pageState } from "./submit";
import type { PublicInterestPage } from "./types";

export type PublicPageLoad =
  | { kind: "ok"; page: PublicInterestPage }
  /** Closed page: only its title and closed message leave the server (contract §9.1). */
  | { kind: "closed"; title: string; closedMessage: string }
  /** Unknown, not yet open, or a read that failed. */
  | { kind: "not_available" };

/**
 * Read one public interest page for the server-rendered page and its link
 * preview (cache() lets generateMetadata and the page share one read).
 *
 * Same decision as Backend's GET /api/public/interest/:slug (200 / 410 / 404),
 * using Backend's own store and helpers (src/lib/interest/data.ts and
 * submit.ts, #861) so the page and the API can't disagree. Read-only.
 */
export const loadPublicInterestPage = cache(async (rawSlug: string): Promise<PublicPageLoad> => {
  const slug = rawSlug.trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 60) return { kind: "not_available" };
  try {
    const store = supabaseInterestStore(createAdminClient());
    const open = await store.getOpenPublicPage(slug);
    if (open) return { kind: "ok", page: open };
    const page = await store.getPageBySlug(slug);
    if (page && pageState(page, Date.now()) === "closed") {
      const v = closedView(page);
      return { kind: "closed", title: v.title, closedMessage: v.closedMessage };
    }
    return { kind: "not_available" };
  } catch {
    return { kind: "not_available" };
  }
});
