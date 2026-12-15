import type { Metadata } from "next";
import { renderAccess } from "../_lib/render";

export const metadata: Metadata = { title: "Alarm" };
export const dynamic = "force-dynamic";

export default async function AccessAlarmPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return renderAccess(slug, "alarm", "/alarm");
}
