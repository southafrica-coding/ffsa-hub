import type { Metadata } from "next";
import { sundayFeedbackOpenShareMetadata } from "@/lib/og/sunday-feedback-open";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ sunday?: string | string[] }>;
}): Promise<Metadata> {
  const { sunday } = await searchParams;
  return sundayFeedbackOpenShareMetadata(sunday);
}
