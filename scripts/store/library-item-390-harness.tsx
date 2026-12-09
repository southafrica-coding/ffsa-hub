import { renderToStaticMarkup } from "react-dom/server";
import { AccountTabs } from "@/app/(public)/store/_components/account-tabs";
import { LibraryItemCard } from "@/app/(public)/store/_components/library-item-card";
import { StoreHeader } from "@/app/(public)/store/_components/store-header";

const PRODUCT = {
  id: "3f00ea86-a269-4bd5-ae9d-fec6f91a01a6",
  slug: "yearendreview2026",
  title: "Year-End Review 2026",
  kind: "digital" as const,
};

/** Real StoreHeader + AccountTabs + LibraryItemCard, typographic cover (no src). */
export function LibraryShot() {
  return (
    <div className="overflow-x-clip bg-white text-ink">
      <StoreHeader />
      <main className="mx-auto max-w-6xl animate-fade-up pb-12">
        <AccountTabs active="library" email="buyer@example.org" />
        <div className="px-4 pt-8 md:px-8">
          <ul className="grid grid-cols-2 gap-x-3 gap-y-8 md:grid-cols-4 md:gap-x-6">
            <LibraryItemCard product={PRODUCT} access={{ read: true, pdf: true, expiresAt: null }} coverSrc={null} />
          </ul>
        </div>
      </main>
    </div>
  );
}

export function renderMarkup() {
  return renderToStaticMarkup(<LibraryShot />);
}
