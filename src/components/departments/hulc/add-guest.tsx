"use client";

/**
 * Host: add a guest they met tonight (HulcAddGuestBody, adults only in phase 1). "They"
 * wording throughout. "They'd rather not share a number" disables the number field: the
 * guest counts for the night but does not reach the inbox.
 *
 * After saving: HulcAddGuestResult decides the screen. outcome "matched" is the
 * "already known" banner (with the owner's name when there is one); noContact says they
 * won't reach the inbox. "queued" is the outbox (no signal).
 */
import { useEffect, useId, useState, type FormEvent } from "react";
import { HULC_RESPONSES, type HulcAddGuestBody, type HulcAddGuestResult, type HulcResponse } from "@/lib/hulc/contract";
import {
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
import { fieldErrorCode } from "./errors";
import { ErrorBanner, ErrorSummary, FieldError, Masthead, PhoneField, TextField, Toggles, cx } from "./parts";
import styles from "./hulc.module.css";

export type AddGuestState = "editing" | "saving" | "saved" | "queued";

export interface AddGuestProps {
  state: AddGuestState;
  /** One per guest; the parent makes a new one for "Add another". */
  idempotencyKey: string;
  onSave: (body: HulcAddGuestBody) => void;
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
}

const OPTIONS = HULC_RESPONSES.map((key) => ({ key, label: TONIGHT_LABEL_THEY[key] }));
const FIELDS: ReadonlySet<string> = new Set(GUEST_FIELD_ORDER);

function serverErrors(keys: readonly string[] | undefined): FieldErrors<GuestField> {
  const out: FieldErrors<GuestField> = {};
  for (const key of keys ?? []) if (FIELDS.has(key)) out[key as GuestField] = fieldErrorCode(key);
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
}: AddGuestProps) {
  const uid = useId();
  const [draft, setDraft] = useState<GuestDraft>(emptyGuestDraft);
  const [errors, setErrors] = useState<FieldErrors<GuestField>>({});
  const [fromServer, setFromServer] = useState<FieldErrors<GuestField>>(() => serverErrors(serverFieldKeys));
  const [attempted, setAttempted] = useState(false);

  useEffect(() => {
    setFromServer(serverErrors(serverFieldKeys));
  }, [serverFieldKeys]);

  if (state === "saved" || state === "queued") {
    const matched = state === "saved" && result?.outcome === "matched";
    const title =
      state === "queued" ? GUEST.queuedTitle(savedName) : matched ? GUEST.matchedTitle(savedName) : GUEST.savedTitle(savedName);
    const body =
      state === "queued"
        ? GUEST.queuedBody
        : matched
          ? result?.ownerName
            ? GUEST.matchedOwner(result.ownerName)
            : GUEST.matchedNoOwner
          : result?.noContact
            ? GUEST.savedNoContact
            : GUEST.savedBody;
    const tone = state === "queued" || matched ? styles.bannerWarn : styles.bannerGood;
    return (
      <main className={styles.screen} data-state={matched ? "matched" : state}>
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
          <div className={styles.field}>
            <label className={styles.check} htmlFor={ids.consent}>
              <input
                id={ids.consent}
                type="checkbox"
                checked={draft.consent}
                aria-invalid={shown.consent ? true : undefined}
                onChange={(e) => update({ consent: e.target.checked })}
              />
              <span className={styles.checkText}>{GUEST.consent}</span>
            </label>
            <FieldError id={`${ids.consent}-error`} code={shown.consent} />
          </div>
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
