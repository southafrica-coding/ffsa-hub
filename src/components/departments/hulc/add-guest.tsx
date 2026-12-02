"use client";

/**
 * Host: add a guest they met tonight (HulcAddGuestBody, adults only in phase 1). "They"
 * wording throughout. "They'd rather not share a number" disables the number field: the
 * guest counts for the night but does not reach the inbox.
 *
 * A number needs the host's consent tick (sent as consentConfirmed: true); with no number
 * there is no tick and nothing is sent for it. Email is optional, beside a number.
 *
 * After saving there is ONE neutral saved state: the server answers 201 { outcome: "saved",
 * noContact } whether HULC knew the guest or not, so the host learns nothing about who else
 * holds a number. noContact says they won't reach the inbox. "queued" is the outbox (no
 * signal). Once saved or queued, the form's draft (surname, number, email) is wiped from
 * this screen's state; only the first name is shown back.
 */
import { useEffect, useId, useState, type FormEvent } from "react";
import { HULC_RESPONSES, type HulcAddGuestBody, type HulcAddGuestResult, type HulcResponse } from "@/lib/hulc/contract";
import {
  EMAIL_MAX,
  GUEST_FIELD_ORDER,
  NAME_MAX,
  emptyGuestDraft,
  hasErrors,
  toGuestBody,
  validateGuest,
  type FieldErrors,
  type GuestDraft,
  type GuestField,
} from "./connect-validate";
import { GUEST, TONIGHT_LABEL_THEY } from "./copy";
import { fieldErrorCode, type HulcUiCode } from "./errors";
import { ErrorBanner, ErrorSummary, FieldError, Masthead, PhoneField, TextField, Toggles, cx } from "./parts";
import styles from "./hulc.module.css";

export type AddGuestState = "editing" | "saving" | "saved" | "queued";

export interface AddGuestProps {
  state: AddGuestState;
  /** One per guest; the parent makes a new one for "Add another". */
  idempotencyKey: string;
  onSave: (body: HulcAddGuestBody & { idempotencyKey: string }) => void;
  onAddAnother: () => void;
  onBack: () => void;
  /** The server's answer, in the saved state. */
  result?: HulcAddGuestResult | null;
  /** First name of the guest just saved (saved / queued states). */
  savedName?: string;
  /** A code from the last failed save. Mapped to fixed copy. */
  errorCode?: unknown;
  /** Keys of the fields the server refused. Each gets our own sentence. */
  serverFieldKeys?: readonly string[];
  /** Our own sentence for a refused field, when the usual one doesn't fit (a 403 on the number: "Check this number."). */
  serverFieldCodes?: Readonly<Record<string, HulcUiCode>>;
}

const OPTIONS = HULC_RESPONSES.map((key) => ({ key, label: TONIGHT_LABEL_THEY[key] }));
const FIELDS: ReadonlySet<string> = new Set(GUEST_FIELD_ORDER);

/** The server names the tick consentConfirmed; the form calls it consent. */
const SERVER_FIELD: Record<string, GuestField> = { consentConfirmed: "consent" };

function serverErrors(keys: readonly string[] | undefined, codes?: Readonly<Record<string, HulcUiCode>>): FieldErrors<GuestField> {
  const out: FieldErrors<GuestField> = {};
  for (const key of keys ?? []) {
    const field = SERVER_FIELD[key] ?? key;
    const own = codes && Object.prototype.hasOwnProperty.call(codes, key) ? codes[key] : undefined;
    if (FIELDS.has(field)) out[field as GuestField] = own ?? fieldErrorCode(key);
  }
  return out;
}

export function AddGuest({
  state,
  idempotencyKey,
  onSave,
  onAddAnother,
  onBack,
  result,
  savedName = "",
  errorCode,
  serverFieldKeys,
  serverFieldCodes,
}: AddGuestProps) {
  const uid = useId();
  const [draft, setDraft] = useState<GuestDraft>(emptyGuestDraft);
  const [errors, setErrors] = useState<FieldErrors<GuestField>>({});
  const [fromServer, setFromServer] = useState<FieldErrors<GuestField>>(() => serverErrors(serverFieldKeys, serverFieldCodes));
  const [attempted, setAttempted] = useState(false);

  useEffect(() => {
    setFromServer(serverErrors(serverFieldKeys, serverFieldCodes));
  }, [serverFieldKeys, serverFieldCodes]);

  // Nothing typed is kept once the guest is saved (or handed to the outbox).
  const done = state === "saved" || state === "queued";
  useEffect(() => {
    if (done) setDraft(emptyGuestDraft());
  }, [done]);

  if (done) {
    const title = state === "queued" ? GUEST.queuedTitle(savedName) : GUEST.savedTitle(savedName);
    const body = state === "queued" ? GUEST.queuedBody : result?.noContact ? GUEST.savedNoContact : GUEST.savedBody;
    const tone = state === "queued" ? styles.bannerWarn : styles.bannerGood;
    return (
      <main className={styles.screen} data-state={state}>
        <div className={styles.stack}>
          <Masthead eyebrow={GUEST.eyebrow} title={title} />
          <p className={cx(styles.banner, tone)} role="status">
            {body}
          </p>
          <button
            type="button"
            className={styles.primary}
            onClick={() => {
              setDraft(emptyGuestDraft());
              setErrors({});
              setFromServer({});
              setAttempted(false);
              onAddAnother();
            }}
          >
            {GUEST.addAnother}
          </button>
          <button type="button" className={styles.secondary} onClick={onBack}>
            {GUEST.backToNight}
          </button>
        </div>
      </main>
    );
  }

  const saving = state === "saving";
  const ids: Record<GuestField | "noContact", string> = {
    firstName: `${uid}-first`,
    lastName: `${uid}-last`,
    whatsapp: `${uid}-phone`,
    email: `${uid}-email`,
    responses: `${uid}-responses`,
    consent: `${uid}-consent`,
    noContact: `${uid}-no-contact`,
  };

  function update(patch: Partial<GuestDraft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (attempted) setErrors(validateGuest(next));
    const touched = Object.keys(patch).filter((key) => key in fromServer);
    if (touched.length > 0) {
      const rest = { ...fromServer };
      for (const key of touched) delete rest[key as GuestField];
      setFromServer(rest);
    }
  }

  function toggle(key: HulcResponse) {
    update({
      responses: draft.responses.includes(key) ? draft.responses.filter((r) => r !== key) : [...draft.responses, key],
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setAttempted(true);
    const found = validateGuest(draft);
    setErrors(found);
    if (hasErrors(found)) return;
    const body = toGuestBody(draft, idempotencyKey);
    if (body) onSave(body);
  }

  const shown: FieldErrors<GuestField> = { ...fromServer, ...errors };
  const summary = GUEST_FIELD_ORDER.filter((f) => shown[f]).map((f) => ({ fieldId: ids[f], code: shown[f]! }));

  return (
    <main className={styles.screen}>
      <form className={styles.stack} onSubmit={submit} noValidate aria-busy={saving || undefined}>
        <Masthead eyebrow={GUEST.eyebrow} title={GUEST.title} lede={GUEST.lede} />
        <ErrorSummary items={summary} />
        <TextField
          id={ids.firstName}
          label={GUEST.firstName}
          maxLength={NAME_MAX}
          value={draft.firstName}
          onChange={(firstName) => update({ firstName })}
          errorCode={shown.firstName}
        />
        <TextField
          id={ids.lastName}
          label={GUEST.surname}
          optional
          maxLength={NAME_MAX}
          value={draft.lastName}
          onChange={(lastName) => update({ lastName })}
          errorCode={shown.lastName}
        />
        <div id={ids.responses}>
          <Toggles legend={GUEST.tonightTitle} options={OPTIONS} selected={draft.responses} onToggle={toggle} />
          <FieldError id={`${ids.responses}-error`} code={shown.responses} />
        </div>
        <label className={styles.check} htmlFor={ids.noContact}>
          <input
            id={ids.noContact}
            type="checkbox"
            checked={draft.noContact}
            onChange={(e) => update({ noContact: e.target.checked })}
          />
          <span className={styles.checkText}>{GUEST.noContact}</span>
        </label>
        {draft.noContact ? (
          <p className={cx(styles.banner, styles.bannerWarn)} role="status" data-testid="no-contact-banner">
            {GUEST.noContactBanner}
          </p>
        ) : null}
        <PhoneField
          id={ids.whatsapp}
          label={GUEST.whatsapp}
          value={draft.noContact ? "" : draft.whatsapp}
          disabled={draft.noContact}
          onChange={(whatsapp) => update({ whatsapp })}
          errorCode={draft.noContact ? undefined : shown.whatsapp}
        />
        {!draft.noContact ? (
          <>
            <TextField
              id={ids.email}
              label={GUEST.email}
              optional
              type="email"
              inputMode="email"
              autoComplete="off"
              maxLength={EMAIL_MAX}
              value={draft.email}
              onChange={(email) => update({ email })}
              errorCode={shown.email}
            />
            <div className={styles.field}>
              <label className={styles.check} htmlFor={ids.consent}>
                <input
                  id={ids.consent}
                  type="checkbox"
                  checked={draft.consent}
                  aria-invalid={shown.consent ? true : undefined}
                  aria-describedby={shown.consent ? `${ids.consent}-error` : undefined}
                  onChange={(e) => update({ consent: e.target.checked })}
                />
                <span className={styles.checkText}>
                  {GUEST.consent} <span className={styles.placeholderTag}>{GUEST.consentDraftNote}</span>
                </span>
              </label>
              <FieldError id={`${ids.consent}-error`} code={shown.consent} />
            </div>
          </>
        ) : null}

        {errorCode ? <ErrorBanner code={errorCode} /> : null}

        <button type="submit" className={styles.primary} disabled={saving}>
          {saving ? GUEST.saving : GUEST.save(draft.firstName.trim())}
        </button>
        <button type="button" className={styles.secondary} onClick={onBack}>
          {GUEST.backToNight}
        </button>
      </form>
    </main>
  );
}
