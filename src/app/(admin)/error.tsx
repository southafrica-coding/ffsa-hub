"use client";

import { ScreenError } from "@/components/schools/screen-error";

// Catch-all for staff pages: keeps the sidebar and tab bar on screen and
// offers a retry instead of Next's blank "Application error" page.
export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ScreenError error={error} reset={reset} />;
}
