"use client";

import { INTEREST_HONEYPOT_FIELD } from "@/lib/interest/contracts";
import { useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PUBLIC_SHELL_TOKENS } from "@/components/public-form-shell";
import { interestClient, type InterestClient } from "@/lib/interest/client";
import { interestErrorCopy } from "@/lib/interest/errors";
import {
  FFSA_NEWS_JOIN_PATH,
  PRIVACY_NOTICE_PATH,
  STANDARD_FIELD_KEYS,
  type InterestFieldErrors,
  type InterestFieldKey,
  type InterestQuestion,
  type PublicInterestPage,
  type StandardFieldKey,
} from "@/lib/interest/types";
import {
  emptyPublicValues,
  fieldLabel,
  formatSast,
  toSignupInput,
  validatePublicSignup,
  type AnswerDraft,
  type PublicFormValues,
} from "@/lib/interest/validation";

const T = PUBLIC_SHELL_TOKENS;
// #D92D20 is only 4.1:1 on the black card; this pink-red passes AA.
const ERROR = "#FF8A80";

export type PublicViewState =
  | { kind: "form" }
  | { kind: "thanks"; firstName: string; contact: string; keepUpdated: boolean }
  | { kind: "already"; contact: string; signedUpAt: string | null }
  | { kind: "closed" };

/**
 * The public /interest/<slug> body: cover, title, blurb, then exactly the
 * page's form_definition (shown standard fields, questions in order, wording),
 * plus the thank-you, already-signed-up and closed states.
 */
export function InterestPublicView({
  page,
  src,
  client = interestClient,
  initialState,
  initialValues,
  initialErrors,
}: {
  page: PublicInterestPage;
  /** The ?src= tag on the link, already normalised. */
  src: string | null;
  client?: InterestClient;
  /** For tests and the screenshot harness. */
  initialState?: PublicViewState;
  initialValues?: Partial<PublicFormValues>;
  initialErrors?: InterestFieldErrors;
}) {
  const def = page.formDefinition;
  const w = def.wording;
  const [state, setState] = useState<PublicViewState>(initialState ?? { kind: "form" });
  const [values, setValues] = useState<PublicFormValues>({ ...emptyPublicValues(), ...initialValues });
  const [errors, setErrors] = useState<InterestFieldErrors>(initialErrors ?? {});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const honeypot = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  function setField(k: StandardFieldKey, v: string) {
    setValues((s) => ({ ...s, fields: { ...s.fields, [k]: v } }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  }
  function setAnswer(id: string, v: AnswerDraft) {
    setValues((s) => ({ ...s, answers: { ...s.answers, [id]: v } }));
    setErrors((e) => ({ ...e, [`q:${id}`]: undefined }));
  }

  function focusFirstError(errs: InterestFieldErrors) {
    const first = Object.keys(errs).find((k) => errs[k as InterestFieldKey]);
    if (!first) return;
    window.requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus());
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBanner(null);
    const errs = validatePublicSignup(def, values);
    setErrors(errs);
    if (Object.keys(errs).length) return focusFirstError(errs);
    setBusy(true);
    const input = toSignupInput(def, values, src, honeypot.current?.value ?? "");
    const res = await client.submitSignup(page.slug, input);
    setBusy(false);
    const contact = input.email ?? input.phone ?? "";
    if (res.ok) {
      setState(
        res.data.status === "already_signed_up"
          ? { kind: "already", contact, signedUpAt: res.data.signedUpAt || null }
          : { kind: "thanks", firstName: input.firstName, contact, keepUpdated: input.keepUpdated === true }
      );
      window.scrollTo?.({ top: 0 });
      return;
    }
    const err = res.error;
    if (err.kind === "closed") return setState({ kind: "closed" });
    if (err.kind === "already_signed_up") return setState({ kind: "already", contact, signedUpAt: null });
    if (err.fields) {
      setErrors(err.fields);
      focusFirstError(err.fields);
    }
    setBanner(interestErrorCopy(err, "public_submit"));
  }

  if (state.kind === "closed") return <InterestClosedView title={page.title} closedMessage={w.closed_message} />;

  return (
    <div data-interest-public="" data-state={state.kind}>
      <InterestFormStyles />
      {page.coverImageUrl && state.kind === "form" && <Cover url={page.coverImageUrl} />}

      {state.kind === "form" && (
        <>
          <Header eyebrow="Interest sign-up" title={page.title} />
          {page.blurb && <p style={blurbStyle}>{page.blurb}</p>}
          <form ref={formRef} onSubmit={submit} noValidate className="ffsa-public interest-form" style={{ display: "grid", gap: 18 }}>
            {STANDARD_FIELD_KEYS.filter((k) => def.fields[k].show).map((k) => (
              <Field key={k} id={k} label={fieldLabel(def, k)} optional={!def.fields[k].required} error={errors[k]}>
                {(a) => (
                  <input
                    {...a}
                    data-field={k}
                    value={values.fields[k]}
                    onChange={(e) => setField(k, e.target.value)}
                    maxLength={k === "email" ? 254 : 120}
                    {...FIELD_INPUT[k]}
                  />
                )}
              </Field>
            ))}

            {def.questions.map((q) => (
              <QuestionInput key={q.id} q={q} value={values.answers[q.id]} error={errors[`q:${q.id}`]} onChange={(v) => setAnswer(q.id, v)} />
            ))}

            <label data-consent="" style={consentRow}>
              <input type="checkbox" checked={values.keepUpdated} onChange={(e) => setValues((s) => ({ ...s, keepUpdated: e.target.checked }))}
                style={{ width: 22, height: 22, margin: "2px 0 0", flexShrink: 0, accentColor: T.yellow }} />
              <span>
                <span style={{ display: "block", fontSize: 15, fontWeight: 700, color: T.text, lineHeight: 1.35 }}>{w.consent_label}</span>
                <span style={{ display: "block", marginTop: 4, fontSize: 13, color: T.textDim, lineHeight: 1.5 }}>
                  {w.consent_help?.trim() ? `${w.consent_help.trim()} ` : ""}Optional. You can sign up without ticking this.
                </span>
              </span>
            </label>

            {/* Honeypot: hidden from people and screen readers. */}
            <div aria-hidden="true" style={{ position: "absolute", left: -10000, width: 1, height: 1, overflow: "hidden" }}>
              <label>Website<input ref={honeypot} name={INTEREST_HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" defaultValue="" /></label>
            </div>

            {banner && (
              <p role="alert" style={{ margin: 0, padding: "12px 14px", border: `1px solid ${ERROR}`, color: ERROR, fontSize: 14, lineHeight: 1.5 }}>
                {banner}
              </p>
            )}

            <button type="submit" disabled={busy} style={{ ...primaryButton, opacity: busy ? 0.6 : 1 }}>
              {busy ? "Signing you up…" : w.submit_label}
            </button>
            <PrivacyLine />
          </form>
        </>
      )}

      {state.kind === "thanks" && (
        <StateBlock icon="check" eyebrow={page.title} title={state.firstName ? `Thanks, ${state.firstName}!` : "Thanks!"}>
          <p style={stateBody}>{w.success_message}</p>
          {state.contact && (
            <p style={{ ...stateBody, marginTop: 10 }}>
              Signed up as <strong style={{ color: T.text, overflowWrap: "anywhere" }}>{state.contact}</strong>.
              {state.keepUpdated ? " We'll keep you updated about this." : " You didn't tick “keep me updated”, so you won't get marketing emails about this."}
            </p>
          )}
          <PrivacyLine center />
        </StateBlock>
      )}

      {state.kind === "already" && (
        <StateBlock icon="check" eyebrow={page.title} title="You're already signed up">
          <p style={stateBody}>
            {state.contact ? <strong style={{ color: T.text, overflowWrap: "anywhere" }}>{state.contact}</strong> : "You"} {state.contact ? "is" : "are"} already on the list
            {state.signedUpAt ? ` since ${formatSast(state.signedUpAt, false)}` : ""}. We&apos;ve kept the answers you gave the first time. There&apos;s nothing more you need to do.
          </p>
          <PrivacyLine center />
        </StateBlock>
      )}
    </div>
  );
}

/** Closed page: the page's own title and closed message, plus Join FFSA News. */
export function InterestClosedView({ title, closedMessage }: { title: string; closedMessage: string }) {
  return (
    <div data-interest-public="" data-state="closed">
      <StateBlock icon="lock" eyebrow={title} title="Sign-ups are closed">
        <p style={stateBody}>{closedMessage}</p>
        <p style={{ ...stateBody, marginTop: 10 }}>You can still hear what&apos;s coming up from Fire &amp; Fragrance South Africa.</p>
        <a href={FFSA_NEWS_JOIN_PATH} style={{ ...primaryButton, display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none", marginTop: 22, boxSizing: "border-box" }}>
          Join FFSA News
        </a>
        <PrivacyLine center />
      </StateBlock>
    </div>
  );
}

const FIELD_INPUT: Record<StandardFieldKey, React.InputHTMLAttributes<HTMLInputElement>> = {
  first_name: { autoComplete: "given-name" },
  last_name: { autoComplete: "family-name" },
  email: { type: "email", inputMode: "email", autoComplete: "email", autoCapitalize: "none", spellCheck: false },
  phone: { type: "tel", inputMode: "tel", autoComplete: "tel", placeholder: "082 000 0000" },
};

function QuestionInput({ q, value, error, onChange }: { q: InterestQuestion; value: AnswerDraft | undefined; error?: string; onChange: (v: AnswerDraft) => void }) {
  const key = `q:${q.id}`;
  if (q.type === "single_choice" || q.type === "yes_no" || q.type === "multi_choice") {
    const opts = q.type === "yes_no" ? [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] : (q.options ?? []);
    const multi = q.type === "multi_choice";
    const arr = Array.isArray(value) ? value : [];
    return (
      <ChoiceField name={key} legend={q.label} help={q.help} optional={!q.required} error={error} inline={q.type === "yes_no"} multi={multi}
        options={opts} isOn={(v) => (multi ? arr.includes(v) : value === v)}
        onToggle={(v) => onChange(multi ? (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]) : v)} />
    );
  }
  const str = typeof value === "string" ? value : "";
  return (
    <Field id={key} label={q.label} help={q.help} optional={!q.required} error={error}>
      {(a) =>
        q.type === "textarea" ? (
          <textarea {...a} data-field={key} rows={4} value={str} maxLength={2000} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <input {...a} data-field={key} value={str} onChange={(e) => onChange(e.target.value)}
            {...(q.type === "number" ? { inputMode: "decimal" as const } : q.type === "date" ? { type: "date" } : { maxLength: 2000 })} />
        )
      }
    </Field>
  );
}

function Cover({ url }: { url: string }) {
  return (
    <div className="interest-cover" style={{ borderBottom: `3px solid ${T.yellow}`, background: "#111" }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- staff-uploaded cover on any storage host */}
      <img src={url} alt="" style={{ display: "block", width: "100%", aspectRatio: "20 / 9", objectFit: "cover" }} />
    </div>
  );
}

function Header({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <p style={eyebrowStyle}>{eyebrow}</p>
      <h1 style={headingStyle}>{title}</h1>
    </div>
  );
}

function StateBlock({ icon, eyebrow, title, children }: { icon: "check" | "lock"; eyebrow: string; title: string; children: ReactNode }) {
  return (
    <div style={{ textAlign: "center", padding: "6px 0" }} role="status">
      <div aria-hidden="true" style={{ width: 56, height: 56, margin: "0 auto 18px", display: "flex", alignItems: "center", justifyContent: "center", background: icon === "check" ? T.yellow : "transparent", border: `2px solid ${T.yellow}` }}>
        {icon === "check" ? (
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="3"><path d="M4 12.5l5 5L20 6.5" /></svg>
        ) : (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={T.yellow} strokeWidth="2.2"><rect x="5" y="11" width="14" height="10" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>
        )}
      </div>
      <p style={{ ...eyebrowStyle, overflowWrap: "anywhere" }}>{eyebrow}</p>
      <h1 style={{ ...headingStyle, fontSize: "2rem" }}>{title}</h1>
      <div style={{ marginTop: 14 }}>{children}</div>
    </div>
  );
}

function PrivacyLine({ center }: { center?: boolean }) {
  return (
    <p style={{ margin: center ? "18px 0 0" : 0, fontSize: 13, lineHeight: 1.5, color: T.textDim, textAlign: center ? "center" : undefined }}>
      How we use your details:{" "}
      <a href={PRIVACY_NOTICE_PATH} target="_blank" rel="noopener" style={{ color: T.text, textDecoration: "underline", textUnderlineOffset: 3, display: "inline-flex", alignItems: "center", minHeight: 44 }}>
        Privacy notice
      </a>
    </p>
  );
}

type A11y = { id: string; "aria-invalid"?: boolean; "aria-describedby"?: string; "aria-required"?: boolean };

function Field({ id, label, help, optional, error, children }: { id: string; label: string; help?: string; optional?: boolean; error?: string; children: (a: A11y) => ReactNode }) {
  const uid = useId();
  const inputId = `${uid}-${id}`;
  const errId = `${inputId}-err`;
  const helpId = `${inputId}-help`;
  const describedBy = [help ? helpId : "", error ? errId : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label htmlFor={inputId} style={labelStyle}>
        {label}
        {optional && <span style={{ color: T.textDimmer, fontWeight: 600 }}> · optional</span>}
      </label>
      {help && <p id={helpId} style={helpStyle}>{help}</p>}
      {children({ id: inputId, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy, "aria-required": optional ? undefined : true })}
      {error && <p id={errId} style={errorStyle}>{error}</p>}
    </div>
  );
}

function ChoiceField({ name, legend, help, optional, error, options, isOn, onToggle, inline, multi }: {
  name: string; legend: string; help?: string; optional: boolean; error?: string; options: { value: string; label: string }[];
  isOn: (v: string) => boolean; onToggle: (v: string) => void; inline?: boolean; multi?: boolean;
}) {
  const uid = useId();
  const errId = `${uid}-err`;
  return (
    <fieldset aria-describedby={error ? errId : undefined} aria-invalid={error ? true : undefined} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend style={{ ...labelStyle, padding: 0 }}>
        {legend}
        {optional && <span style={{ color: T.textDimmer, fontWeight: 600 }}> · optional</span>}
      </legend>
      {help && <p style={{ ...helpStyle, marginTop: -2 }}>{help}</p>}
      <div style={{ display: "grid", gridTemplateColumns: inline ? "1fr 1fr" : "1fr", gap: 8 }}>
        {options.map((o, i) => {
          const on = isOn(o.value);
          return (
            <label key={o.value} data-choice="" style={{ ...choiceRow, borderColor: on ? T.yellow : error ? ERROR : T.borderSoft }}>
              <input type={multi ? "checkbox" : "radio"} name={`${uid}-${name}`} data-field={i === 0 ? name : undefined} checked={on} onChange={() => onToggle(o.value)}
                style={{ width: 20, height: 20, margin: 0, flexShrink: 0, accentColor: T.yellow }} />
              <span style={{ fontSize: 15, color: T.text, overflowWrap: "anywhere" }}>{o.label}</span>
            </label>
          );
        })}
      </div>
      {error && <p id={errId} style={errorStyle}>{error}</p>}
    </fieldset>
  );
}

/** Field height and focus ring, scoped to this form only. */
function InterestFormStyles() {
  return (
    <style>{`
.interest-form input:not([type="checkbox"]):not([type="radio"]), .interest-form textarea { min-height: 48px; font-size: 16px !important; }
.interest-form input[aria-invalid="true"], .interest-form textarea[aria-invalid="true"] { border-color: ${ERROR} !important; }
.interest-form label[data-consent]:focus-within, .interest-form label[data-choice]:focus-within { outline: 2px solid ${T.yellow}; outline-offset: 2px; }
[data-interest-public] .interest-cover { margin: -36px -24px 24px; }
@media (min-width: 640px) { [data-interest-public] .interest-cover { margin: -36px -36px 28px; } }
`}</style>
  );
}

const eyebrowStyle: CSSProperties = { margin: 0, fontSize: 11, letterSpacing: "0.25em", fontWeight: 700, color: T.yellow, textTransform: "uppercase" };
const headingStyle: CSSProperties = {
  margin: "8px 0 0",
  fontFamily: "var(--font-condensed, 'Arial Narrow', sans-serif)",
  fontSize: "2.1rem",
  lineHeight: 1.05,
  letterSpacing: "0.03em",
  textTransform: "uppercase",
  fontWeight: 900,
  color: T.text,
  overflowWrap: "anywhere",
};
const blurbStyle: CSSProperties = { fontSize: 15, color: T.textDim, lineHeight: 1.6, margin: "0 0 24px", whiteSpace: "pre-line" };
// Matches the shell's reclaimed <label> look so fieldset legends and labels read the same.
const labelStyle: CSSProperties = { display: "block", fontSize: 13, letterSpacing: "0.01em", textTransform: "none", fontWeight: 700, color: T.text, marginBottom: 8, lineHeight: 1.4 };
const helpStyle: CSSProperties = { margin: "0 0 8px", fontSize: 13, color: T.textDimmer, lineHeight: 1.45 };
const errorStyle: CSSProperties = { margin: "8px 0 0", fontSize: 13, color: ERROR, lineHeight: 1.45 };
const consentRow: CSSProperties = { display: "flex", gap: 14, alignItems: "flex-start", padding: "14px 14px", minHeight: 44, border: `1px solid ${T.borderSoft}`, background: T.cardElev, cursor: "pointer", textTransform: "none", letterSpacing: "normal" };
const choiceRow: CSSProperties = { display: "flex", gap: 12, alignItems: "center", minHeight: 48, padding: "10px 14px", border: "1px solid", background: T.cardElev, cursor: "pointer", textTransform: "none", letterSpacing: "normal", margin: 0 };
const primaryButton: CSSProperties = {
  width: "100%",
  minHeight: 52,
  padding: "14px 16px",
  background: T.yellow,
  color: "#000",
  border: "none",
  fontSize: 13,
  fontWeight: 800,
  letterSpacing: "0.18em",
  textTransform: "uppercase",
  cursor: "pointer",
};
const stateBody: CSSProperties = { margin: 0, fontSize: 15, color: T.textDim, lineHeight: 1.6 };
