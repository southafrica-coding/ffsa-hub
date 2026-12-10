"use client";

/**
 * Small, shared pieces for the interest-page staff screens. Every control is
 * at least 44px tall (the polish lens), squared, and uses the admin tokens.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils/cn";
import type { ApiResult } from "@/lib/interest/client";
import { interestErrorCopy, type InterestError } from "@/lib/interest/errors";

type Tone = "solid" | "outline" | "yellow" | "quiet";

const TONE: Record<Tone, string> = {
  solid: "border-ink bg-ink text-white hover:bg-[var(--ink-bg-hover)]",
  outline: "border-ink bg-white text-ink hover:bg-bone",
  yellow: "border-ink bg-yellow text-ink hover:brightness-95",
  quiet: "border-rule-strong bg-white text-ink hover:border-ink",
};

const BASE =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 border px-4 py-2 text-center font-mono text-[10px] font-bold uppercase tracking-[0.14em] disabled:cursor-not-allowed disabled:opacity-50";

/** Classes for a plain <a> that must not go through next/link (e.g. a file download). */
export function actionClass(tone: Tone = "solid", className?: string): string {
  return cn(BASE, TONE[tone], "no-underline", className);
}

export function ActionButton({
  tone = "solid",
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  return <button type="button" {...props} className={cn(BASE, TONE[tone], className)} />;
}

export function ActionLink({ tone = "solid", className, href, children, ...rest }: { tone?: Tone; className?: string; href: string; children: ReactNode } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  return (
    <Link href={href} {...rest} className={cn(BASE, TONE[tone], "no-underline", className)}>
      {children}
    </Link>
  );
}

/** A white panel with a black section bar, like the rest of Communications. */
export function Panel({ title, meta, children, className, id }: { title: string; meta?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cn("border border-ink bg-white", className)} aria-label={title}>
      <div className="section-bar">
        <span className="section-bar-title">{title}</span>
        {meta && <span className="section-bar-meta">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

export function FieldLabel({ htmlFor, children, optional }: { htmlFor?: string; children: ReactNode; optional?: boolean }) {
  return (
    <label htmlFor={htmlFor} className="mono-label mb-1.5 block">
      {children}
      {optional && <span className="text-[color:var(--text-quiet)]"> · optional</span>}
    </label>
  );
}

export function FieldHint({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1.5 text-[12px] leading-snug text-[color:var(--text-tertiary)]">
      {children}
    </p>
  );
}

export function FieldError({ id, children }: { id?: string; children?: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} className="mt-1.5 text-[12.5px] leading-snug text-destructive">
      {children}
    </p>
  );
}

/** Calm "not available yet" / error notice with an optional retry. */
export function InterestNotice({
  title,
  body,
  onRetry,
  action,
}: {
  title: string;
  body: string;
  onRetry?: () => void;
  action?: ReactNode;
}) {
  return (
    <div data-interest-notice="" className="border border-ink bg-bone px-5 py-8 text-center" role="status">
      <p className="font-display text-[20px] font-black uppercase leading-tight tracking-[0.02em] text-ink">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-[13.5px] leading-relaxed text-[color:var(--text-secondary)]">{body}</p>
      {(onRetry || action) && (
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {onRetry && (
            <ActionButton tone="outline" onClick={onRetry}>
              Try again
            </ActionButton>
          )}
          {action}
        </div>
      )}
    </div>
  );
}

/** Plain notice for a staff load failure. Unavailable reads calm, not broken. */
export function LoadError({ error, onRetry }: { error: InterestError; onRetry: () => void }) {
  if (error.kind === "unavailable") {
    return (
      <InterestNotice
        title="Not available yet"
        body="Interest sign-up pages are still being switched on. Nothing is wrong on your side. Check back soon."
        onRetry={onRetry}
      />
    );
  }
  return <InterestNotice title="Couldn't load this" body={interestErrorCopy(error, "staff_load")} onRetry={onRetry} />;
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="border border-rule bg-white px-5 py-10 text-center font-mono text-[10px] uppercase tracking-[0.14em] text-[color:var(--text-tertiary)]" role="status" aria-live="polite">
      {label}
    </div>
  );
}

export type LoadState<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: InterestError };

/** Load once on mount, with a reload. Keeps the last good data out of error states. */
export function useInterestLoad<T>(load: () => Promise<ApiResult<T>>, deps: unknown[] = []) {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  const loadRef = useRef(load);
  loadRef.current = load;
  const run = useCallback(async () => {
    setState({ status: "loading" });
    const res = await loadRef.current();
    setState(res.ok ? { status: "ready", data: res.data } : { status: "error", error: res.error });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void run();
  }, [run]);
  return { state, reload: run, setState };
}

/** Open / closed pill. */
export function StatusTag({ status }: { status: "open" | "closed" | "not_open_yet" }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap border px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.12em]",
        status === "open" ? "border-grass text-grass-text" : status === "not_open_yet" ? "border-ink text-ink" : "border-rule-strong text-[color:var(--text-muted)]"
      )}
    >
      {status === "open" ? "Open" : status === "not_open_yet" ? "Not open yet" : "Closed"}
    </span>
  );
}

export function LabelTag({ name, color }: { name: string; color?: string | null }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 border border-rule-strong bg-bone px-2 py-1 text-[12px] font-medium leading-tight text-ink">
      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0" style={{ background: color || "var(--yellow, #FFB800)" }} />
      <span className="min-w-0 break-words">{name}</span>
    </span>
  );
}

/** "Step 2 of 3" tag and a three-part progress rule. */
export function Stepper({ step, labels }: { step: number; labels: string[] }) {
  return (
    <div>
      <p className="mb-3 inline-block border border-ink bg-yellow px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink">
        Step {step} of {labels.length} · {labels[step - 1]}
      </p>
      <ol className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${labels.length}, minmax(0, 1fr))` }} aria-label="Steps">
        {labels.map((l, i) => {
          const n = i + 1;
          const on = n <= step;
          return (
            <li key={l} aria-current={n === step ? "step" : undefined} className="min-w-0">
              <span className={cn("block h-[3px]", on ? (n === step ? "bg-yellow" : "bg-ink") : "bg-rule")} />
              <span className={cn("mt-1.5 block truncate font-mono text-[9px] font-bold uppercase tracking-[0.12em]", on ? "text-ink" : "text-[color:var(--text-quiet)]")}>
                {n} · {l}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
