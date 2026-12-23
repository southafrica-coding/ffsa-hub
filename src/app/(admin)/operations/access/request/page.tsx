import type { Metadata } from "next";
import { renderAccess } from "../_lib/render";

export const metadata: Metadata = { title: "Ask for building access" };
export const dynamic = "force-dynamic";

export default async function AccessRequestPage() {
  return renderAccess("request", "/request");
}
