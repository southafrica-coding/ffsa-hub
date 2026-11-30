import type { Metadata } from "next";
import { VolunteersPage } from "@/components/missio/volunteers/volunteers-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Volunteers · Missio" },
};

export default function MissioVolunteersPage() {
  return <VolunteersPage />;
}
