// The Hub Store's public chrome: white page, black hairlines, the FF
// wordmark — the signed-out look of /login, not the admin shell and not the
// dark /hire storefront. Buyers never see staff navigation.

import type { Metadata } from "next";
import { StoreShell } from "./_components/store-shell";

const title = "Store · Fire & Fragrance";
const description =
  "Reviews, books and merch from Fire & Fragrance South Africa. Read in your browser, or collect print and merch at the base.";

export const metadata: Metadata = {
  title: { default: title, template: "%s · Fire & Fragrance Store" },
  description,
  openGraph: { title, description },
  twitter: { card: "summary_large_image", title, description },
};

export default function StoreLayout({ children }: { children: React.ReactNode }) {
  return <StoreShell>{children}</StoreShell>;
}
