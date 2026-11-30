import type { Metadata } from "next";
import { UpdateApplicationClient } from "./update-application-form";

export const metadata: Metadata = {
  title: "Update your application",
  description: "Update the answers on your application.",
};

export default async function UpdateApplicationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <UpdateApplicationClient token={token} />;
}
