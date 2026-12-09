import type { Metadata } from "next";
import { requireSundaysPastor } from "@/components/missio/sundays-module/pastor-gate";
import { SUNDAYS_FORM_SETTINGS_HREF } from "@/components/missio/sundays-module/tabs-model";
import { FormSettingsPage } from "@/components/missio/volunteers/form-settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Form settings · Volunteers · Missio" },
};

export default async function MissioServeFormSettingsPage() {
  await requireSundaysPastor(SUNDAYS_FORM_SETTINGS_HREF);
  return <FormSettingsPage />;
}
