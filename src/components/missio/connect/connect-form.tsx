"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AGE_RANGE_LABEL,
  AGE_RANGE_VALUES,
  BAPTISM_INTEREST_LABEL,
  BAPTISM_INTEREST_VALUES,
  HEARD_ABOUT_LABEL,
  HEARD_ABOUT_VALUES,
  LIFE_STAGE_LABEL,
  LIFE_STAGE_VALUES,
} from "@/lib/missio/connect-join-fields";
import { missioSkinVars } from "../access";
import { MissioApiError } from "../api";
import { missioFixedCopy } from "../errors";
import { ConnectSubmitError, connectClient, type ConnectClient } from "./client";
import { toConnectBody, validateConnect } from "./validate";
import { EMPTY_CONNECT_DRAFT, type ConnectDraft, type ConnectField, type ConnectFieldErrors, type VisitType } from "./types";
import styles from "./connect.module.css";

const VISITS: Array<{ value: VisitType; label: string }> = [
  { value: "first_time", label: "First time at Missio" },
  { value: "been_a_while", label: "First time in a while" },
  { value: "regular", label: "I come regularly" },
];

const FIELD_ORDER: ConnectField[] = [
  "name",
  "phone",
  "email",
  "visitType",
  "area",
  "wantsHouseChurch",
  "knowsSomeone",
  "knowsSomeoneNames",
  "ageRange",
  "lifeStage",
  "lifeStageOther",
  "heardAbout",
  "heardAboutOther",
  "baptized",
  "baptismInterest",
  "prayerRequest",
];

const FIELD_FOCUS: Partial<Record<ConnectField, string>> = {
  name: "input[name=name]",
  phone: "input[name=phone]",
  email: "input[name=email]",
  visitType: "input[name=visitType]",
  area: "input[name=area]",
  wantsHouseChurch: "input[name=wantsHouseChurch]",
  knowsSomeone: "input[name=knowsSomeone]",
  knowsSomeoneNames: "input[name=knowsSomeoneNames]",
  ageRange: "select[name=ageRange]",
  lifeStage: "select[name=lifeStage]",
  lifeStageOther: "input[name=lifeStageOther]",
  heardAbout: "select[name=heardAbout]",
  heardAboutOther: "input[name=heardAboutOther]",
  baptized: "input[name=baptized]",
  baptismInterest: "input[name=baptismInterest]",
  prayerRequest: "textarea[name=prayerRequest]",
};

export type ConnectFormPreview = {
  draft?: ConnectDraft;
  thanks?: boolean;
  askedForHouse?: boolean;
  fieldErrors?: ConnectFieldErrors;
  banner?: string | null;
};

export function ConnectForm({ client = connectClient, preview }: { client?: ConnectClient; preview?: ConnectFormPreview }) {
  const [draft, setDraft] = useState<ConnectDraft>(preview?.draft ?? EMPTY_CONNECT_DRAFT);
  const [fieldErrors, setFieldErrors] = useState<ConnectFieldErrors>(preview?.fieldErrors ?? {});
  const [banner, setBanner] = useState<string | null>(preview?.banner ?? null);
  const [pending, setPending] = useState(false);
  const [thanks, setThanks] = useState(Boolean(preview?.thanks));
  const [askedForHouse, setAskedForHouse] = useState(Boolean(preview?.askedForHouse));

  function update(patch: Partial<ConnectDraft>) {
    setDraft((current) => {
      const next = { ...current, ...patch };
      if (patch.knowsSomeone !== undefined && patch.knowsSomeone !== "yes") next.knowsSomeoneNames = "";
      if (patch.lifeStage && patch.lifeStage !== "other") next.lifeStageOther = "";
      if (patch.heardAbout && patch.heardAbout !== "other") next.heardAboutOther = "";
      if (patch.baptized && patch.baptized !== "no") next.baptismInterest = "";
      return next;
    });
  }

  function focusFirstError(errors: ConnectFieldErrors) {
    const first = FIELD_ORDER.find((key) => errors[key]);
    const target = first ? FIELD_FOCUS[first] : undefined;
    requestAnimationFrame(() => (target ? (document.querySelector(target) as HTMLElement | null)?.focus() : undefined));
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const errors = validateConnect(draft);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setBanner(Object.keys(errors).length > 1 ? "A few things to fix before sending." : "One thing to fix before sending.");
      focusFirstError(errors);
      return;
    }
    setPending(true);
    setBanner(null);
    setFieldErrors({});
    try {
      const body = toConnectBody(draft);
      await client.submit(body);
      setAskedForHouse(body.wantsHouseChurch);
      setThanks(true);
    } catch (caught) {
      if (caught instanceof ConnectSubmitError && caught.code === "invalid_input") {
        setFieldErrors(caught.fieldErrors);
        setBanner(Object.keys(caught.fieldErrors).length > 0 ? null : missioFixedCopy("invalid_input"));
        focusFirstError(caught.fieldErrors);
      } else if (caught instanceof MissioApiError) {
        setBanner(missioFixedCopy(caught.code, caught.retryAfterSeconds));
      } else {
        setBanner(missioFixedCopy(null));
      }
    } finally {
      setPending(false);
    }
  }

  if (thanks) {
    return (
      <main className={`${styles.page} ${styles.thanksPage}`} data-skin="missio" data-connect="thanks" style={missioSkinVars()}>
        <div className={`${styles.column} ${styles.thanksColumn}`}>
          <Image src="/brands/missio/missio-wordmark-paper.png" alt="Missio" width={677} height={188} className={styles.thanksMark} priority />
          <h1>Thank you.</h1>
          <p className={styles.thanksBody}>
            {askedForHouse
              ? "Someone from Missio will WhatsApp you this week, and we’ll help you find a house church near you."
              : "Someone from Missio will WhatsApp you this week. We’re glad you’re here."}
          </p>
          <span className={styles.thanksRule} aria-hidden="true" />
          <p className={styles.thanksSmall}>
            Going through something? <Link href="/serve/missio/care">Ask for prayer or help</Link>. You choose who knows.
          </p>
          <button
            type="button"
            className={styles.thanksAgain}
            onClick={() => {
              setThanks(false);
              setAskedForHouse(false);
              setDraft(EMPTY_CONNECT_DRAFT);
              setFieldErrors({});
              setBanner(null);
            }}
          >
            Fill in a card for a friend
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page} data-skin="missio" data-connect="form" style={missioSkinVars()}>
      <div className={styles.split}>
        <header className={styles.welcome}>
          <Image src="/brands/missio/missio-wordmark.png" alt="Missio" width={677} height={188} className={`${styles.mark} ${styles.markInk}`} priority />
          <Image src="/brands/missio/missio-wordmark-paper.png" alt="" width={677} height={188} className={`${styles.mark} ${styles.markPaper}`} aria-hidden="true" />
          <h1>
            We’re glad
            <br />
            you’re here.
          </h1>
          <p className={styles.lede}>
            Tell us who you are and we’ll help you take a next step — including finding a house church if you’d like one. Someone from Missio
            will say hi this week.
          </p>
        </header>
        <form className={styles.form} data-testid="connect-form" onSubmit={(event) => void onSubmit(event)} noValidate>
          {banner ? (
            <p className={styles.banner} role="alert" data-testid="connect-banner">
              <AlertIcon />
              {banner}
            </p>
          ) : null}

          <div className={styles.field}>
            <label htmlFor="connect-name">Your name</label>
            <input
              id="connect-name"
              name="name"
              autoComplete="name"
              value={draft.name}
              aria-invalid={fieldErrors.name ? true : undefined}
              aria-describedby={fieldErrors.name ? "connect-name-error" : "connect-name-help"}
              onChange={(event) => update({ name: event.target.value })}
            />
            {fieldErrors.name ? (
              <FieldError id="connect-name-error">{fieldErrors.name}</FieldError>
            ) : (
              <p id="connect-name-help" className={styles.help}>
                First name and surname if you can.
              </p>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="connect-phone">Phone number</label>
            <input
              id="connect-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={draft.phone}
              aria-invalid={fieldErrors.phone ? true : undefined}
              aria-describedby={fieldErrors.phone ? "connect-phone-error" : "connect-phone-help"}
              onChange={(event) => update({ phone: event.target.value })}
            />
            {fieldErrors.phone ? (
              <FieldError id="connect-phone-error">{fieldErrors.phone}</FieldError>
            ) : (
              <p id="connect-phone-help" className={styles.help}>
                So we can WhatsApp you.
              </p>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="connect-email">
              Email <span className={styles.optional}>· optional</span>
            </label>
            <input
              id="connect-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={draft.email}
              aria-invalid={fieldErrors.email ? true : undefined}
              aria-describedby={fieldErrors.email ? "connect-email-error" : undefined}
              onChange={(event) => update({ email: event.target.value })}
            />
            {fieldErrors.email ? <FieldError id="connect-email-error">{fieldErrors.email}</FieldError> : null}
          </div>

          <div className={styles.field}>
            <p className={styles.fieldLabel} id="connect-visit">
              Is this your…
            </p>
            <div className={styles.choices} role="radiogroup" aria-labelledby="connect-visit">
              {VISITS.map((visit) => {
                const selected = draft.visitType === visit.value;
                return (
                  <label key={visit.value} className={`${styles.choice} ${selected ? styles.choiceOn : ""}`}>
                    <input type="radio" name="visitType" value={visit.value} checked={selected} onChange={() => update({ visitType: visit.value })} />
                    <span>{visit.label}</span>
                  </label>
                );
              })}
            </div>
            {fieldErrors.visitType ? <FieldError>{fieldErrors.visitType}</FieldError> : null}
          </div>

          <div className={styles.field}>
            <label htmlFor="connect-area">Which area do you live in?</label>
            <input
              id="connect-area"
              name="area"
              autoComplete="address-level2"
              value={draft.area}
              aria-invalid={fieldErrors.area ? true : undefined}
              aria-describedby={fieldErrors.area ? "connect-area-error" : "connect-area-help"}
              onChange={(event) => update({ area: event.target.value })}
            />
            {fieldErrors.area ? (
              <FieldError id="connect-area-error">{fieldErrors.area}</FieldError>
            ) : (
              <p id="connect-area-help" className={styles.help}>
                A suburb or part of town is perfect. If you’re not in Potchefstroom, just say the city.
              </p>
            )}
          </div>

          <div className={styles.field}>
            <p className={styles.fieldLabel} id="house-label">
              Would you like to join a house church?
            </p>
            <p className={`${styles.help} ${styles.helpUnder}`} id="house-help">
              A small group that meets in a home during the week.
            </p>
            <div className={styles.pair} role="radiogroup" aria-labelledby="house-label" aria-describedby="house-help">
              {(
                [
                  { value: "yes", label: "Yes, please" },
                  { value: "no", label: "Not right now" },
                ] as const
              ).map((option) => (
                <label key={option.value} className={`${styles.choice} ${styles.choiceCentre} ${draft.wantsHouseChurch === option.value ? styles.choiceOn : ""}`}>
                  <input
                    type="radio"
                    name="wantsHouseChurch"
                    value={option.value}
                    checked={draft.wantsHouseChurch === option.value}
                    onChange={() => update({ wantsHouseChurch: option.value })}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            {fieldErrors.wantsHouseChurch ? <FieldError>{fieldErrors.wantsHouseChurch}</FieldError> : null}
          </div>

          <div className={styles.field}>
            <p className={styles.fieldLabel} id="knows-label">
              Do you know anyone at Missio or in a house church?
            </p>
            <p className={`${styles.help} ${styles.helpUnder}`} id="knows-help">
              Optional.
            </p>
            <div className={styles.pair} role="radiogroup" aria-labelledby="knows-label" aria-describedby="knows-help">
              {(
                [
                  { value: "yes", label: "Yes" },
                  { value: "no", label: "No" },
                ] as const
              ).map((option) => (
                <label key={option.value} className={`${styles.choice} ${styles.choiceCentre} ${draft.knowsSomeone === option.value ? styles.choiceOn : ""}`}>
                  <input
                    type="radio"
                    name="knowsSomeone"
                    value={option.value}
                    checked={draft.knowsSomeone === option.value}
                    onClick={() => {
                      if (draft.knowsSomeone === option.value) update({ knowsSomeone: "" });
                    }}
                    onChange={() => update({ knowsSomeone: option.value })}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            {draft.knowsSomeone ? (
              <button
                type="button"
                className={styles.clearChoice}
                data-testid="connect-knows-clear"
                onClick={() => update({ knowsSomeone: "" })}
              >
                Clear
              </button>
            ) : null}
          </div>

          {draft.knowsSomeone === "yes" ? (
            <div className={styles.field}>
              <label htmlFor="connect-who">Who?</label>
              <input
                id="connect-who"
                name="knowsSomeoneNames"
                autoComplete="off"
                value={draft.knowsSomeoneNames}
                aria-invalid={fieldErrors.knowsSomeoneNames ? true : undefined}
                aria-describedby={fieldErrors.knowsSomeoneNames ? "connect-who-error" : "connect-who-help"}
                onChange={(event) => update({ knowsSomeoneNames: event.target.value })}
              />
              {fieldErrors.knowsSomeoneNames ? (
                <FieldError id="connect-who-error">{fieldErrors.knowsSomeoneNames}</FieldError>
              ) : (
                <p id="connect-who-help" className={styles.help}>
                  Name, and their house church if you know it.
                </p>
              )}
            </div>
          ) : null}

          <div className={styles.about} id="about-you">
            <h2 className={styles.aboutHeading}>A bit about you</h2>

            <div className={styles.field}>
              <label htmlFor="connect-age">Age</label>
              <select
                id="connect-age"
                name="ageRange"
                required
                value={draft.ageRange}
                className={draft.ageRange ? undefined : styles.placeholder}
                aria-invalid={fieldErrors.ageRange ? true : undefined}
                aria-describedby={fieldErrors.ageRange ? "connect-age-error" : undefined}
                onChange={(event) => update({ ageRange: event.target.value as ConnectDraft["ageRange"] })}
              >
                <option value="" disabled>
                  Choose a range
                </option>
                {AGE_RANGE_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {AGE_RANGE_LABEL[value]}
                  </option>
                ))}
              </select>
              {fieldErrors.ageRange ? <FieldError id="connect-age-error">{fieldErrors.ageRange}</FieldError> : null}
            </div>

            <div className={styles.field}>
              <label htmlFor="connect-life">Which best describes you?</label>
              <select
                id="connect-life"
                name="lifeStage"
                required
                value={draft.lifeStage}
                className={draft.lifeStage ? undefined : styles.placeholder}
                aria-invalid={fieldErrors.lifeStage ? true : undefined}
                aria-describedby={fieldErrors.lifeStage ? "connect-life-error" : undefined}
                onChange={(event) => update({ lifeStage: event.target.value as ConnectDraft["lifeStage"] })}
              >
                <option value="" disabled>
                  Choose one
                </option>
                {LIFE_STAGE_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {LIFE_STAGE_LABEL[value]}
                  </option>
                ))}
              </select>
              {fieldErrors.lifeStage ? <FieldError id="connect-life-error">{fieldErrors.lifeStage}</FieldError> : null}
            </div>

            {draft.lifeStage === "other" ? (
              <div className={styles.field}>
                <label htmlFor="connect-life-other">Please tell us</label>
                <input
                  id="connect-life-other"
                  name="lifeStageOther"
                  autoComplete="off"
                  value={draft.lifeStageOther}
                  aria-invalid={fieldErrors.lifeStageOther ? true : undefined}
                  aria-describedby={fieldErrors.lifeStageOther ? "connect-life-other-error" : undefined}
                  onChange={(event) => update({ lifeStageOther: event.target.value })}
                />
                {fieldErrors.lifeStageOther ? <FieldError id="connect-life-other-error">{fieldErrors.lifeStageOther}</FieldError> : null}
              </div>
            ) : null}

            <div className={styles.field}>
              <label htmlFor="connect-heard">How did you hear about us?</label>
              <select
                id="connect-heard"
                name="heardAbout"
                required
                value={draft.heardAbout}
                className={draft.heardAbout ? undefined : styles.placeholder}
                aria-invalid={fieldErrors.heardAbout ? true : undefined}
                aria-describedby={fieldErrors.heardAbout ? "connect-heard-error" : undefined}
                onChange={(event) => update({ heardAbout: event.target.value as ConnectDraft["heardAbout"] })}
              >
                <option value="" disabled>
                  Choose one
                </option>
                {HEARD_ABOUT_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {HEARD_ABOUT_LABEL[value]}
                  </option>
                ))}
              </select>
              {fieldErrors.heardAbout ? <FieldError id="connect-heard-error">{fieldErrors.heardAbout}</FieldError> : null}
            </div>

            {draft.heardAbout === "other" ? (
              <div className={styles.field}>
                <label htmlFor="connect-heard-other">Please tell us</label>
                <input
                  id="connect-heard-other"
                  name="heardAboutOther"
                  autoComplete="off"
                  value={draft.heardAboutOther}
                  aria-invalid={fieldErrors.heardAboutOther ? true : undefined}
                  aria-describedby={fieldErrors.heardAboutOther ? "connect-heard-other-error" : undefined}
                  onChange={(event) => update({ heardAboutOther: event.target.value })}
                />
                {fieldErrors.heardAboutOther ? <FieldError id="connect-heard-other-error">{fieldErrors.heardAboutOther}</FieldError> : null}
              </div>
            ) : null}

            <div className={styles.field}>
              <p className={styles.fieldLabel} id="baptised-label">
                Have you been baptised?
              </p>
              <div className={styles.pair} role="radiogroup" aria-labelledby="baptised-label">
                {(
                  [
                    { value: "yes", label: "Yes" },
                    { value: "no", label: "No" },
                  ] as const
                ).map((option) => (
                  <label key={option.value} className={`${styles.choice} ${styles.choiceCentre} ${draft.baptized === option.value ? styles.choiceOn : ""}`}>
                    <input
                      type="radio"
                      name="baptized"
                      value={option.value}
                      checked={draft.baptized === option.value}
                      onChange={() => update({ baptized: option.value })}
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
              {fieldErrors.baptized ? <FieldError>{fieldErrors.baptized}</FieldError> : null}
            </div>

            {draft.baptized === "no" ? (
              <div className={styles.field}>
                <p className={styles.fieldLabel} id="baptism-interest-label">
                  Would you like to be baptised?
                </p>
                <div className={styles.trio} role="radiogroup" aria-labelledby="baptism-interest-label">
                  {BAPTISM_INTEREST_VALUES.map((value) => (
                    <label key={value} className={`${styles.choice} ${styles.choiceCentre} ${draft.baptismInterest === value ? styles.choiceOn : ""}`}>
                      <input
                        type="radio"
                        name="baptismInterest"
                        value={value}
                        checked={draft.baptismInterest === value}
                        onChange={() => update({ baptismInterest: value })}
                      />
                      <span>{BAPTISM_INTEREST_LABEL[value]}</span>
                    </label>
                  ))}
                </div>
                {fieldErrors.baptismInterest ? <FieldError>{fieldErrors.baptismInterest}</FieldError> : null}
              </div>
            ) : null}
          </div>

          <div className={styles.field}>
            <label htmlFor="connect-prayer">
              Anything we can pray about? <span className={styles.optional}>· optional</span>
            </label>
            <textarea
              id="connect-prayer"
              name="prayerRequest"
              placeholder="Only our pastors will read this."
              value={draft.prayerRequest}
              aria-invalid={fieldErrors.prayerRequest ? true : undefined}
              aria-describedby={fieldErrors.prayerRequest ? "prayer-error" : undefined}
              onChange={(event) => update({ prayerRequest: event.target.value })}
            />
            {fieldErrors.prayerRequest ? <FieldError id="prayer-error">{fieldErrors.prayerRequest}</FieldError> : null}
          </div>

          <input
            className={styles.honeypot}
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            defaultValue=""
            data-testid="connect-honeypot"
          />

          <div className={styles.sendBlock}>
            <p className={styles.consent} data-testid="connect-consent">
              By sending this, you’re happy for Missio to keep these details to care for you, to help you join a house church if you asked, and
              to WhatsApp you. Only our pastors and leaders see them, and you can ask us to remove them anytime.{" "}
              <a href="/legal/consent" target="_blank" rel="noopener">
                How we look after your details
              </a>
            </p>
            <p className={styles.consent}>You can reply STOP at any time if you don’t want WhatsApp messages from Missio.</p>
            <button type="submit" className={styles.send} disabled={pending}>
              {pending ? "Sending…" : "Send"}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}

function FieldError({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <p id={id} className={styles.fieldError} role="alert">
      <AlertIcon />
      {children}
    </p>
  );
}

function AlertIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z" />
      <path d="M12 9v4M12 17h.01" />
    </svg>
  );
}
