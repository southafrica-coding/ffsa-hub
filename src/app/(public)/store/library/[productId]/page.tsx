import type { Metadata } from "next";
import { shareMetadata } from "@/lib/og/share-metadata";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { storeAdminClient } from "@/lib/store/db";
import { getBuyer } from "@/lib/store/access";
import { accessFor } from "@/lib/store/entitlements";
import type { StoreEntitlement, StoreProduct } from "@/lib/store/types";
import { getProduct, listEntitlementsFor } from "@/services/store";
import { Reader } from "./reader";

export const metadata: Metadata = shareMetadata("Reading", "Read in your browser.", {
  omitDefaultImage: true,
  robots: { index: false },
});
export const dynamic = "force-dynamic";

export default async function ReadPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(productId)) notFound();
  const supabase = await createClient();
  const buyer = await getBuyer(supabase);
  if (!buyer) redirect("/store/library");

  const admin = storeAdminClient();
  const [{ data: product }, { data: ents }] = await Promise.all([getProduct(admin, productId), listEntitlementsFor(admin, buyer)]);
  if (!product) notFound();
  const access = accessFor((ents ?? []) as StoreEntitlement[], buyer, productId);
  if (!access.read) redirect(`/store/p/${(product as StoreProduct).slug}`);

  return (
    <div className="md:flex md:min-h-0 md:flex-1 md:flex-col md:overflow-hidden">
      <div className="flex items-end justify-between gap-4 border-b border-ink px-4 pb-3 pt-5 md:shrink-0 md:items-center md:px-6 md:py-2">
        <div className="min-w-0 md:flex md:items-baseline md:gap-3">
          <Link href="/store/library" className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[color:var(--text-tertiary)] hover:text-ink">← My Library</Link>
          <h1 className="mt-2 truncate font-display text-[clamp(26px,6vw,44px)] font-black uppercase leading-[0.92] md:mt-0 md:text-[22px] md:leading-none">{(product as StoreProduct).title}</h1>
        </div>
      </div>
      <div className="md:min-h-0 md:flex-1 md:overflow-hidden">
        <Reader productId={productId} />
      </div>
      <p className="px-4 pt-5 text-[12px] leading-relaxed text-[color:var(--text-tertiary)] md:hidden">
        Pages you open are kept on this device so you can read offline. Screenshots can&apos;t be fully prevented, so please keep what you&apos;ve
        bought to yourself.
      </p>
    </div>
  );
}
