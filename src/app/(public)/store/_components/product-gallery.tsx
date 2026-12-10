"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ProductPhoto } from "@/lib/store/gallery";
import { cn } from "@/lib/utils/cn";

// The product page's photos: a swipeable strip in the cover's own A4 frame
// (210 × 297, reserved up front so nothing shifts) with a thumbnail row under
// it. Swipe (scroll-snap), tap a thumbnail, or use the arrow buttons on wider
// screens. Photos are drawn object-contain, so a photo is never cut off even if
// its shape is slightly off; the files themselves are pre-cropped to the frame.
// The first photo is the page's main image, so it loads eagerly.
const FRAME = "aspect-[210/297]";

export function ProductGallery({ photos, title, className }: { photos: readonly ProductPhoto[]; title: string; className?: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const count = photos.length;

  const goTo = useCallback((i: number) => {
    const el = trackRef.current;
    if (!el) return;
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: reduce ? "auto" : "smooth" });
  }, []);

  // Follow the swipe: the slide closest to the left edge is the active one.
  const raf = useRef(0);
  const onScroll = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const el = trackRef.current;
      if (!el || !el.clientWidth) return;
      setActive(Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / el.clientWidth))));
    });
  }, [count]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // Keep the active thumbnail in view (only matters if the row ever overflows).
  useEffect(() => {
    const row = thumbsRef.current;
    const btn = row?.children[active] as HTMLElement | undefined;
    if (!row || !btn) return;
    if (btn.offsetLeft < row.scrollLeft || btn.offsetLeft + btn.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: btn.offsetLeft - 8, behavior: "auto" });
    }
  }, [active]);

  const shown = photos.filter((p) => !failed.has(p.src));
  if (shown.length === 0) return null;

  return (
    <section aria-roledescription="carousel" aria-label={`Photos of ${title}`} className={cn("mx-auto w-full max-w-[420px]", className)}>
      <div className="relative border border-ink bg-bone-2">
        <div
          ref={trackRef}
          onScroll={onScroll}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" && active < count - 1) { e.preventDefault(); goTo(active + 1); }
            if (e.key === "ArrowLeft" && active > 0) { e.preventDefault(); goTo(active - 1); }
          }}
          className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink [&::-webkit-scrollbar]:hidden"
        >
          {photos.map((p, i) => (
            <div key={p.src} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${count}`} className={cn("relative w-full shrink-0 snap-center overflow-hidden bg-bone-2", FRAME)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={p.src}
                alt={p.alt}
                loading={i === 0 ? "eager" : "lazy"}
                decoding="async"
                fetchPriority={i === 0 ? "high" : "auto"}
                draggable={false}
                onError={() => setFailed((s) => new Set(s).add(p.src))}
                className="absolute inset-0 h-full w-full select-none object-contain"
              />
            </div>
          ))}
        </div>

        {count > 1 && (
          <>
            <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 bg-ink px-2 py-1 font-mono text-[10px] font-bold tracking-[0.14em] text-white">
              {active + 1} / {count}
            </span>
            <button
              type="button"
              onClick={() => goTo(active - 1)}
              disabled={active === 0}
              aria-label="Previous photo"
              className="absolute left-2 top-1/2 hidden size-11 -translate-y-1/2 items-center justify-center border border-ink bg-white font-mono text-[16px] font-bold text-ink hover:bg-bone disabled:opacity-0 md:flex"
            >
              ←
            </button>
            <button
              type="button"
              onClick={() => goTo(active + 1)}
              disabled={active === count - 1}
              aria-label="Next photo"
              className="absolute right-2 top-1/2 hidden size-11 -translate-y-1/2 items-center justify-center border border-ink bg-white font-mono text-[16px] font-bold text-ink hover:bg-bone disabled:opacity-0 md:flex"
            >
              →
            </button>
          </>
        )}
      </div>

      {count > 1 && (
        <div ref={thumbsRef} className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {photos.map((p, i) => (
            <button
              key={p.src}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Show photo ${i + 1} of ${count}: ${p.alt}`}
              aria-current={i === active ? "true" : undefined}
              className={cn(
                "relative w-[56px] shrink-0 overflow-hidden border bg-bone-2 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
                FRAME,
                i === active ? "border-ink" : "border-rule-strong opacity-70 hover:opacity-100"
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.src} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full object-contain" />
              {i === active && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-yellow" />}
            </button>
          ))}
        </div>
      )}
      <span className="sr-only" aria-live="polite">{`Photo ${active + 1} of ${count}`}</span>
    </section>
  );
}
