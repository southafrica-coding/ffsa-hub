// The Hub Store's public chrome: white page, black hairlines, the FF
// wordmark — the signed-out look of /login, not the admin shell and not the
// dark /hire storefront. Buyers never see staff navigation.

import type { Metadata } from "next";
import { StoreShell } from "./_components/store-shell";

export const metadata: Metadata = {
  title: { default: "Store · Fire & Fragrance", template: "%s · Fire & Fragrance Store" },
  description: "Reviews, books and merch from Fire & Fragrance South Africa. Read in your browser, or collect print and merch at the base.",
};

export default function StoreLayout({ children }: { children: React.ReactNode }) {
  return <StoreShell>{children}</StoreShell>;
}
