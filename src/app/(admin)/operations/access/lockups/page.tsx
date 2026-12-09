import type { Metadata } from "next";
import { renderAccess } from "../_lib/render";

export const metadata: Metadata = { title: "Failed lockups" };
export const dynamic = "force-dynamic";

export default async function AccessLockupsPage() {
  return renderAccess("lockups", "/lockups");
}
