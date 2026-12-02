import { sundayFeedbackOpenCard } from "@/lib/og/sunday-feedback-open";

export const runtime = "nodejs";
export const revalidate = 3600;

/** Dated Missio card for ?sunday=YYYY-MM-DD. Invalid dates get the generic
 *  card. Always 200 image/png; a cacheable header so crawlers do not hit
 *  a cold function every time. */
export async function GET(request: Request) {
  const sunday = new URL(request.url).searchParams.get("sunday");
  const image = await sundayFeedbackOpenCard(sunday);
  image.headers.set(
    "Cache-Control",
    "public, s-maxage=3600, stale-while-revalidate=86400"
  );
  return image;
}
