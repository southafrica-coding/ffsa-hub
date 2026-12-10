import type { Metadata } from "next";
import { renderAccess } from "../_lib/render";

export const metadata: Metadata = { title: "Alarm" };
export const dynamic = "force-dynamic";

export default async function AccessAlarmPage() {
  return renderAccess("alarm", "/alarm");
}
