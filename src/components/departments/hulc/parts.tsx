"use client";

/** Small shared pieces for the HULC screens. Presentational only. */
import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { PHONE_MAX } from "./connect-validate";
import { COMMON } from "./copy";
import { hulcErrorMessage, type ErrorContext, type HulcUiCode } from "./errors";
import styles from "./hulc.module.css";

export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}

/** Sets --campus for left borders and tiles. Only a plain colour value is passed through. */
export function campusStyle(colour: string | null | undefined): CSSProperties | undefined {
  if (!colour || !/^(#[0-9a-fA-F]{3,8}|rgb\([\d\s,./%]+\)|hsl\([\d\s,./%deg]+\)|[a-zA-Z]+)$/.test(colour.trim())) {
    return undefined;
  }
  return { ["--campus" as string]: colour.trim() } as CSSProperties;
}

export function Masthead({
  eyebrow,
  title,
  lede,
  small,
  level = 1,
}: {
  eyebrow?: string;
  title: string;
  lede?: ReactNode;
  small?: boolean;
  level?: 1 | 2;
}) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <header>
      {eyebrow ? <p className={styles.eyebrow}>{eyebrow}</p> : null}
      <Heading className={cx(styles.title, small && styles.titleSm)}>{title}</Heading>
      {lede ? <p className={styles.lede}>{lede}</p> : null}
    </header>
  );
}

export function FieldError({ id, code }: { id: string; code: HulcUiCode | undefined }) {
  if (!code) return null;
  return (
    <p id={id} className={styles.fieldError}>
      {hulcErrorMessage(code)}
    </p>
  );
}

function describedBy(...ids: Array<string | false | undefined>): string | undefined {
  const joined = ids.filter(Boolean).join(" ");
  return joined || undefined;
}

export function TextField({
  id,
  label,
  value,
  onChange,
  optional,
  hint,
  errorCode,
  type = "text",
  autoComplete,
  inputMode,
  maxLength = 80,
  disabled,
  multiline,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
  hint?: string;
  errorCode?: HulcUiCode;
  type?: "text" | "email" | "password";
  autoComplete?: string;
  inputMode?: "text" | "email" | "tel" | "numeric";
  maxLength?: number;
  disabled?: boolean;
  multiline?: boolean;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const common = {
    id,
    value,
    disabled,
    maxLength,
    "aria-invalid": errorCode ? true : undefined,
    "aria-describedby": describedBy(hint && hintId, errorCode && errorId),
    className: cx(styles.input, "min-h-11", multiline && styles.textarea, errorCode && styles.inputError),
  };
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
        {optional ? <span className={styles.optional}>({COMMON.optional})</span> : null}
      </label>
      {hint ? (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      ) : null}
      {multiline ? (
        <textarea {...common} rows={4} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input
          {...common}
          type={type}
          autoComplete={autoComplete}
          inputMode={inputMode}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <FieldError id={errorId} code={errorCode} />
    </div>
  );
}

/**
 * WhatsApp number. The country box shows +27 (the default: a number without a country code is
 * read as South African, as Backend does); once the person types their own "+" or "00" the box
 * steps aside, and any country's number is accepted (connect-validate normaliseWhatsapp).
 */
export function PhoneField({
  id,
  label,
  value,
  onChange,
  optional,
  hint,
  errorCode,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
  hint?: string;
  errorCode?: HulcUiCode;
  disabled?: boolean;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const ownCountryCode = /^\s*(\+|00)/.test(value);
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
        {optional ? <span className={styles.optional}>({COMMON.optional})</span> : null}
      </label>
      {hint ? (
        <p id={hintId} className={styles.hint}>
          {hint}
        </p>
      ) : null}
      <div className={styles.phoneRow}>
        {/* The default country; it keeps the slot for a picker later. */}
        {ownCountryCode ? null : (
          <button
            type="button"
            className={styles.countryButton}
            aria-label={COMMON.countryButton}
            disabled={disabled}
            data-testid="country-code"
          >
            {COMMON.countryCode}
          </button>
        )}
        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          maxLength={PHONE_MAX}
          value={value}
          disabled={disabled}
          aria-invalid={errorCode ? true : undefined}
          aria-describedby={describedBy(hint && hintId, errorCode && errorId)}
          className={cx(styles.input, "min-h-11", errorCode && styles.inputError)}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      <FieldError id={errorId} code={errorCode} />
    </div>
  );
}

/** A Yes / No radio pair with nothing preselected. */
export function YesNoField({
  id,
  legend,
  value,
  onChange,
  errorCode,
}: {
  id: string;
  legend: string;
  value: "yes" | "no" | null;
  onChange: (value: "yes" | "no") => void;
  errorCode?: HulcUiCode;
}) {
  const errorId = `${id}-error`;
  return (
    <fieldset id={id} className={styles.field} aria-describedby={errorCode ? errorId : undefined}>
      <legend className={styles.label}>{legend}</legend>
      <div className={styles.radioPair}>
        {(["yes", "no"] as const).map((option) => (
          <label key={option} className={styles.radio}>
            <input
              type="radio"
              name={id}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            {option === "yes" ? COMMON.yes : COMMON.no}
          </label>
        ))}
      </div>
      <FieldError id={errorId} code={errorCode} />
    </fieldset>
  );
}

/** Multi-select toggles (role=checkbox buttons, 52px). */
export function Toggles<K extends string>({
  legend,
  hint,
  options,
  selected,
  onToggle,
}: {
  legend: string;
  hint?: string;
  options: ReadonlyArray<{ key: K; label: string }>;
  selected: readonly K[];
  onToggle: (key: K) => void;
}) {
  const legendId = useId();
  return (
    <div className={styles.field} role="group" aria-labelledby={legendId}>
      <span id={legendId} className={styles.label}>
        {legend}
      </span>
      {hint ? <p className={styles.hint}>{hint}</p> : null}
      <div className={styles.toggles}>
        {options.map((option) => {
          const on = selected.includes(option.key);
          return (
            <button
              key={option.key}
              type="button"
              role="checkbox"
              aria-checked={on}
              className={styles.toggle}
              data-key={option.key}
              onClick={() => onToggle(option.key)}
            >
              <span className={styles.toggleBox} aria-hidden="true" />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface SummaryItem {
  fieldId: string;
  code: HulcUiCode;
}

/** Lists the field errors with links to each field. Focuses itself when it appears. */
export function ErrorSummary({ items, title }: { items: SummaryItem[]; title?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = items.length > 0;
  useEffect(() => {
    if (shown) ref.current?.focus();
  }, [shown]);
  if (!shown) return null;
  return (
    <div ref={ref} className={styles.errorSummary} role="alert" tabIndex={-1} data-testid="error-summary">
      <strong>{title ?? COMMON.errorSummaryTitle(items.length)}</strong>
      <p>{COMMON.errorSummaryBody}</p>
      <ul>
        {items.map((item) => (
          <li key={item.fieldId}>
            <a href={`#${item.fieldId}`}>{hulcErrorMessage(item.code)}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A one-line error from a code, never from server text. */
export function ErrorBanner({ code, onRetry, ctx }: { code: unknown; onRetry?: () => void; ctx?: ErrorContext }) {
  return (
    <div className={cx(styles.banner, styles.bannerDanger, styles.bannerRow)} role="alert">
      <span>{hulcErrorMessage(code, ctx)}</span>
      {onRetry ? (
        <button type="button" className={styles.link} onClick={onRetry}>
          {COMMON.retry}
        </button>
      ) : null}
    </div>
  );
}

/** A bottom sheet. Escape and the Close button call onClose. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  // Focus once on open; callers pass inline onClose, so don't re-run on every render.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);
  return (
    <div className={styles.backdrop}>
      <div ref={ref} className={styles.sheet} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className={styles.sheetHead}>
          <h2 id={titleId} className={styles.sectionTitle}>
            {title}
          </h2>
          <button type="button" className={styles.link} onClick={onClose}>
            {COMMON.close}
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Pill({ tone, children }: { tone?: "overdue" | "today" | "done" | "missing" | "muted"; children: ReactNode }) {
  const toneClass =
    tone === "overdue"
      ? styles.pillOverdue
      : tone === "today"
        ? styles.pillToday
        : tone === "done"
          ? styles.pillDone
          : tone === "missing"
            ? styles.pillMissing
            : tone === "muted"
              ? styles.pillMuted
              : undefined;
  return <span className={cx(styles.pill, toneClass)}>{children}</span>;
}

export function Tile({ value, label, alert }: { value: ReactNode; label: string; alert?: boolean }) {
  return (
    <div className={cx(styles.tile, alert && styles.tileAlert)}>
      <span className={styles.tileNum}>{value}</span>
      <span className={styles.tileLabel}>{label}</span>
    </div>
  );
}
