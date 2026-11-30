import { NextResponse } from "next/server";
import { storeAdminClient } from "@/lib/store/db";
import { issueCleanPdfDownload } from "@/lib/store/pdf-download";
import { verifyEmailPdfQuery } from "@/lib/store/signing";

export const runtime = "nodejs";
export const maxDuration = 120;

// GET /store/pdf?p&v&e&s — download link from a Store email.
// No sign-in. The query is an HMAC of product + email + expiry
// (EMAIL_PDF_URL_TTL_SECONDS, 7 days). A valid link checks the
// entitlement, counts one of the 3 PDF downloads, and redirects to
// the same short-lived Supabase URL as the signed-in library route.
// Expired, exhausted, or forged links show a short page with a
// sign-in link to My Library.

export async function GET(request: Request) {
  const url = new URL(request.url);
  const verified = verifyEmailPdfQuery(url.searchParams);

  if (!verified.ok) {
    const title =
      verified.reason === "expired"
        ? "This download link has expired"
        : "This download link isn't valid";
    const body =
      verified.reason === "expired"
        ? "Download links in Store emails last 7 days. Sign in to My Library to download your PDF or keep reading it there."
        : "This link can't be used. If you bought a Print + Digital item, sign in to My Library to download your PDF.";
    return htmlPage(title, body, verified.reason === "expired" ? 410 : 403);
  }

  const result = await issueCleanPdfDownload(
    storeAdminClient(),
    { userId: null, email: verified.claim.email },
    verified.claim.productId
  );

  if (result.ok) {
    return NextResponse.redirect(result.signedUrl, { status: 303, headers: { "Cache-Control": "no-store" } });
  }

  if (result.reason === "exhausted") {
    return htmlPage(
      "You've used all 3 downloads",
      "You've used all 3 PDF downloads for this purchase. You can still read it in your library.",
      403
    );
  }
  if (result.reason === "not-ready") {
    return htmlPage(
      "This isn't ready yet",
      "We couldn't prepare the PDF just now. Sign in to My Library and try again in a little while.",
      409
    );
  }
  if (result.reason === "error") {
    return htmlPage(
      "We couldn't prepare the PDF",
      "Something went wrong preparing your PDF, and this try wasn't counted. Sign in to My Library and try again.",
      500
    );
  }
  // unentitled: same wording as a forged link, so the URL can't be used
  // to probe who owns a product.
  return htmlPage(
    "This download link isn't valid",
    "This link can't be used. If you bought a Print + Digital item, sign in to My Library to download your PDF.",
    403
  );
}

function htmlPage(title: string, body: string, status: number): NextResponse {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${esc(title)} — Fire &amp; Fragrance Store</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #f4f1ea; color: #111; }
    main { max-width: 640px; margin: 0 auto; padding: 3rem 1rem; }
    .context { font-family: ui-monospace, monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: #666; }
    h1 { font-size: 2rem; line-height: 1.05; letter-spacing: -0.02em; text-transform: uppercase; margin: 0.4rem 0 1rem; }
    p { font-size: 15px; line-height: 1.6; color: #333; }
    a { display: inline-flex; align-items: center; min-height: 48px; margin-top: 1.25rem; padding: 0 1.25rem; background: #111; color: #fff; font-family: ui-monospace, monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; text-decoration: none; }
  </style>
</head>
<body>
  <main>
    <div class="context">Store</div>
    <h1>${esc(title)}</h1>
    <p>${esc(body)}</p>
    <a href="/store/library">Sign in to My Library</a>
  </main>
</body>
</html>`;
  return new NextResponse(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
