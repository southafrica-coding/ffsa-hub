"use client";

import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/**
 * Shown by an error.tsx boundary instead of Next's blank
 * "Application error: a client-side exception has occurred" page.
 *
 * Interview notes do not live in this screen's memory any more: they are kept
 * on this device as they are typed (see use-interview-autosave), so "Try again"
 * and reopening the applicant brings them back with a "restored" notice.
 */
export function ScreenError({
  error,
  reset,
  title = "This screen hit a problem",
}: {
  error: Error & { digest?: string };
  reset: () => void;
  title?: string;
}) {
  const router = useRouter();

  useEffect(() => {
    // Leaves a trace in the browser console for whoever debugs it next.
    console.error("[hub] screen error", error?.digest ?? "", error);
  }, [error]);

  function retry() {
    // A dropped connection mid-refresh is the usual cause: fetch the page
    // again, then re-render the segment.
    startTransition(() => {
      router.refresh();
      reset();
    });
  }

  return (
    <div role="alert" className="mx-auto max-w-md px-5 py-10">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="mt-2 text-[14px] leading-[1.5] text-[color:var(--text-secondary,#555)]">
        Nothing you typed in interview notes is lost: this device keeps a copy, and it comes
        back when you open the applicant again.
      </p>
      {error?.digest && (
        <p className="mt-2 font-mono text-[11px] text-[color:var(--text-tertiary,#777)]">
          Ref {error.digest}
        </p>
      )}
      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <Button type="button" onClick={retry}>
          Try again
        </Button>
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          Reload the page
        </Button>
      </div>
    </div>
  );
}
