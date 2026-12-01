import type { Metadata } from "next";
import { FormSettingsPage } from "@/components/missio/volunteers/form-settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Form settings · Volunteers · Missio" },
};

export default function MissioServeFormSettingsPage() {
  return <FormSettingsPage />;
}
