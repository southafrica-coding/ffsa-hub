"use client";

/**
 * Invites: the captain's invite form (POST roles: HulcGrantBody), the invite-sent view
 * (HulcInviteResult: email invite only, no link or WhatsApp message comes back), and the
 * invited person's first sign-in (/setup) with email + password.
 * The Google button is off by default and renders nothing until showGoogle is true.
 */
import { useEffect, useId, useState, type FormEvent } from "react";
import type { HulcGrantBody, HulcRole } from "@/lib/hulc/contract";
import { hostNightProblem } from "@/lib/hulc/grants";
import { EMAIL_MAX, NAME_MAX, emailLooksOk, type FieldErrors } from "./connect-validate";
import { INVITE, ROLE_HINT, ROLE_LABEL, SETUP } from "./copy";
import { fieldErrorCode, type HulcUiCode as HulcErrorCode } from "./errors";
import { ErrorBanner, ErrorSummary, FieldError, Masthead, TextField, cx } from "./parts";
import styles from "./hulc.module.css";
import type { CampusOption, InviteRole, NightOption, SetupInfo } from "./view-models";

export { emailLooksOk };

const INVITE_ROLES: readonly InviteRole[] = ["host", "core_team", "follow_up_helper"];

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface InviteFormDraft {
  role: InviteRole | null;
  firstName: string;
  lastName: string;
  email: string;
  campusId: string;
  nightId: string;
}

/** Field keys are the contract's (HulcGrantBody), so server field errors map onto them. */
export type InviteField = "role" | "firstName" | "lastName" | "email" | "campusId" | "nightId";

/**
 * Why a night can't take a host, as an error code, or undefined. Backend's rule
 * (hostNightProblem in @/lib/hulc/grants): no more than 60 days ahead, and not over (the night
 * started more than 7 days ago).
 */
export function hostNightError(startsAt: string, now: number = Date.now()): HulcErrorCode | undefined {
  const problem = hostNightProblem(startsAt, now);
  if (problem === "too_far") return "host_night_too_far";
  if (problem === "ended") return "host_night_over";
  return undefined;
}

/**
 * `nights` (the picker's options) lets the host's night be checked against the 60-day rule;
 * without it only "a night is chosen" is checked.
 */
export function validateInvite(
  draft: InviteFormDraft,
  nights?: readonly Pick<NightOption, "id" | "startsAt">[],
  now: number = Date.now()
): FieldErrors<InviteField> {
  const errors: FieldErrors<InviteField> = {};
  if (!draft.role) errors.role = "missing_role";
  if (!draft.firstName.trim()) errors.firstName = "missing_name";
  if (!emailLooksOk(draft.email)) errors.email = "invalid_email";
  if (!draft.campusId) errors.campusId = "missing_campus";
  if (draft.role === "host") {
    if (!draft.nightId) errors.nightId = "missing_night";
    else if (nights) {
      const night = nights.find((n) => n.id === draft.nightId);
      const problem = night ? hostNightError(night.startsAt, now) : "missing_night";
      if (problem) errors.nightId = problem;
    }
  }
  return errors;
}

/** HulcGrantBody for a valid draft, or null. Campus scope; hosts carry their night. */
export function toGrantBody(
  draft: InviteFormDraft,
  nights?: readonly Pick<NightOption, "id" | "startsAt">[],
  now: number = Date.now()
): HulcGrantBody | null {
  if (Object.keys(validateInvite(draft, nights, now)).length > 0 || !draft.role) return null;
  const lastName = draft.lastName.trim().replace(/\s+/g, " ");
  const body: HulcGrantBody = {
    email: draft.email.trim().toLowerCase().slice(0, EMAIL_MAX),
    firstName: draft.firstName.trim().replace(/\s+/g, " ").slice(0, NAME_MAX),
    lastName: lastName ? lastName.slice(0, NAME_MAX) : null,
    role: draft.role,
    scopeType: "campus",
    campusId: draft.campusId,
  };
  if (draft.role === "host") body.nightId = draft.nightId;
  return body;
}

// ---------------------------------------------------------------------------
// Invite form (captain)
// ---------------------------------------------------------------------------

export interface InviteFormProps {
  campuses: CampusOption[];
  /** Nights a host can be added to (see hostNightOptions); the picker shows those on the chosen campus. */
  nights: NightOption[];
  defaultCampusId: string;
  onSubmit: (body: HulcGrantBody) => void;
  sending?: boolean;
  errorCode?: unknown;
  /** Keys of the fields the server refused. Each gets our own sentence. */
  serverFieldKeys?: readonly string[];
}

const INVITE_ORDER: readonly InviteField[] = ["role", "firstName", "lastName", "email", "campusId", "nightId"];
const INVITE_FIELDS: ReadonlySet<string> = new Set(INVITE_ORDER);

function serverErrors(keys: readonly string[] | undefined): FieldErrors<InviteField> {
  const out: FieldErrors<InviteField> = {};
  for (const key of keys ?? []) if (INVITE_FIELDS.has(key)) out[key as InviteField] = fieldErrorCode(key);
  return out;
}

export function InviteForm({
  campuses,
  nights,
  defaultCampusId,
  onSubmit,
  sending = false,
  errorCode,
  serverFieldKeys,
}: InviteFormProps) {
  const uid = useId();
  const [draft, setDraft] = useState<InviteFormDraft>({
    role: null,
    firstName: "",
    lastName: "",
    email: "",
    campusId: defaultCampusId,
    nightId: "",
  });
  const [errors, setErrors] = useState<FieldErrors<InviteField>>({});
  const [fromServer, setFromServer] = useState<FieldErrors<InviteField>>(() => serverErrors(serverFieldKeys));
  const [attempted, setAttempted] = useState(false);
  const ids: Record<InviteField, string> = {
    role: `${uid}-role`,
    firstName: `${uid}-first`,
    lastName: `${uid}-last`,
    email: `${uid}-email`,
    campusId: `${uid}-campus`,
    nightId: `${uid}-night`,
  };

  useEffect(() => {
    setFromServer(serverErrors(serverFieldKeys));
  }, [serverFieldKeys]);

  function update(patch: Partial<InviteFormDraft>) {
    const next = { ...draft, ...patch };
    // A night belongs to one campus: changing campus clears it.
    if (patch.campusId !== undefined && patch.campusId !== draft.campusId) next.nightId = "";
    setDraft(next);
    if (attempted) setErrors(validateInvite(next, nights));
    const touched = Object.keys(patch).filter((key) => key in fromServer);
    if (touched.length > 0) {
      const rest = { ...fromServer };
      for (const key of touched) delete rest[key as InviteField];
      setFromServer(rest);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sending) return;
    setAttempted(true);
    const now = Date.now();
    const found = validateInvite(draft, nights, now);
    setErrors(found);
    const body = toGrantBody(draft, nights, now);
    if (body) onSubmit(body);
  }

  const campusNights = nights.filter((n) => n.campusId === draft.campusId);
  const shown: FieldErrors<InviteField> = { ...fromServer, ...errors };
  const summary = INVITE_ORDER.filter((f) => shown[f]).map((f) => ({ fieldId: ids[f], code: shown[f]! }));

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
          <FieldError id={`${ids.role}-error`} code={shown.role} />
        </fieldset>

        <TextField
          id={ids.firstName}
          label={INVITE.name}
          maxLength={NAME_MAX}
          value={draft.firstName}
          onChange={(firstName) => update({ firstName })}
          errorCode={shown.firstName}
        />
        <TextField
          id={ids.lastName}
          label={INVITE.surname}
          optional
          maxLength={NAME_MAX}
          value={draft.lastName}
          onChange={(lastName) => update({ lastName })}
          errorCode={shown.lastName}
        />
        <TextField
          id={ids.email}
          label={INVITE.email}
          hint={INVITE.emailHint}
          type="email"
          inputMode="email"
          autoComplete="off"
          maxLength={EMAIL_MAX}
          value={draft.email}
          onChange={(email) => update({ email })}
          errorCode={shown.email}
        />
        <SelectField
          id={ids.campusId}
          label={INVITE.campus}
          value={draft.campusId}
          options={campuses.map((c) => ({ id: c.id, label: c.name }))}
          onChange={(campusId) => update({ campusId })}
          errorCode={shown.campusId}
        />
        {draft.role === "host" ? (
          campusNights.length > 0 ? (
            <SelectField
              id={ids.nightId}
              label={INVITE.night}
              value={draft.nightId}
              placeholder={INVITE.nightPick}
              options={campusNights}
              onChange={(nightId) => update({ nightId })}
              errorCode={shown.nightId}
            />
          ) : (
            <div id={ids.nightId} className={styles.field}>
              <span className={styles.label}>{INVITE.night}</span>
              <p className={styles.hint}>{INVITE.nightsNone}</p>
              <FieldError id={`${ids.nightId}-error`} code={shown.nightId} />
            </div>
          )
        ) : null}

        {errorCode ? (
          <>
            <ErrorBanner code={errorCode} />
            {showsDoubleCheck(errorCode) ? (
              <p className={styles.hint} data-testid="invite-double-check">
                {INVITE.doubleCheck}
              </p>
            ) : null}
          </>
        ) : null}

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

/**
 * "Double-check the email address" helps after most invite errors (a failed invite can leave an
 * account that a retry to the same email reuses). Not after the admin-link 409 or a rate limit,
 * where retrying the same address won't help.
 */
const NO_DOUBLE_CHECK: ReadonlySet<string> = new Set(["existing_login_needs_admin_link", "invite_rate_limited", "rate_limited"]);
export function showsDoubleCheck(code: unknown): boolean {
  return typeof code === "string" && !NO_DOUBLE_CHECK.has(code);
}

// ---------------------------------------------------------------------------
// Invite result (POST roles: 201 new grant, 200 already held)
// ---------------------------------------------------------------------------

export interface InviteSentViewProps {
  /** The first name the captain typed (the server sends back no name). */
  firstName: string;
  campusName: string;
  /** The role the captain picked (from the form, not the response). */
  role: HulcRole;
  onAnother: () => void;
  onDone: () => void;
  /** POST roles 200 (created=false): they already have this live grant. */
  alreadyHeld?: boolean;
}

/** 201 "Invite sent"; 200 "Already has this role". */
export function InviteSentView({ firstName, campusName, role, alreadyHeld = false, onAnother, onDone }: InviteSentViewProps) {
  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead
          eyebrow={INVITE.eyebrow}
          title={alreadyHeld ? INVITE.alreadyTitle : INVITE.sentTitle}
          lede={INVITE.sentRole(firstName, ROLE_LABEL[role], campusName)}
        />
        <p className={cx(styles.banner, styles.bannerGood)} role="status" data-testid="invite-result">
          {alreadyHeld ? INVITE.alreadyBody : INVITE.sentBody}
        </p>
        {alreadyHeld ? (
          <p className={styles.hint} data-testid="invite-double-check">
            {INVITE.doubleCheck}
          </p>
        ) : null}
        <button type="button" className={styles.primary} onClick={onAnother}>
          {INVITE.another}
        </button>
        <button type="button" className={styles.secondary} onClick={onDone}>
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
