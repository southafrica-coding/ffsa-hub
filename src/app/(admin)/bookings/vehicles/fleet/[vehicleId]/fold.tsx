"use client";

// A Condition tab section that folds up (Gideon, 30 Nov 2026). It remembers being opened or
// closed while the page refreshes after a save, so logging a result doesn't snap it shut.

import { useState } from "react";

export function Fold({ title, meta, initialOpen, children }: { title: string; meta: string; initialOpen: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} className="group border-b border-rule">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 bg-bone px-5 py-2 md:px-8 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block font-display text-[15px] font-black uppercase tracking-[0.04em]">{title}</span>
          {meta && <span className="block text-[12px] text-[#55524A]">{meta}</span>}
        </span>
        <span aria-hidden className="shrink-0 font-mono text-[16px] font-bold transition-transform group-open:rotate-90">
          ›
        </span>
      </summary>
      {children}
    </details>
  );
}
