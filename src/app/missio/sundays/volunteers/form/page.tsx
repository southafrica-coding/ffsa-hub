import type { Metadata } from "next";
import { requireSundaysPastor } from "@/components/missio/sundays-module/pastor-gate";
import { FormSettingsPage } from "@/components/missio/volunteers/form-settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Form settings · Volunteers · Missio" },
};

export default async function MissioServeFormSettingsPage() {
  await requireSundaysPastor();
  return <FormSettingsPage />;
}
