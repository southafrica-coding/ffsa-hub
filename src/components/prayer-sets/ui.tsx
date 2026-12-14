"use client";

// Small building blocks shared by the prayer set screens. They sit on the FFSA
// primitives (@/components/ffsa) and keep every control at least 44px tall.

import { cn } from "@/lib/utils/cn";
import { COLOUR_DOT, levelLabel } from "./format";
import type { Colour, EvaluationLevel } from "./types";

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "solid" | "outline" | "quiet" | "danger";
  block?: boolean;
};

export function Btn({ tone = "solid", block, className, type = "button", ...rest }: BtnProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 border px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        tone === "solid" && "border-ink bg-ink text-white hover:bg-[var(--ink-bg-hover)]",
        tone === "outline" && "border-ink bg-white text-ink hover:bg-bone",
        tone === "quiet" && "border-rule-strong bg-white text-[color:var(--text-secondary)] hover:border-ink hover:text-ink",
        tone === "danger" && "border-destructive bg-white text-destructive hover:bg-destructive/5",
        block && "w-full",
        className
      )}
      {...rest}
    />
  );
}

/** A link styled like Btn (downloads, page links). */
export function BtnLink({
  tone = "outline",
  block,
  className,
  ...rest
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & { tone?: "solid" | "outline"; block?: boolean }) {
  return (
    <a
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-2 border px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em]",
        tone === "solid" ? "border-ink bg-ink text-white hover:text-white" : "border-ink bg-white text-ink hover:bg-bone",
        block && "w-full",
        className
      )}
      {...rest}
    />
  );
}

/** A toggle chip: Blue/Red, days, positions. 44px tall. */
export function Toggle({
  on,
  onClick,
  children,
  className,
  label,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 border px-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] transition-colors",
        on ? "border-ink bg-ink text-white" : "border-rule-strong bg-white text-[color:var(--text-secondary)] hover:border-ink",
        className
      )}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={htmlFor} className="mono-label mb-2 block">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-[12.5px] leading-[1.5] text-[color:var(--text-tertiary)]">{hint}</p>}
    </div>
  );
}

/** A fieldset version of Field for groups of chips / radios. */
export function Group({ legend, hint, children }: { legend: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mono-label mb-2 block">{legend}</legend>
      {hint && <p className="-mt-1 mb-2.5 text-[12.5px] leading-[1.5] text-[color:var(--text-tertiary)]">{hint}</p>}
      {children}
    </fieldset>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "ok"; children: React.ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "border px-4 py-3 text-[13.5px] leading-[1.5]",
        tone === "error" && "border-destructive bg-destructive/5 text-destructive",
        tone === "ok" && "border-grass bg-white text-grass-text",
        tone === "info" && "border-rule-strong bg-bone text-ink"
      )}
    >
      {children}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="border border-dashed border-rule-strong px-5 py-8 text-center">
      <p className="font-display text-[18px] font-black uppercase leading-tight text-ink">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-[420px] text-[13.5px] leading-[1.55] text-[color:var(--text-tertiary)]">{children}</div>}
    </div>
  );
}

export function Loading({ what = "Loading" }: { what?: string }) {
  return <p className="mono-label py-10 text-center">{what}…</p>;
}

export function LevelBadge({ level }: { level: EvaluationLevel | null }) {
  return (
    <span
      className={cn(
        "inline-block whitespace-nowrap border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.1em]",
        level ? "border-rule-strong text-[color:var(--text-secondary)]" : "border-dashed border-rule-strong text-[color:var(--text-quiet)]"
      )}
    >
      {levelLabel(level, "short")}
    </span>
  );
}

export function Tag({ children, tone = "quiet" }: { children: React.ReactNode; tone?: "quiet" | "warn" | "good" }) {
  return (
    <span
      className={cn(
        "inline-block whitespace-nowrap border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.1em]",
        tone === "quiet" && "border-rule bg-surface-3 text-[color:var(--text-secondary)]",
        tone === "warn" && "border-amber-border text-amber",
        tone === "good" && "border-grass text-grass-text"
      )}
    >
      {children}
    </span>
  );
}

export function ColourDot({ colour, className }: { colour: Colour; className?: string }) {
  return <span aria-hidden className={cn("inline-block h-2.5 w-2.5 shrink-0", className)} style={{ background: COLOUR_DOT[colour] }} />;
}

/** The panel frame used across these screens: black section bar + body. */
export function Panel({
  title,
  meta,
  children,
  className,
}: {
  title: string;
  meta?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 border border-ink bg-white", className)}>
      <div className="section-bar">
        <span className="section-bar-title">{title}</span>
        {meta != null && <span className="section-bar-meta">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

/** Sticky footer for a Drawer form, so Save is always in reach on a phone. */
export function DrawerFooter({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 mt-auto flex flex-wrap items-center justify-end gap-2.5 border-t border-ink bg-white px-5 py-3.5">
      {children}
    </div>
  );
}

/** Sub-tabs inside a screen (Eligible / Rotations, the four workspace tabs). */
export function SubTabs<K extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: { key: K; label: string; count?: number | null }[];
  active: K;
  onChange: (k: K) => void;
}) {
  return (
    <div role="tablist" className="grid border-b border-ink" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={on}
            onClick={() => onChange(t.key)}
            className={cn(
              "flex min-h-12 min-w-0 items-center justify-center gap-1.5 px-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em]",
              on ? "bg-ink text-white" : "bg-white text-[color:var(--text-tertiary)] hover:text-ink"
            )}
          >
            <span className="truncate">{t.label}</span>
            {t.count != null && <span className={on ? "text-yellow" : "text-[color:var(--text-quiet)]"}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
