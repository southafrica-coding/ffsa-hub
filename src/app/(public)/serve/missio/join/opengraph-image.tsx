import { OG_SIZE } from "@/lib/og/defaults";
import { joinShareCard } from "@/lib/og/missio-share";

export const runtime = "nodejs";
export const revalidate = 3600;
export const alt = "I’d like to serve · Missio";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return joinShareCard();
}
