// ============================================================
// Store — one-time sign-in link for the order confirmation
// ============================================================
// The confirmation email carries the same kind of link as the "Your
// purchases" email (makeBuyerSignInLink: a Supabase magic-link token, verified
// in the browser at /store/auth/confirm, so it works once and expires in an
// hour), so a buyer can open My Library straight from their first email.
//
// Only for the buyer's own digital lines. Physical-only and gift-only orders
// have nothing to read, so they get none, and gift emails to other people are
// built elsewhere and never get one. If the link can't be made, this returns
// null and the confirmation sends with its plain links.
//
// The maker is passed in so this stays testable without Supabase.
// ============================================================

import { STORE_LIBRARY_PATH, type EmailPdfLink, type EmailReadLink } from "./emails";

export type MakeSignInLink = (email: string, next?: string) => Promise<string | null>;

/** Where the sign-in link lands: the one title when there is exactly one, else My Library. */
export function confirmationSignInNext(reads: EmailReadLink[] | undefined): string {
  if (reads?.length !== 1) return STORE_LIBRARY_PATH;
  try {
    const path = new URL(reads[0].url).pathname;
    return path.startsWith(`${STORE_LIBRARY_PATH}/`) ? path : STORE_LIBRARY_PATH;
  } catch {
    return STORE_LIBRARY_PATH;
  }
}

export async function confirmationSignInLink(
  input: { buyerEmail: string; reads?: EmailReadLink[]; pdfs?: EmailPdfLink[] },
  makeLink: MakeSignInLink
): Promise<string | null> {
  if (!input.reads?.length && !input.pdfs?.length) return null;
  try {
    return (await makeLink(input.buyerEmail, confirmationSignInNext(input.reads))) || null;
  } catch (e) {
    console.error("[store/confirmation] sign-in link failed:", e instanceof Error ? e.message : e);
    return null;
  }
}
