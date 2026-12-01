import { OG_SIZE } from "@/lib/og/defaults";
import { missioPublicOgCard } from "@/lib/og/missio-card";

export const runtime = "nodejs";
// Static: rendered once at build (fonts read from disk at build time),
// then served as a cached file. No per-request work, no cold-start font read.
export const dynamic = "force-static";
export const alt = "Your details · Missio";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return missioPublicOgCard({
    title: "Your details",
    meta: "How Missio uses the details you send on the serve sign-up form.",
  });
}
