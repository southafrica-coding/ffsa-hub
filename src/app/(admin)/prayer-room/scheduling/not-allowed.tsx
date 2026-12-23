import Link from "next/link";
import { Masthead } from "@/components/ffsa";

/** Shown instead of the scheduling screens to anyone who can't manage prayer sets. */
export function NotAllowed() {
  return (
    <div className="ffsa-screen">
      <Masthead context="Prayer Room · Prayer set scheduling" title="Prayer Sets" />
      <div className="mx-auto max-w-[560px] px-4 py-8 md:px-8">
        <div className="border border-ink bg-white px-5 py-6">
          <p className="font-display text-[22px] font-black uppercase leading-tight text-ink">For schedulers only</p>
          <p className="mt-2 text-[14px] leading-[1.55] text-[color:var(--text-secondary)]">
            Prayer set scheduling is for Jaden, Lizaan and the prayer room team. If you need access, ask the prayer room
            team.
          </p>
          <Link
            href="/prayer-room"
            className="mt-5 inline-flex min-h-11 items-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white hover:text-white"
          >
            ← Prayer Room
          </Link>
        </div>
      </div>
    </div>
  );
}
