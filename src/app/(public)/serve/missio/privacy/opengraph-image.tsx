import { OG_SIZE } from "@/lib/og/defaults";
import { missioPublicOgCard } from "@/lib/og/missio-card";

export const runtime = "nodejs";
export const revalidate = 3600;
export const alt = "Your details · Missio";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return missioPublicOgCard({
    title: "Your details",
    meta: "How Missio uses the details you send on the serve sign-up form.",
  });
}
