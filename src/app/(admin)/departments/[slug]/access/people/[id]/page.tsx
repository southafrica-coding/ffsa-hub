import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { idParam, renderAccess } from "../../_lib/render";

export const metadata: Metadata = { title: "Building access onboarding" };
export const dynamic = "force-dynamic";

export default async function AccessPersonPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const personId = idParam(id);
  if (!personId) notFound();
  return renderAccess(slug, "person", `/people/${personId}`, personId);
}
