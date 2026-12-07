import type { Metadata } from "next";
import { renderAccess } from "./_lib/render";

export const metadata: Metadata = { title: "Building access" };
export const dynamic = "force-dynamic";

export default async function AccessListPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return renderAccess(slug, "list");
}
