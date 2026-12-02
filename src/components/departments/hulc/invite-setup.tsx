"use client";

/**
 * Invites: the captain's invite form, the invite-sent view with the WhatsApp message,
 * and the invited person's first sign-in (/setup) with email + password.
 * The Google button is off by default and renders nothing until showGoogle is true.
 */
import { useId, useState, type FormEvent } from "react";
import { normaliseZaMobile, type FieldErrors } from "./connect-validate";
import { INVITE, ROLE_HINT, ROLE_LABEL, SETUP } from "./copy";
import type { HulcUiCode as HulcErrorCode } from "./errors";
import { ErrorBanner, ErrorSummary, FieldError, Masthead, PhoneField, TextField, cx } from "./parts";
import styles from "./hulc.module.css";
import { waLink } from "./whatsapp";
import type { CampusOption, InviteDraft, InviteRole, InviteSent, NightOption, SetupInfo } from "./view-models";

const INVITE_ROLES: readonly InviteRole[] = ["host", "core_team", "follow_up_helper"];

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface InviteFormDraft {
  role: InviteRole | null;
  name: string;
  phone: string;
  email: string;
  campusId: string;
  nightId: string;
}

export type InviteField = "role" | "name" | "phone" | "email" | "campusId" | "nightId";

export function emailLooksOk(value: string): boolean {
  const trimmed = value.trim();
  const at = trimmed.indexOf("@");
  return at > 0 && trimmed.indexOf("@", at + 1) === -1 && trimmed.slice(at + 1).includes(".") && !/\s/.test(trimmed);
}

export function validateInvite(draft: InviteFormDraft): FieldErrors<InviteField> {
  const errors: FieldErrors<InviteField> = {};
  if (!draft.role) errors.role = "missing_role";
  if (!draft.name.trim()) errors.name = "missing_name";
  const phone = normaliseZaMobile(draft.phone);
  if (!phone.ok) errors.phone = phone.code;
  if (!emailLooksOk(draft.email)) errors.email = "invalid_email";
  if (!draft.campusId) errors.campusId = "missing_campus";
  if (draft.role === "host" && !draft.nightId) errors.nightId = "missing_night";
  return errors;
}

export function toInviteDraft(draft: InviteFormDraft): InviteDraft | null {
  if (Object.keys(validateInvite(draft)).length > 0 || !draft.role) return null;
  const phone = normaliseZaMobile(draft.phone);
  if (!phone.ok) return null;
  return {
    role: draft.role,
    name: draft.name.trim(),
    phoneE164: phone.e164,
    email: draft.email.trim().toLowerCase(),
    campusId: draft.campusId,
    nightId: draft.role === "host" ? draft.nightId : null,
  };
}

// ---------------------------------------------------------------------------
// Invite form (captain)
// ---------------------------------------------------------------------------

export interface InviteFormProps {
  campuses: CampusOption[];
  nights: NightOption[];
  defaultCampusId: string;
  onSubmit: (draft: InviteDraft) => void;
  sending?: boolean;
  errorCode?: unknown;
}

const INVITE_ORDER: readonly InviteField[] = ["role", "name", "phone", "email", "campusId", "nightId"];

export function InviteForm({ campuses, nights, defaultCampusId, onSubmit, sending = false, errorCode }: InviteFormProps) {
  const uid = useId();
  const [draft, setDraft] = useState<InviteFormDraft>({
    role: null,
    name: "",
    phone: "",
    email: "",
    campusId: defaultCampusId,
    nightId: "",
  });
  const [errors, setErrors] = useState<FieldErrors<InviteField>>({});
  const [attempted, setAttempted] = useState(false);
  const ids: Record<InviteField, string> = {
    role: `${uid}-role`,
    name: `${uid}-name`,
    phone: `${uid}-phone`,
    email: `${uid}-email`,
    campusId: `${uid}-campus`,
    nightId: `${uid}-night`,
  };

  function update(patch: Partial<InviteFormDraft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (attempted) setErrors(validateInvite(next));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    setAttempted(true);
    const found = validateInvite(draft);
    setErrors(found);
    const ready = toInviteDraft(draft);
    if (ready) onSubmit(ready);
  }

  const summary = INVITE_ORDER.filter((f) => errors[f]).map((f) => ({ fieldId: ids[f], code: errors[f]! }));

  return (
    <main className={styles.screen}>
      <form className={styles.stack} onSubmit={submit} noValidate aria-busy={sending || undefined}>
        <Masthead eyebrow={INVITE.eyebrow} title={INVITE.title} lede={INVITE.lede} />
        <ErrorSummary items={summary} />

        <fieldset id={ids.role} className={styles.field}>
          <legend className={styles.label}>{INVITE.role}</legend>
          <div className={cx(styles.radioPair, styles.radioStack)}>
            {INVITE_ROLES.map((role) => (
              <label key={role} className={styles.radio}>
                <input
                  type="radio"
                  name={ids.role}
                  value={role}
                  checked={draft.role === role}
                  onChange={() => update({ role })}
                />
                <span className={styles.radioText}>
                  <span>{ROLE_LABEL[role]}</span>
                  <span className={styles.radioHint}>{ROLE_HINT[role]}</span>
                </span>
              </label>
            ))}
          </div>
          <FieldError id={`${ids.role}-error`} code={errors.role} />
        </fieldset>

        <TextField id={ids.name} label={INVITE.name} value={draft.name} onChange={(name) => update({ name })} errorCode={errors.name} />
        <PhoneField id={ids.phone} label={INVITE.whatsapp} value={draft.phone} onChange={(phone) => update({ phone })} errorCode={errors.phone} />
        <TextField
          id={ids.email}
          label={INVITE.email}
          hint={INVITE.emailHint}
          type="email"
          inputMode="email"
          autoComplete="off"
          maxLength={320}
          value={draft.email}
          onChange={(email) => update({ email })}
          errorCode={errors.email}
        />
        <SelectField
          id={ids.campusId}
          label={INVITE.campus}
          value={draft.campusId}
          options={campuses.map((c) => ({ id: c.id, label: c.name }))}
          onChange={(campusId) => update({ campusId })}
          errorCode={errors.campusId}
        />
        {draft.role === "host" ? (
          <SelectField
            id={ids.nightId}
            label={INVITE.night}
            value={draft.nightId}
            placeholder={INVITE.nightPick}
            options={nights}
            onChange={(nightId) => update({ nightId })}
            errorCode={errors.nightId}
          />
        ) : null}

        {errorCode ? <ErrorBanner code={errorCode} /> : null}

        <button type="submit" className={styles.primary} disabled={sending}>
          {sending ? INVITE.sending : INVITE.send}
        </button>
      </form>
    </main>
  );
}

function SelectField({
  id,
  label,
  value,
  options,
  onChange,
  errorCode,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  options: ReadonlyArray<{ id: string; label: string }>;
  onChange: (value: string) => void;
  errorCode?: HulcErrorCode;
  placeholder?: string;
}) {
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <select
        id={id}
        className={cx(styles.input, errorCode && styles.inputError)}
        value={value}
        aria-invalid={errorCode ? true : undefined}
        aria-describedby={errorCode ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {placeholder ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      <FieldError id={`${id}-error`} code={errorCode} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Invite sent
// ---------------------------------------------------------------------------

export interface InviteSentViewProps {
  invite: InviteSent;
  /** The invitee's number, for the "Open WhatsApp" link. */
  phoneE164: string | null;
  onCopyLink: (link: string) => void;
  copied?: boolean;
  onDone: () => void;
}

export function InviteSentView({ invite, phoneE164, onCopyLink, copied = false, onDone }: InviteSentViewProps) {
  const href = waLink(phoneE164, invite.message);
  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={INVITE.eyebrow} title={INVITE.sentTitle} lede={INVITE.sentBody} />
        <section className={styles.stackTight}>
          <span className={styles.label}>{INVITE.message}</span>
          <p className={styles.messagePreview}>{invite.message}</p>
          <p className={styles.hint}>{INVITE.expires(invite.expiresLabel)}</p>
        </section>
        {href ? (
          <a className={styles.primary} href={href} target="_blank" rel="noopener noreferrer">
            {INVITE.openWhatsapp}
          </a>
        ) : null}
        <button type="button" className={styles.secondary} onClick={() => onCopyLink(invite.link)}>
          {copied ? INVITE.copied : INVITE.copyLink}
        </button>
        <button type="button" className={styles.link} onClick={onDone}>
          {INVITE.done}
        </button>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// First sign-in (/setup)
// ---------------------------------------------------------------------------

export interface SetupViewProps {
  setup: SetupInfo;
  onSubmit: (credentials: { email: string; password: string }) => void;
  /** Google sign-in is hidden for now. When false (the default) nothing is rendered for it. */
  showGoogle?: boolean;
  onGoogle?: () => void;
  sending?: boolean;
  errorCode?: unknown;
}

export const PASSWORD_MIN = 8;

export function SetupView({ setup, onSubmit, showGoogle = false, onGoogle, sending = false, errorCode }: SetupViewProps) {
  const uid = useId();
  const [email, setEmail] = useState(setup.email);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors<"email" | "password">>({});

  if (setup.state === "expired") {
    return (
      <main className={styles.screen}>
        <div className={styles.stack}>
          <Masthead eyebrow={SETUP.eyebrow} title={SETUP.expiredTitle} lede={SETUP.expiredBody} />
        </div>
      </main>
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    const found: FieldErrors<"email" | "password"> = {};
    if (!emailLooksOk(email)) found.email = "invalid_email";
    if (password.length < PASSWORD_MIN) found.password = "missing_password";
    setErrors(found);
    if (Object.keys(found).length === 0) onSubmit({ email: email.trim().toLowerCase(), password });
  }

  return (
    <main className={styles.screen}>
      <form className={styles.stack} onSubmit={submit} noValidate aria-busy={sending || undefined}>
        <Masthead
          eyebrow={SETUP.eyebrow}
          title={SETUP.title(setup.invitedName)}
          lede={SETUP.body(ROLE_LABEL[setup.role], setup.campusName)}
        />
        {setup.state === "email_mismatch" ? (
          <div className={cx(styles.banner, styles.bannerWarn)} role="alert" data-testid="email-mismatch">
            <strong>{SETUP.mismatchTitle}</strong>
            <br />
            {SETUP.mismatchBody(setup.email)}
          </div>
        ) : null}
        <TextField
          id={`${uid}-email`}
          label={SETUP.email}
          type="email"
          inputMode="email"
          autoComplete="email"
          maxLength={320}
          value={email}
          onChange={setEmail}
          errorCode={errors.email}
        />
        <TextField
          id={`${uid}-password`}
          label={SETUP.password}
          hint={SETUP.passwordHint}
          type="password"
          autoComplete="new-password"
          maxLength={200}
          value={password}
          onChange={setPassword}
          errorCode={errors.password}
        />
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        <button type="submit" className={styles.primary} disabled={sending}>
          {sending ? SETUP.submitting : SETUP.submit}
        </button>
        {showGoogle ? (
          <>
            <p className={cx(styles.mono, styles.stageCaption)}>{SETUP.or}</p>
            <button type="button" className={styles.secondary} onClick={onGoogle} data-testid="google-sign-in">
              {SETUP.google}
            </button>
          </>
        ) : null}
      </form>
    </main>
  );
}
