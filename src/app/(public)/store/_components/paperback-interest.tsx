"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { formatZar } from "@/lib/store/money";
import { paperbackErrorCopy, type PaperbackFieldErrors, type SubmitResult } from "@/lib/store/paperback-interest";
import { CoverImage, Field, inputClass, Notice, PrimaryButton } from "./ui";

export type PaperbackSubmit = (input: { slug: string; name: string; email: string; src?: string | null; website?: string }) => Promise<SubmitResult>;

export type PaperbackState =
  | { kind: "idle" }
  | { kind: "thanks"; firstName: string; email: string }
  | { kind: "already"; email: string };

/**
 * "Printed paperback": express interest only. No checkout, no charge, no
 * price promise. Same cover as the digital edition. People leave a name and
 * email; staff email the payment window later, by hand.
 */
export function PaperbackInterest({
  slug,
  title,
  coverSrc,
  expected,
  indicativeCents,
  submit,
  src = null,
  initialOpen = false,
  initialValues,
  initialState,
  initialErrors,
}: {
  slug: string;
  title: string;
  coverSrc: string | null;
  /** e.g. "February" */
  expected: string;
  /** Shown as "around R 50", never as the price. */
  indicativeCents: number;
  submit: PaperbackSubmit;
  src?: string | null;
  /** Tests and the screenshot harness. */
  initialOpen?: boolean;
  initialValues?: { name: string; email: string };
  initialState?: PaperbackState;
  initialErrors?: PaperbackFieldErrors;
}) {
  const uid = useId();
  const [open, setOpen] = useState(initialOpen || !!initialErrors);
  const [name, setName] = useState(initialValues?.name ?? "");
  const [email, setEmail] = useState(initialValues?.email ?? "");
  const [errors, setErrors] = useState<PaperbackFieldErrors>(initialErrors ?? {});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<PaperbackState>(initialState ?? { kind: "idle" });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBanner(null);
    const website = (e.currentTarget.elements.namedItem("website") as HTMLInputElement | null)?.value ?? "";
    setBusy(true);
    let res: SubmitResult;
    try {
      res = await submit({ slug, name, email, src, website });
    } catch {
      res = { status: "error", kind: "server" };
    }
    setBusy(false);
    if (res.status === "saved") {
      setState({ kind: "thanks", firstName: name.trim().split(/\s+/)[0] ?? "", email: email.trim().toLowerCase() });
      return;
    }
    if (res.status === "already") {
      setState({ kind: "already", email: email.trim().toLowerCase() });
      return;
    }
    if (res.kind === "invalid") {
      setErrors(res.fields);
      return;
    }
    setErrors({});
    setBanner(paperbackErrorCopy(res.kind));
  }

  const done = state.kind !== "idle";

  return (
    <section aria-labelledby={`${uid}-h`} data-paperback="" data-state={state.kind} className="mt-10 border border-ink bg-white">
      <div className="flex gap-4 p-4">
        <div className="w-[72px] shrink-0 self-start sm:w-24">
          <CoverImage src={coverSrc} title={title} compact className="border border-ink" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap gap-1.5">
            <span className="chip">Printed paperback</span>
            <span className="chip" data-active="true">Expected in {expected}</span>
          </div>
          <h2 id={`${uid}-h`} className="mt-2 font-display text-[22px] font-black uppercase leading-[1.05] text-ink">Want it in print?</h2>
        </div>
      </div>

      <div className="space-y-3 border-t border-rule px-4 pb-4 pt-3">
        <p className="text-[14px] leading-relaxed text-[color:var(--text-secondary)]">
          The paperback has the same cover and is expected in {expected}. Tell us you&apos;re interested and we&apos;ll email you the payment window once copies can be bought and the final price is set.
        </p>
        <p className="text-[13px] leading-snug text-ink">
          <strong>Around {formatZar(indicativeCents)}</strong>, but that isn&apos;t final. Nothing to pay now.
        </p>

        {state.kind === "thanks" && (
          <Notice tone="good">
            <strong className="block text-ink">Thank you{state.firstName ? `, ${state.firstName}` : ""}. You&apos;re on the list.</strong>
            We&apos;ll email <span className="break-all font-medium text-ink">{state.email}</span> when the payment window opens. There&apos;s nothing else to do, and you haven&apos;t been charged.
          </Notice>
        )}
        {state.kind === "already" && (
          <Notice tone="good">
            <strong className="block text-ink">You&apos;re already on the list.</strong>
            We have <span className="break-all font-medium text-ink">{state.email}</span> and will email you when the payment window opens. There&apos;s nothing more to do.
          </Notice>
        )}

        {!done && !open && (
          <PrimaryButton type="button" aria-expanded={false} aria-controls={`${uid}-form`} onClick={() => setOpen(true)}>
            I&apos;m interested
          </PrimaryButton>
        )}

        {!done && open && (
          <form id={`${uid}-form`} onSubmit={onSubmit} noValidate className="space-y-3">
            <Field label="Your name">
              <input
                name="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                maxLength={120}
                disabled={busy}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? `${uid}-name-err` : undefined}
                className={inputClass}
              />
            </Field>
            {errors.name && <p id={`${uid}-name-err`} role="alert" className="-mt-1 text-[13px] leading-snug text-destructive">{errors.name}</p>}
            <Field label="Email" hint="We'll email you here when the payment window opens.">
              <input
                name="email"
                type="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                maxLength={254}
                disabled={busy}
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? `${uid}-email-err` : undefined}
                placeholder="you@example.com"
                className={inputClass}
              />
            </Field>
            {errors.email && <p id={`${uid}-email-err`} role="alert" className="-mt-1 text-[13px] leading-snug text-destructive">{errors.email}</p>}

            {/* Honeypot: hidden from people and screen readers. */}
            <div aria-hidden="true" style={{ position: "absolute", left: -10000, width: 1, height: 1, overflow: "hidden" }}>
              <label>
                Website
                <input name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
              </label>
            </div>

            {banner && <Notice tone="bad">{banner}</Notice>}

            <PrimaryButton type="submit" disabled={busy}>
              {busy ? "Adding you…" : "Add me to the list"}
            </PrimaryButton>
            <p className="text-[12px] leading-snug text-[color:var(--text-tertiary)]">
              We&apos;ll only use your email to tell you about the paperback.
            </p>
            <Link href="/legal/consent" className="inline-flex min-h-11 items-center text-[13px] font-medium text-ink underline underline-offset-2">
              How we use your details
            </Link>
          </form>
        )}
      </div>
    </section>
  );
}
