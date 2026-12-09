import { OG_SIZE } from "@/lib/og/defaults";
import { connectShareCard } from "@/lib/og/missio-share";

export const runtime = "nodejs";
// Static: rendered once at build (fonts read from disk at build time),
// then served as a cached file. No per-request work, no cold-start font read.
export const dynamic = "force-static";
export const alt = "We’re glad you’re here. · Missio";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return connectShareCard();
}
