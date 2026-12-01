import { OG_SIZE } from "@/lib/og/defaults";
import { missioPublicOgCard } from "@/lib/og/missio-card";

export const runtime = "nodejs";
export const revalidate = 3600;
export const alt = "How can we stand with you? · Missio";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return missioPublicOgCard({
    title: ["How can we stand", "with you?"],
    meta: "Ask Missio for prayer, someone to talk to, or practical help.",
  });
}
