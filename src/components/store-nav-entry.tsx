"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Copy, Store } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import {
  STORE_PUBLIC_PATH,
  copyText,
  isStoreEntryActive,
  storeShareUrl,
  type CopyOutcome,
} from "@/lib/store-nav";

type CopyState = "idle" | CopyOutcome;

/**
 * "Store" in the main navigation, for every signed-in staff member, plus a
 * "Copy store link" action for sharing it. Shopping only: the staff side is
 * the separate "Store admin" module.
 */
export function StoreNavEntry({
  pathname,
  onNavClick,
  clipboard,
  showCopy = true,
}: {
  pathname: string;
  onNavClick?: () => void;
  /** False hides the "Copy store link" action (e.g. on Training LMS pages). */
  showCopy?: boolean;
  /** Injected in tests; defaults to navigator.clipboard. */
  clipboard?: Pick<Clipboard, "writeText"> | null;
}) {
  const [copy, setCopy] = useState<CopyState>("idle");
  const fieldRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const url = storeShareUrl();
  const active = isStoreEntryActive(pathname);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  // When nothing could copy, the link is shown and selected for a manual copy.
  useEffect(() => {
    if (copy === "manual") fieldRef.current?.select();
  }, [copy]);

  async function onCopy() {
    const outcome = await copyText(url, clipboard);
    setCopy(outcome);
    if (timer.current) clearTimeout(timer.current);
    if (outcome === "copied") timer.current = setTimeout(() => setCopy("idle"), 2500);
  }

  const copied = copy === "copied";

  return (
    <div data-store-entry className="mb-1 border-b border-rule pb-2.5">
      <Link
        href={STORE_PUBLIC_PATH}
        onClick={onNavClick}
        aria-current={active ? "page" : undefined}
        data-active={active ? "" : undefined}
        className={cn(
          "flex min-h-[44px] items-center gap-2.5 px-2.5 py-2 text-[13px] font-semibold transition-colors",
          active ? "bg-ink text-white" : "text-[color:var(--text-strong)] hover:bg-bone-3"
        )}
      >
        <Store aria-hidden="true" className="h-[15px] w-[15px] shrink-0" />
        <span>Store</span>
      </Link>

      {showCopy ? (
      <>
      <button
        type="button"
        onClick={onCopy}
        data-store-copy
        className="mt-1 flex min-h-[44px] w-full items-center justify-between gap-2 border border-ink bg-white px-2.5 text-left text-[12px] text-ink transition-colors hover:bg-bone-3"
      >
        <span>{copied ? "Link copied" : "Copy store link"}</span>
        {copied ? (
          <Check aria-hidden="true" className="h-[14px] w-[14px] shrink-0" />
        ) : (
          <Copy aria-hidden="true" className="h-[14px] w-[14px] shrink-0" />
        )}
      </button>

      <p role="status" aria-live="polite" className={copy === "manual" ? "mt-1.5 px-0.5 text-xs leading-snug text-[color:var(--text-secondary)]" : "sr-only"}>
        {copied
          ? "Store link copied"
          : copy === "manual"
            ? "Couldn\u2019t copy automatically. Select the link below and copy it."
            : ""}
      </p>
      {copy === "manual" && (
        <input
          ref={fieldRef}
          readOnly
          value={url}
          aria-label="Store link"
          onFocus={(event) => event.currentTarget.select()}
          className="mt-1 min-h-[44px] w-full border border-ink bg-white px-2.5 font-mono text-[12px] text-ink"
        />
      )}
      </>
      ) : null}
    </div>
  );
}
