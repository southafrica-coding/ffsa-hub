import type { Metadata } from "next";
import { renderAccess } from "./_lib/render";

export const metadata: Metadata = { title: "Building access" };
export const dynamic = "force-dynamic";

export default async function AccessListPage() {
  return renderAccess("list");
}
