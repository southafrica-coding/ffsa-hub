"use client";

import { Button } from "@/components/ui/button";

// A plain full reload, so the server-side gates run again from scratch.
export function ReloadPageButton({ label = "Reload page" }: { label?: string }) {
  return (
    <Button type="button" onClick={() => window.location.reload()}>
      {label}
    </Button>
  );
}
