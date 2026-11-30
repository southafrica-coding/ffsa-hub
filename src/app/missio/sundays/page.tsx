import type { Metadata } from "next";
import { MissioSundays } from "@/components/missio/sundays";
import { loadSundaysBoard } from "@/components/missio/sundays-data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Sundays · Missio" },
};

export default async function MissioSundaysPage() {
  const view = await loadSundaysBoard();
  if (!view.enabled) return <MissioSundays enabled={false} />;
  return <MissioSundays enabled result={view.result} />;
}
