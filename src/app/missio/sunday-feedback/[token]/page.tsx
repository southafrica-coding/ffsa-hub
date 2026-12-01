import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SundayFeedbackForm } from "@/components/missio/sunday-feedback/form";
import { missioSundayFeedbackEnabled } from "@/lib/missio/sunday-feedback/flags";
import { loadSundayFeedbackForm } from "@/lib/missio/sunday-feedback/load";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Sunday note · Missio" },
  robots: { index: false, follow: false },
};

export default async function MissioSundayFeedbackPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!missioSundayFeedbackEnabled()) notFound();
  const { token } = await params;
  const view = await loadSundayFeedbackForm(token ?? "");
  return <SundayFeedbackForm token={token} view={view} />;
}
