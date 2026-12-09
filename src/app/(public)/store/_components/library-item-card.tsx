import Link from "next/link";
import { kindLabel } from "@/lib/store/catalogue";
import type { StoreProduct } from "@/lib/store/types";
import { CoverImage } from "./cover-image";

export type LibraryItemAccess = {
  read: boolean;
  pdf: boolean;
  expiresAt: string | null;
};

/** One My Library tile: cover, title, and a sibling "Your PDF" link when entitled. */
export function LibraryItemCard({
  product,
  access,
  coverSrc,
}: {
  product: Pick<StoreProduct, "id" | "slug" | "title" | "kind">;
  access: LibraryItemAccess;
  coverSrc: string | null;
}) {
  return (
    <li>
      <Link
        href={access.read ? `/store/library/${product.id}` : `/store/p/${product.slug}`}
        className="group block min-w-0 outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink"
      >
        <CoverImage src={coverSrc} title={product.title} className="border border-ink" />
        <span className="chip mt-3">{kindLabel(product.kind)}</span>
        <h2 className="mt-2 font-display text-[18px] font-black uppercase leading-[0.95] decoration-yellow decoration-[3px] underline-offset-4 group-hover:underline">
          {product.title}
        </h2>
        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-[color:var(--text-tertiary)]">
          {!access.read
            ? "Ended · renew"
            : access.expiresAt
              ? `Until ${new Date(access.expiresAt).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" })}`
              : "Read"}
        </p>
      </Link>
      {access.pdf ? (
        <a
          href={`/api/store/library/${product.id}/pdf`}
          className="mt-2 inline-flex min-h-11 items-center text-[13px] font-semibold text-ink underline decoration-yellow decoration-2 underline-offset-4"
        >
          Your PDF
        </a>
      ) : null}
    </li>
  );
}
