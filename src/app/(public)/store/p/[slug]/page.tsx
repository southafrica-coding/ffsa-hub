import type { Metadata } from "next";
import { storeProductShareMetadata } from "@/lib/store-share/product-share";
import { notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { kindHasFlipbook, productIncludesPdf } from "@/lib/store/catalogue";
import { coverSrcFor } from "@/lib/store/cover";
import { productPhotosFor } from "@/lib/store/gallery";
import { storeAdminClient } from "@/lib/store/db";
import type { StoreProduct, StoreVariant } from "@/lib/store/types";
import { getProductBySlug, listVariants } from "@/services/store";
import { digitalSlugForPrinted, isPrintedEditionSlug, preorderReadyLabel, printedEditionIssue, printedEditionSlugFor, productKindLabel } from "@/lib/store/printed-edition";
import { BuyBox } from "../../_components/buy-box";
import { DigitalEditionLink, PrintedEditionNotice, PrintedEditionOffer, PrintedEditionUnavailable } from "../../_components/printed-edition";
import { PreviewFlipbook } from "../../_components/preview-flipbook";
import { ProductGallery } from "../../_components/product-gallery";
import { CoverImage } from "../../_components/ui";

export const dynamic = "force-dynamic";

async function load(slug: string) {
  const supabase = await createClient();
  const { data } = await getProductBySlug(supabase, slug);
  const product = data as StoreProduct | null;
  if (!product || product.status !== "published") return null;
  const { data: variants } = await listVariants(supabase, [product.id]);
  return { product, variants: ((variants ?? []) as StoreVariant[]).filter((v) => v.active) };
}

/** The other edition's row (published only), or null. Never throws: the offer just doesn't show. */
async function loadTwin(slug: string) {
  try {
    return (await load(slug))?.product ?? null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const loaded = await load((await params).slug);
  return storeProductShareMetadata(loaded?.product ?? null);
}

function whatYouGet(p: StoreProduct): string[] {
  const out: string[] = [];
  if (p.kind === "digital") out.push("Read it in your browser, on up to 3 devices", "Opened pages stay readable offline");
  if (p.kind === "subscription") out.push(`Everything we publish for ${p.subscription_months === 12 ? "a year" : `${p.subscription_months} months`}`, "Read in your browser, on up to 3 devices");
  if (p.kind === "bundle") out.push("The printed copy", "The digital edition in your browser", "A low-res PDF");
  else if (productIncludesPdf(p)) out.push("A low-res PDF you can download");
  // The printed book says when and how once, in the notice above the buy buttons, so it has no list lines of its own.
  if (isPrintedEditionSlug(p.slug)) return out;
  if (p.kind === "physical" || p.kind === "bundle") {
    out.push("Collect at the base in Potchefstroom. We'll email you when it's ready");
  }
  if (p.is_preorder && p.preorder_ships_on) out.push(`Ships from ${preorderReadyLabel(p)}`);
  return out;
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const loaded = await load((await params).slug);
  if (!loaded) notFound();
  const { product, variants } = loaded;
  // Shown when there's no preview flipbook (or while it can't load). The
  // page's main image, so not lazy.
  const coverSrc = await coverSrcFor(storeAdminClient(), product);
  // The printed Year-End Review: the digital page offers it, and the printed
  // page links back. Either twin missing or off-contract means no offer (no
  // broken link, no error), so the page is fine before the row exists.
  const printedSlug = printedEditionSlugFor(product.slug);
  const digitalSlug = digitalSlugForPrinted(product.slug);
  const printed = printedSlug ? await loadTwin(printedSlug) : null;
  const digital = digitalSlug ? await loadTwin(digitalSlug) : null;
  const printedOffer = printed && !printedEditionIssue(printed) ? printed : null;
  // The same cover as the digital edition, until staff upload one for the printed product.
  const shownCover = coverSrc ?? (digital ? await coverSrcFor(storeAdminClient(), digital) : null);
  // A variant must not carry a different price either (priceCart refuses it too).
  const printedProblem = isPrintedEditionSlug(product.slug)
    ? (printedEditionIssue(product) ?? (variants.some((v) => v.price_cents !== null && v.price_cents !== product.price_cents) ? "variant price" : null))
    : null;
  const includes = whatYouGet(product);
  // A product with several photos (the caps) gets the gallery; the rest keep the single cover.
  const photos = productPhotosFor(product.slug);
  const cover = photos ? <ProductGallery photos={photos} title={product.title} /> : <CoverImage src={shownCover} title={product.title} priority className="mx-auto max-w-[420px] border border-ink" />;

  return (
    <article className="md:px-8 md:pt-8 xl:grid xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] xl:items-stretch xl:gap-10">
      <div className="min-w-0 border-b border-ink md:border md:border-ink xl:flex xl:flex-col">
        {kindHasFlipbook(product.kind) ? <PreviewFlipbook slug={product.slug} fallback={<div className="p-4 md:p-8">{cover}</div>} /> : <div className="p-4 md:p-8">{cover}</div>}
      </div>

      <div className="min-w-0 px-4 pt-6 md:px-0 xl:pt-0">
        <Link href="/store" className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[color:var(--text-tertiary)] hover:text-ink">
          ← Store
        </Link>
        <div className="mt-4 flex flex-wrap gap-1.5">
          <span className="chip">{productKindLabel(product)}</span>
          {product.is_preorder && <span className="chip" data-active="true">Preorder</span>}
        </div>
        <h1 className="masthead-title mt-3 text-balance">{product.title.replace(/(\S+)\s+(\d{4})$/, "$1\u00A0$2")}</h1>
        {product.subtitle && <p className="mt-3 text-[17px] leading-snug text-[color:var(--text-secondary)]">{product.subtitle}</p>}

        <div className="mt-6">
          {isPrintedEditionSlug(product.slug) && (printedProblem ? <PrintedEditionUnavailable /> : <div className="mb-5"><PrintedEditionNotice /></div>)}
          {!printedProblem && <BuyBox
            product={{
              id: product.id,
              title: product.title,
              kind: product.kind,
              price_cents: product.price_cents,
              allow_gift: product.allow_gift,
              allow_code_packs: product.allow_code_packs,
              is_preorder: product.is_preorder,
            }}
            variants={variants.map((v) => ({ id: v.id, label: v.label, price_cents: v.price_cents, stock: v.stock }))}
          />}
          {digital && <DigitalEditionLink href={`/store/p/${digital.slug}`} priceCents={digital.price_cents} />}
        </div>

        {printedOffer && <PrintedEditionOffer href={`/store/p/${printedOffer.slug}`} title={product.title} coverSrc={coverSrc} priceCents={printedOffer.price_cents} />}

        {includes.length > 0 && (
          <ul className="mt-8 border-t border-ink">
            {includes.map((line) => (
              <li key={line} className="flex items-start gap-3 border-b border-rule py-3 text-[14px]">
                <span className="mt-[7px] h-[3px] w-3 shrink-0 bg-yellow" />
                {line}
              </li>
            ))}
          </ul>
        )}

        {product.description && (
          <div className="mt-8 whitespace-pre-line text-[15px] leading-relaxed text-[color:var(--text-secondary)]">{product.description}</div>
        )}

        {kindHasFlipbook(product.kind) && (
          <p className="mt-8 text-[12px] leading-relaxed text-[color:var(--text-tertiary)]">
            Screenshots can&apos;t be fully prevented, so please don&apos;t share pages.
          </p>
        )}
      </div>
    </article>
  );
}
