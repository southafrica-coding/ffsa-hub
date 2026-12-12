"use client";

/**
 * The public connect card. It builds the request body (HulcConnectAdultBody /
 * HulcConnectMinorBody) and hands it to onSubmit; it never fetches.
 *
 * Under 18 ("No" to the age question) switches to a short form: name, optional surname,
 * school or campus, and an OPTIONAL parent / guardian. With nothing entered the card
 * still sends; once a guardian name, number or relationship is entered, their name and
 * WhatsApp number are both needed. The "my parent / guardian is aware" tick is optional and its wording
 * is a placeholder. No "Tonight I…" answers, no prayer field and no consent for under-18s.
 *
 * The header names the campus and night (HulcConnectCardInfo, from the parent). There is no
 * campus picker: the card info names only the token's campus, so campusId is left out and the
 * server uses the token's campus.
 *
 * Cloudflare Turnstile sits above the send button. Every send carries the widget's current
 * token as turnstileToken; with no token yet the card shows "Please try the check again"
 * beside the widget and sends nothing. The parent bumps turnstileReset after each send, so
 * the next one needs a fresh token. Everything typed stays in this component's state.
 */
import { useEffect, useId, useState, type FormEvent } from "react";
import {
  HULC_GUARDIAN_RELATIONSHIPS,
  HULC_RESPONSES,
  type HulcConnectBody,
  type HulcConnectCardInfo,
  type HulcResponse,
} from "@/lib/hulc/contract";
import { dayAndTime } from "./format";
import {
  CONNECT_FIELD_ORDER,
  emptyConnectDraft,
  hasErrors,
  NAME_MAX,
  PRAYER_MAX,
  SCHOOL_MAX,
  toConnectBody,
  validateConnect,
  type ConnectDraft,
  type ConnectField,
  type FieldErrors,
} from "./connect-validate";
import { COMMON, CONNECT, RELATIONSHIP_LABEL, TONIGHT_LABEL } from "./copy";
import { fieldErrorCode, type HulcUiCode } from "./errors";
import { ErrorBanner, ErrorSummary, FieldError, Masthead, PhoneField, TextField, Toggles, YesNoField, cx } from "./parts";
import { TurnstileWidget, type TurnstileLoader } from "./turnstile-widget";
import styles from "./hulc.module.css";

export interface ConnectCardProps {
  token: string;
  /** Turnstile's public site key (from the server page). */
  siteKey: string;
  /** Campus and night names for the header. Null (no signal): a plain "HULC" header. */
  header?: HulcConnectCardInfo | null;
  onSubmit: (body: HulcConnectBody) => void;
  /** True while the parent is sending. */
  sending?: boolean;
  /** Bumped by the parent after every send: resets the widget and clears the token. */
  turnstileReset?: number;
  /** Injected in tests and the harness (a fake window.turnstile, no network). */
  turnstileLoader?: TurnstileLoader;
  /** A code from the last failed send. Mapped to fixed copy; server text is never shown. */
  submitErrorCode?: unknown;
  /** Keys of the fields the server refused. Each gets our own sentence, never the server's. */
  serverFieldKeys?: readonly string[];
}

const TONIGHT_OPTIONS = HULC_RESPONSES.map((key) => ({ key, label: TONIGHT_LABEL[key] }));
const FIELDS: ReadonlySet<string> = new Set(CONNECT_FIELD_ORDER);

function serverErrors(keys: readonly string[] | undefined): FieldErrors<ConnectField> {
  const out: FieldErrors<ConnectField> = {};
  for (const key of keys ?? []) if (FIELDS.has(key)) out[key as ConnectField] = fieldErrorCode(key);
  return out;
}

export function ConnectCard({
  token,
  siteKey,
  header = null,
  onSubmit,
  sending = false,
  turnstileReset = 0,
  turnstileLoader,
  submitErrorCode,
  serverFieldKeys,
}: ConnectCardProps) {
  const uid = useId();
  const [draft, setDraft] = useState<ConnectDraft>(emptyConnectDraft);
  const [errors, setErrors] = useState<FieldErrors<ConnectField>>({});
  const [fromServer, setFromServer] = useState<FieldErrors<ConnectField>>(() => serverErrors(serverFieldKeys));
  const [attempted, setAttempted] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [checkError, setCheckError] = useState<HulcUiCode | undefined>(undefined);

  useEffect(() => {
    setFromServer(serverErrors(serverFieldKeys));
  }, [serverFieldKeys]);

  function onToken(next: string | null) {
    setTurnstileToken(next);
    if (!next) return;
    // A fresh token answers both our own and the server's "try the check again".
    setCheckError(undefined);
    setFromServer((current) => {
      if (!current.turnstileToken) return current;
      const rest = { ...current };
      delete rest.turnstileToken;
      return rest;
    });
  }

  const ids: Record<ConnectField, string> = {
    firstName: `${uid}-first`,
    lastName: `${uid}-last`,
    whatsapp: `${uid}-whatsapp`,
    responses: `${uid}-responses`,
    prayerNeed: `${uid}-prayer`,
    isAdult: `${uid}-adult`,
    consent: `${uid}-consent`,
    school: `${uid}-school`,
    guardianName: `${uid}-guardian-name`,
    guardianWhatsapp: `${uid}-guardian-phone`,
    guardianRelationship: `${uid}-guardian-rel`,
    turnstileToken: `${uid}-check`,
  };

  function update(patch: Partial<ConnectDraft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (attempted) setErrors(validateConnect(next));
    // A field the server refused is cleared once it's edited.
    const touched = Object.keys(patch).filter((key) => key in fromServer);
    if (touched.length > 0) {
      const rest = { ...fromServer };
      for (const key of touched) delete rest[key as ConnectField];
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
    if (sending) return;
    setAttempted(true);
    const found = validateConnect(draft);
    setErrors(found);
    const check: HulcUiCode | undefined = turnstileToken ? undefined : "turnstile_retry";
    setCheckError(check);
    if (hasErrors(found) || !turnstileToken) return;
    const body = toConnectBody(draft, { token, turnstileToken });
    if (body) onSubmit(body);
  }

  const under18 = draft.isAdult === "no";
  const shown: FieldErrors<ConnectField> = { ...fromServer, ...errors };
  if (checkError) shown.turnstileToken = checkError;
  const summary = CONNECT_FIELD_ORDER.filter((field) => shown[field]).map((field) => ({
    fieldId: ids[field],
    code: shown[field]!,
  }));

  return (
    <main className={styles.screen}>
      <form className={styles.stack} onSubmit={submit} noValidate aria-busy={sending || undefined}>
        <Masthead eyebrow={CONNECT.eyebrow(header?.campusName)} title={CONNECT.title(header?.nightName)} lede={CONNECT.lede} />
        {header?.nightDate ? (
          <p className={styles.mono} data-testid="card-night-date">
            {dayAndTime(header.nightDate)}
          </p>
        ) : null}

        <ErrorSummary items={summary} />

        <TextField
          id={ids.firstName}
          label={CONNECT.firstName}
          autoComplete="given-name"
          maxLength={NAME_MAX}
          value={draft.firstName}
          onChange={(firstName) => update({ firstName })}
          errorCode={shown.firstName}
        />
        <TextField
          id={ids.lastName}
          label={CONNECT.surname}
          optional
          autoComplete="family-name"
          maxLength={NAME_MAX}
          value={draft.lastName}
          onChange={(lastName) => update({ lastName })}
          errorCode={shown.lastName}
        />

        {!under18 ? (
          <>
            <PhoneField
              id={ids.whatsapp}
              label={CONNECT.whatsapp}
              hint={CONNECT.whatsappHint}
              value={draft.whatsapp}
              onChange={(whatsapp) => update({ whatsapp })}
              errorCode={shown.whatsapp}
            />
            <div id={ids.responses}>
              <Toggles
                legend={CONNECT.tonightTitle}
                hint={CONNECT.tonightHint}
                options={TONIGHT_OPTIONS}
                selected={draft.responses}
                onToggle={toggle}
              />
              <FieldError id={`${ids.responses}-error`} code={shown.responses} />
            </div>
            {draft.responses.includes("need_prayer") ? (
              <TextField
                id={ids.prayerNeed}
                label={CONNECT.prayerLabel}
                hint={CONNECT.prayerHint}
                optional
                multiline
                maxLength={PRAYER_MAX}
                value={draft.prayerNeed}
                onChange={(prayerNeed) => update({ prayerNeed })}
                errorCode={shown.prayerNeed}
              />
            ) : null}
          </>
        ) : null}

        <YesNoField
          id={ids.isAdult}
          legend={CONNECT.adultQuestion}
          value={draft.isAdult}
          onChange={(isAdult) => update({ isAdult })}
          errorCode={shown.isAdult}
        />

        {under18 ? (
          <>
            <p className={styles.banner} role="status">
              {CONNECT.under18Banner}
            </p>
            <TextField
              id={ids.school}
              label={CONNECT.school}
              maxLength={SCHOOL_MAX}
              value={draft.school}
              onChange={(school) => update({ school })}
              errorCode={shown.school}
            />
            <fieldset className={styles.field} data-testid="guardian-fields">
              <legend className={styles.label}>{CONNECT.guardianTitle}</legend>
              <p className={styles.hint}>{CONNECT.guardianHint}</p>
              <div className={styles.stack}>
                <TextField
                  id={ids.guardianName}
                  label={CONNECT.guardianName}
                  optional
                  maxLength={NAME_MAX}
                  value={draft.guardianName}
                  onChange={(guardianName) => update({ guardianName })}
                  errorCode={shown.guardianName}
                />
                <PhoneField
                  id={ids.guardianWhatsapp}
                  label={CONNECT.guardianWhatsapp}
                  optional
                  value={draft.guardianWhatsapp}
                  onChange={(guardianWhatsapp) => update({ guardianWhatsapp })}
                  errorCode={shown.guardianWhatsapp}
                />
                <fieldset id={ids.guardianRelationship} className={styles.field}>
                  <legend className={styles.label}>
                    {CONNECT.guardianRelationship}
                    <span className={styles.optional}>({COMMON.optional})</span>
                  </legend>
                  <div className={cx(styles.radioPair, styles.radioStack)}>
                    {HULC_GUARDIAN_RELATIONSHIPS.map((key) => (
                      <label key={key} className={styles.radio}>
                        <input
                          type="radio"
                          name={ids.guardianRelationship}
                          value={key}
                          checked={draft.guardianRelationship === key}
                          onChange={() => update({ guardianRelationship: key })}
                        />
                        {RELATIONSHIP_LABEL[key]}
                      </label>
                    ))}
                  </div>
                  <FieldError id={`${ids.guardianRelationship}-error`} code={shown.guardianRelationship} />
                </fieldset>
                <label className={styles.check} htmlFor={`${uid}-guardian-aware`}>
                  <input
                    id={`${uid}-guardian-aware`}
                    type="checkbox"
                    checked={draft.guardianAware}
                    onChange={(e) => update({ guardianAware: e.target.checked })}
                  />
                  <span className={styles.checkText}>
                    {CONNECT.guardianAware}
                    <span className={styles.optional}>({COMMON.optional})</span>{" "}
                    <span className={styles.placeholderTag}>{CONNECT.guardianAwareDraftNote}</span>
                  </span>
                </label>
              </div>
            </fieldset>
          </>
        ) : (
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
                {CONNECT.consent} <span className={styles.placeholderTag}>{CONNECT.consentDraftNote}</span>
              </span>
            </label>
            <FieldError id={`${ids.consent}-error`} code={shown.consent} />
          </div>
        )}

        {/* Honeypot: people never see or reach it, so it stays empty. */}
        <div className={styles.honeypot} aria-hidden="true">
          <label htmlFor={`${uid}-website`}>{CONNECT.honeypot}</label>
          <input
            id={`${uid}-website`}
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={draft.website}
            onChange={(e) => setDraft({ ...draft, website: e.target.value })}
          />
        </div>

        <TurnstileWidget
          id={ids.turnstileToken}
          siteKey={siteKey}
          onToken={onToken}
          resetSignal={turnstileReset}
          errorCode={shown.turnstileToken}
          loader={turnstileLoader}
        />

        {submitErrorCode ? <ErrorBanner code={submitErrorCode} /> : null}

        <button type="submit" className={styles.primary} disabled={sending}>
          {sending ? CONNECT.sending : under18 ? CONNECT.sendUnder18 : CONNECT.send}
        </button>
      </form>
    </main>
  );
}
