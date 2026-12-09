import type { Metadata } from "next";
import { renderAccess } from "../_lib/render";

export const metadata: Metadata = { title: "School leaders: ask for building access" };
export const dynamic = "force-dynamic";

/** Open to any signed-in person: school leaders ask for access for themselves; an access admin decides. */
export default async function SchoolLeaderAccessPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return renderAccess(slug, "school", "/school-leader");
}
