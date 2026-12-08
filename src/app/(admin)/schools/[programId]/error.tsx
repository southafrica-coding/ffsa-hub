"use client";

import { ScreenError } from "@/components/schools/screen-error";

// Without this, any client-side exception on a school's page (including a
// refresh whose response was cut off) blanked the whole Hub with Next's
// "Application error" page.
export default function ProgramError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ScreenError error={error} reset={reset} title="This school's page hit a problem" />;
}
