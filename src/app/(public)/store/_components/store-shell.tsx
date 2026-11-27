"use client";

import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils/cn";
import { StoreHeader } from "./store-header";

const READER_PATH = /^\/store\/library\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Store chrome. On a purchased reader at tablet+ we drop the site footer and
// the main's bottom padding so the book can fill the dynamic viewport
// (100dvh, with a 100vh fallback) minus the sticky header. Phone layouts
// keep the original footer and padding, so 390 is unchanged.
export function StoreShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const reading = READER_PATH.test(path ?? "");
  return (
    <div className={cn("min-h-[100dvh] overflow-x-clip bg-white text-ink", reading && "store-reader-frame")}>
      {reading && (
        <style>{`
          @media (min-width: 768px) {
            .store-reader-frame {
              display: flex;
              flex-direction: column;
              min-height: 0;
              height: 100vh;
              height: 100dvh;
            }
          }
        `}</style>
      )}
      <StoreHeader />
      <main
        className={cn(
          "mx-auto w-full max-w-6xl",
          reading ? "pb-20 md:flex md:min-h-0 md:flex-1 md:flex-col md:pb-0" : "animate-fade-up pb-20"
        )}
      >
        {children}
      </main>
      <footer className={cn("border-t border-ink", reading && "md:hidden")}>
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 font-mono text-[10px] uppercase tracking-[0.16em] text-[color:var(--text-tertiary)] md:flex-row md:justify-between md:px-8">
          <span>Fire &amp; Fragrance South Africa</span>
          <span>Prices in rand · Card or EFT · International cards welcome</span>
        </div>
      </footer>
    </div>
  );
}
