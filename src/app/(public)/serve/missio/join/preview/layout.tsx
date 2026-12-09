import type { Metadata } from "next";
import { missioPreviewShareMetadata } from "@/lib/og/missio-share";

export const metadata: Metadata = missioPreviewShareMetadata(
  "Missio",
  "This preview is not a public page.",
);

export default function JoinPreviewLayout({ children }: { children: React.ReactNode }) {
  return children;
}
