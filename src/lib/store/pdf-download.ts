// ============================================================
// Store — issue a clean Print + Digital PDF download
// ============================================================
// Shared by the signed-in library route and the email download
// link (/store/pdf). Takes one of the 3 slots, builds or reuses the
// cached clean PDF, and returns a short-lived Supabase signed URL.
// The source PDF is never served. A slot is given back if the file
// can't be prepared.

import { accessFor, PDF_DOWNLOAD_LIMIT, PDF_DOWNLOADS_USED_UP, pdfEntitlementsFor } from "./entitlements";
import { buildLowResPdf } from "./pdf/low-res-pdf";
import { PDF_URL_TTL_SECONDS } from "./signing";
import { slugify } from "./catalogue";
import type { StoreAssetPage, StoreEntitlement } from "./types";
import { getActiveAsset, getProduct, listEntitlementsFor, listPages, returnPdfDownload, takePdfDownload } from "@/services/store";

// Admin client used for entitlements, storage, and RPCs.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any;

export type PdfIssueOk = { ok: true; signedUrl: string };
export type PdfIssueFail = {
  ok: false;
  reason: "unentitled" | "exhausted" | "not-ready" | "error";
  message: string;
};
export type PdfIssueResult = PdfIssueOk | PdfIssueFail;

export async function issueCleanPdfDownload(
  admin: Admin,
  who: { userId: string | null; email: string },
  productId: string
): Promise<PdfIssueResult> {
  const { data: ents } = await listEntitlementsFor(admin, who);
  const all = (ents ?? []) as StoreEntitlement[];
  const access = accessFor(all, who, productId);
  if (!access.pdf) {
    return { ok: false, reason: "unentitled", message: "The PDF comes with Print + Digital only" };
  }

  const [{ data: product }, { data: asset }] = await Promise.all([getProduct(admin, productId), getActiveAsset(admin, productId)]);
  if (!product || !asset || asset.status !== "ready") {
    return { ok: false, reason: "not-ready", message: "This isn't ready yet" };
  }

  const pdfEnts = pdfEntitlementsFor(all, who, productId);
  const { data: charged, error: takeError } = await takePdfDownload(admin, pdfEnts.map((e) => e.id), PDF_DOWNLOAD_LIMIT);
  if (takeError) return { ok: false, reason: "error", message: "We couldn't prepare the PDF. Try again." };
  if (!charged) return { ok: false, reason: "exhausted", message: PDF_DOWNLOADS_USED_UP };

  const fail = async (message: string): Promise<PdfIssueFail> => {
    await returnPdfDownload(admin, charged);
    return { ok: false, reason: "error", message };
  };

  try {
    const bucket = admin.storage.from("store-pages");
    const path = `pdf/clean/${asset.id}.pdf`;
    const filename = `${slugify(product.title) || "store"}.pdf`;

    let signed = await bucket.createSignedUrl(path, PDF_URL_TTL_SECONDS, { download: filename });
    if (signed.error || !signed.data) {
      const { data: pages } = await listPages(admin, asset.id);
      const images: Buffer[] = [];
      for (const p of (pages ?? []) as StoreAssetPage[]) {
        const { data: file } = await bucket.download(p.path);
        if (!file) return fail("A page is missing. Media has been told.");
        images.push(Buffer.from(await file.arrayBuffer()));
      }
      const pdf = await buildLowResPdf(images, product.title);
      const up = await bucket.upload(path, pdf, { contentType: "application/pdf", upsert: true });
      if (up.error) return fail("We couldn't prepare the PDF. Try again.");
      signed = await bucket.createSignedUrl(path, PDF_URL_TTL_SECONDS, { download: filename });
      if (signed.error || !signed.data) return fail("We couldn't prepare the PDF. Try again.");
    }
    return { ok: true, signedUrl: signed.data.signedUrl };
  } catch {
    return fail("We couldn't prepare the PDF. Try again.");
  }
}
