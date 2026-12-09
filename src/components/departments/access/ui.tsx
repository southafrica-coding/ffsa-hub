"use client";

// Building Access: shared bits. FFSA skin, phone first: 44px targets,
// nothing wider than the screen at 360–430px.

import Link from "next/link";
import { cn } from "@/lib/utils/cn";
import { DEMO_PERSONAS } from "@/lib/operations/building-access/demo";
import type { DemoPersona } from "@/lib/operations/building-access/types";

export const field =
  "min-h-11 w-full min-w-0 border border-rule-strong bg-white px-3 py-2 text-[15px] text-ink outline-none focus:border-ink";
export const labelCls = "mono-label mb-1.5 block";

export function Btn({
  children,
  onClick,
  tone = "solid",
  disabled,
  type = "button",
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  tone?: "solid" | "outline" | "danger";
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex min-h-11 items-center justify-center border px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] disabled:opacity-50",
        tone === "solid" && "border-ink bg-ink text-white hover:bg-[var(--ink-bg-hover)]",
        tone === "outline" && "border-ink bg-white text-ink hover:bg-bone",
        tone === "danger" && "border-destructive bg-destructive text-white hover:opacity-90",
        className
      )}
    >
      {children}
    </button>
  );
}

export const Msg = ({ error, done }: { error: string | null; done: string | null }) =>
  error ? (
    <p role="alert" className="mt-2 text-[14px] text-destructive">
      {error}
    </p>
  ) : done ? (
    <p role="status" className="mt-2 text-[14px] text-grass-text">
      {done}
    </p>
  ) : null;

export function DemoBanner({
  persona,
  onPersona,
  onReset,
}: {
  persona: DemoPersona;
  onPersona: (p: DemoPersona) => void;
  onReset: () => void;
}) {
  return (
    <div data-demo-banner className="border-b-2 border-ink bg-yellow px-5 py-3 md:px-8" role="note" aria-label="Demo data">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="border border-ink bg-ink px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-yellow">Demo data</span>
        <span className="min-w-0 flex-1 text-[14px] text-ink">
          Made-up people. Nothing is saved to the Hub, nothing goes to Slack, and the alarm is a mock.
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 max-w-full items-center gap-2 text-[13px] text-ink">
          <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-[0.14em]">View as</span>
          <select
            aria-label="View the demo as"
            className="min-h-11 min-w-0 max-w-full border border-ink bg-white px-2 text-[14px]"
            value={persona}
            onChange={(e) => onPersona(e.target.value as DemoPersona)}
          >
            {DEMO_PERSONAS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <Btn tone="outline" onClick={onReset}>
          Reset demo
        </Btn>
      </div>
    </div>
  );
}

export type AccessScreen = "list" | "request" | "person" | "alarm" | "lockups" | "school";

export function AccessTabs({ base, active, isAdmin }: { base: string; active: AccessScreen; isAdmin: boolean }) {
  const tabs: { key: AccessScreen; label: string; href: string }[] = [
    { key: "list", label: "List", href: base },
    { key: "request", label: "Ask for access", href: `${base}/request` },
    { key: "alarm", label: "Alarm", href: `${base}/alarm` },
    ...(isAdmin ? [{ key: "lockups" as const, label: "Lockups", href: `${base}/lockups` }] : []),
  ];
  return (
    <nav aria-label="Building access" className="flex flex-wrap items-end border-b border-ink px-5 pt-3 md:px-8">
      {tabs.map((t) => {
        const on = t.key === active || (active === "person" && t.key === "list");
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center px-3 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em]",
              on ? "bg-ink text-white" : "text-[color:var(--text-tertiary)] hover:text-ink"
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="px-5 py-8 md:px-8">
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {children ? <div className="mt-1 max-w-prose text-[14px] text-[color:var(--text-secondary)]">{children}</div> : null}
    </div>
  );
}

export const fmtDay = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00+02:00` : iso);
  return d.toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Johannesburg" });
};
export const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" });

export const sastToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
