"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import {
  CELEBRATE_HELP,
  CELEBRATE_LABEL,
  FORM_TITLE,
  IMPROVE_LABEL,
  IMPROVE_PLACEHOLDER,
  ISSUES_HELP,
  ISSUES_LABEL,
  ISSUES_PLACEHOLDER,
  OPTIONAL,
  OVERALL_ENDS,
  OVERALL_LABEL,
  PERSON_NAME_PLACEHOLDER,
  PERSON_NOTE_PLACEHOLDER,
  SEND_LABEL,
  STATE_COPY,
  THANKS_CLOSE,
  THANKS_TITLE,
  WENT_WELL_LABEL,
  WENT_WELL_PLACEHOLDER,
  formLede,
  messageForCode,
  thanksBody,
} from "@/lib/missio/sunday-feedback/copy";
import { teamCopy, type SundayFeedbackTeamKind } from "@/lib/missio/sunday-feedback/teams";
import type { SundayFeedbackFormView, SundayFeedbackInviteView } from "@/lib/missio/sunday-feedback/types";
import { emptyDraft, NAME_MAX, TEXT_MAX, validateSundayFeedback, type FieldErrors, type SundayFeedbackDraft } from "@/lib/missio/sunday-feedback/validate";
import styles from "./form.module.css";


/** Parse Retry-After as delta-seconds or an HTTP-date. Null if missing or invalid. */
export function retryAfterSeconds(header: string | null, now = Date.now()): number | null {
  if (header == null) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return seconds;
  }
  const when = Date.parse(trimmed);
  if (Number.isNaN(when)) return null;
  const seconds = Math.ceil((when - now) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds;
}

/** Own copy only — never interpolates the raw header or other server text. */
export function rateLimitedCopy(header: string | null, now = Date.now()): string {
  const fallback = messageForCode("rate_limited");
  const seconds = retryAfterSeconds(header, now);
  if (seconds == null) return fallback;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes === 1) return "Too many tries. Try again in about 1 minute.";
  return `Too many tries. Try again in about ${minutes} minutes.`;
}


/**
 * Same pattern as Backend's unexported `FALLBACK` in server/team-name.ts.
 * Kept as a copy because that module is server-lane and does not export the
 * regex from a client-safe file. form.test.tsx asserts this stays in
 * lockstep with Backend's source.
 */
export const PCO_TEAM_ID_FALLBACK = /^PCO team [0-9]{1,20}$/;

/** Label shown to a lead. Never "PCO team <id>"; use the generic "team" instead. */
export function publicTeamLabel(value: string | null | undefined, fallback = "team"): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || PCO_TEAM_ID_FALLBACK.test(trimmed)) return fallback;
  return trimmed;
}

export function publicThanksName(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || PCO_TEAM_ID_FALLBACK.test(trimmed) || /PCO team [0-9]{1,20}/.test(trimmed)) return "the team";
  return trimmed;
}

function publicChip(chip: string | null | undefined, teamLabel: string, position: string | null): string {
  const fallback = `${teamLabel} · ${position?.trim() || "Lead"}`;
  if (!chip?.trim() || /PCO team [0-9]{1,20}/.test(chip)) return fallback;
  return chip.trim();
}

export type SundayFeedbackPreview = {
  thanks?: boolean;
  draft?: SundayFeedbackDraft;
  banner?: string;
  fieldErrors?: FieldErrors;
};

export function Score({
  name,
  value,
  selected,
  onChange,
  labelledBy,
}: {
  name: string;
  value: number;
  selected: number | null | "" | undefined;
  onChange: (value: number) => void;
  labelledBy: string;
}) {
  const on = selected === value;
  return (
    <label className={on ? `${styles.score} ${styles.scoreOn}` : styles.score}>
      <input
        type="radio"
        name={name}
        value={value}
        checked={on}
        aria-labelledby={labelledBy}
        onChange={() => onChange(value)}
      />
      <span>{value}</span>
    </label>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className={styles.fieldError} role="alert">
      {message}
    </p>
  );
}

export function StatePage({ title, body }: { title: string; body: string }) {
  return (
    <main className={styles.page} data-skin="missio" data-scheme="B" data-testid="sunday-feedback-state">
      <div className={styles.column}>
        <Image src="/brands/missio/missio-wordmark.png" alt="Missio" width={677} height={188} className={styles.mark} priority />
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.lede}>{body}</p>
      </div>
    </main>
  );
}

export function SundayFeedbackThanks({ teamThanks }: { teamThanks: string }) {
  return (
    <main className={`${styles.page} ${styles.thanksPage}`} data-skin="missio" data-scheme="B" data-testid="sunday-feedback-thanks">
      <div className={styles.thanksColumn}>
        <Image src="/brands/missio/missio-wordmark-paper.png" alt="Missio" width={677} height={188} className={styles.thanksMark} priority />
        <h1 className={styles.title}>{THANKS_TITLE}</h1>
        <div className={styles.thanksRule} />
        <p className={styles.thanksBody}>{thanksBody(teamThanks)}</p>
        <p className={styles.thanksSmall}>{THANKS_CLOSE}</p>
      </div>
    </main>
  );
}

export function SundayFeedbackForm({
  token,
  view,
  preview,
}: {
  token: string;
  view: SundayFeedbackFormView;
  preview?: SundayFeedbackPreview;
}) {
  // Links are single-use. Any non-ok view (invalid, expired, already used) is
  // the same invalid state so the page doesn't reveal which it was.
  if (preview?.thanks && view.status === "ok") {
    return <SundayFeedbackThanks teamThanks={publicThanksName(view.invite.thanksName)} />;
  }
  if (view.status !== "ok") {
    return <StatePage title={STATE_COPY.invalid.title} body={STATE_COPY.invalid.body} />;
  }
  return <LiveForm token={token} view={view} preview={preview} />;
}

function LiveForm({
  token,
  view,
  preview,
}: {
  token: string;
  view: Extract<SundayFeedbackFormView, { status: "ok" }>;
  preview?: SundayFeedbackPreview;
}) {
  const invite = view.invite;
  const teamLabel = publicTeamLabel(invite.teamLabel);
  const thanksName = publicThanksName(invite.thanksName || (teamLabel === "team" ? "the team" : `the ${teamLabel} team`));
  const chip = publicChip(invite.chip, teamLabel, invite.position);
  const [draft, setDraft] = useState<SundayFeedbackDraft>(preview?.draft ?? emptyDraft());
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>(preview?.fieldErrors ?? {});
  const [banner, setBanner] = useState(preview?.banner ?? "");
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState(false);
  const kind = invite.teamKind;
  const team = kind ? teamCopy(kind) : null;

  const update = (patch: Partial<SundayFeedbackDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const updateTeam = (key: string, value: string) => {
    setDraft((current) => ({ ...current, teamAnswers: { ...current.teamAnswers, [key]: value } }));
  };

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (preview) return;
    const checked = validateSundayFeedback(draft, kind);
    if (!checked.ok) {
      setFieldErrors(checked.fieldErrors);
      setBanner("A few things to fix before sending.");
      return;
    }
    setBusy(true);
    setBanner("");
    setFieldErrors({});
    try {
      const res = await fetch(`/api/missio/sunday-feedback/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft),
      });
      // Map by `code` only. Never render body.error or other server text;
      // fieldErrors are the one exception (personNote, teamAnswers, …).
      const body = (await res.json().catch(() => ({}))) as { code?: string; fieldErrors?: FieldErrors };
      if (res.ok) {
        setThanks(true);
        return;
      }
      if (body.code === "invalid_input" && body.fieldErrors) {
        setFieldErrors(body.fieldErrors);
        setBanner(messageForCode("invalid_input"));
      } else if (body.code === "rate_limited" || res.status === 429) {
        setBanner(rateLimitedCopy(res.headers.get("Retry-After")));
      } else {
        setBanner(messageForCode(body.code ?? "unavailable"));
      }
    } catch {
      setBanner(messageForCode("unavailable"));
    } finally {
      setBusy(false);
    }
  }

  const lede = useMemo(() => formLede(teamLabel), [teamLabel]);

  if (thanks) return <SundayFeedbackThanks teamThanks={thanksName} />;

  return (
    <main className={styles.page} data-skin="missio" data-scheme="B" data-testid="sunday-feedback-form">
      <div className={styles.column}>
        <header>
          <Image src="/brands/missio/missio-wordmark.png" alt="Missio" width={677} height={188} className={styles.mark} priority />
          <p className={styles.eyebrow}>{invite.serviceDateLabel}</p>
          <h1 className={styles.title}>{FORM_TITLE}</h1>
          <p className={styles.lede}>{lede}</p>
          <span className={styles.chip}>{chip}</span>
        </header>

        <form className={styles.form} onSubmit={onSubmit} noValidate>
          {banner ? (
            <p className={styles.banner} role="alert">
              {banner}
            </p>
          ) : null}

          <div className={styles.field}>
            <p className={styles.fieldLabel} id="overall-label">
              {OVERALL_LABEL}
            </p>
            <div className={fieldErrors.rating ? `${styles.scale} ${styles.invalid}` : styles.scale} role="radiogroup" aria-labelledby="overall-label">
              {[1, 2, 3, 4, 5].map((value) => (
                <Score key={value} name="overall" value={value} selected={draft.rating} labelledBy="overall-label" onChange={(rating) => update({ rating })} />
              ))}
            </div>
            <div className={styles.scaleEnds}>
              <span>{OVERALL_ENDS.low}</span>
              <span>{OVERALL_ENDS.high}</span>
            </div>
            <FieldError message={fieldErrors.rating} />
          </div>

          <div className={styles.field}>
            <label htmlFor="went-well">{WENT_WELL_LABEL}</label>
            <textarea
              id="went-well"
              name="went_well"
              className={fieldErrors.wentWell ? styles.invalid : undefined}
              maxLength={TEXT_MAX}
              placeholder={WENT_WELL_PLACEHOLDER}
              value={draft.wentWell}
              onChange={(event) => update({ wentWell: event.target.value })}
            />
            <FieldError message={fieldErrors.wentWell} />
          </div>

          <div className={styles.field}>
            <label htmlFor="improve">{IMPROVE_LABEL}</label>
            <textarea
              id="improve"
              name="improve"
              className={fieldErrors.improve ? styles.invalid : undefined}
              maxLength={TEXT_MAX}
              placeholder={IMPROVE_PLACEHOLDER}
              value={draft.improve}
              onChange={(event) => update({ improve: event.target.value })}
            />
            <FieldError message={fieldErrors.improve} />
          </div>

          <div className={styles.field}>
            <label htmlFor="issues">
              {ISSUES_LABEL} <span className={styles.optional}>{OPTIONAL}</span>
            </label>
            <p className={styles.help}>{ISSUES_HELP}</p>
            <textarea
              id="issues"
              name="issues"
              className={fieldErrors.issues ? styles.invalid : undefined}
              maxLength={TEXT_MAX}
              placeholder={ISSUES_PLACEHOLDER}
              value={draft.issues}
              onChange={(event) => update({ issues: event.target.value })}
            />
            <FieldError message={fieldErrors.issues} />
          </div>

          <div className={styles.group}>
            <p className={styles.fieldLabel}>
              {CELEBRATE_LABEL} <span className={styles.optional}>{OPTIONAL}</span>
            </p>
            <p className={styles.help}>{CELEBRATE_HELP}</p>
            <div className={styles.field}>
              <label htmlFor="person-name" className={styles.visuallyHidden}>
                Their name
              </label>
              <input
                id="person-name"
                name="person_name"
                autoComplete="off"
                className={fieldErrors.personName ? styles.invalid : undefined}
                maxLength={NAME_MAX}
                placeholder={PERSON_NAME_PLACEHOLDER}
                value={draft.personName}
                onChange={(event) => update({ personName: event.target.value })}
              />
              <FieldError message={fieldErrors.personName} />
            </div>
            <div className={styles.field}>
              <label htmlFor="person-note" className={styles.visuallyHidden}>
                A short note
              </label>
              <input
                id="person-note"
                name="person_note"
                autoComplete="off"
                className={fieldErrors.personNote ? styles.invalid : undefined}
                maxLength={TEXT_MAX}
                placeholder={PERSON_NOTE_PLACEHOLDER}
                value={draft.personNote}
                onChange={(event) => update({ personNote: event.target.value })}
              />
            </div>
            <FieldError message={fieldErrors.personNote} />
          </div>

          {team ? (
            <div className={styles.team}>
              <h2 className={styles.teamHeading}>{team.heading}</h2>
              {team.fields.map((field) =>
                field.kind === "scale" ? (
                  <div className={styles.field} key={field.key}>
                    <p className={styles.fieldLabel} id={`team-${field.key}-label`}>
                      {field.label} <span className={styles.optional}>{OPTIONAL}</span>
                    </p>
                    <div className={styles.scale} role="radiogroup" aria-labelledby={`team-${field.key}-label`}>
                      {[1, 2, 3, 4, 5].map((value) => (
                        <Score
                          key={value}
                          name={`team-${field.key}`}
                          value={value}
                          selected={draft.teamAnswers[field.key] ? Number(draft.teamAnswers[field.key]) : null}
                          labelledBy={`team-${field.key}-label`}
                          onChange={(rating) => updateTeam(field.key, String(rating))}
                        />
                      ))}
                    </div>
                    <div className={styles.scaleEnds}>
                      <span>{field.low}</span>
                      <span>{field.high}</span>
                    </div>
                  </div>
                ) : (
                  <div className={styles.field} key={field.key}>
                    <label htmlFor={field.key}>
                      {field.label} <span className={styles.optional}>{OPTIONAL}</span>
                    </label>
                    <textarea
                      id={field.key}
                      name={field.key}
                      className={fieldErrors[`team.${field.key}`] ? styles.invalid : undefined}
                      maxLength={TEXT_MAX}
                      placeholder={field.placeholder}
                      value={draft.teamAnswers[field.key] ?? ""}
                      onChange={(event) => updateTeam(field.key, event.target.value)}
                    />
                    <FieldError message={fieldErrors[`team.${field.key}`]} />
                  </div>
                ),
              )}
            </div>
          ) : null}
          <FieldError message={fieldErrors.teamAnswers} />

          <div className={styles.sendBlock}>
            <button type="submit" className={styles.send} disabled={busy}>
              {SEND_LABEL}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}

export function invitePreview(partial: Partial<SundayFeedbackInviteView> & { teamKind?: SundayFeedbackTeamKind | null }): SundayFeedbackInviteView {
  // undefined → tech-team mock; explicit null is an unmapped / fallback team.
  const kind = partial.teamKind === undefined ? "tech-team" : partial.teamKind;
  const copy = kind ? teamCopy(kind) : null;
  const teamLabel = publicTeamLabel(partial.teamLabel ?? copy?.displayName ?? partial.pcoTeamName, "team");
  const pcoTeamNameRaw = partial.pcoTeamName ?? (copy ? teamLabel : null);
  const pcoTeamName = pcoTeamNameRaw ? publicTeamLabel(pcoTeamNameRaw, "") || null : null;
  return {
    serviceDate: partial.serviceDate ?? "2026-11-29",
    serviceDateLabel: partial.serviceDateLabel ?? "Sunday 29 November",
    hubTeamId: partial.hubTeamId ?? (kind && kind !== "worship" && kind !== "service-leaders" && kind !== "host" ? kind : null),
    pcoTeamId: partial.pcoTeamId ?? "200",
    pcoTeamName,
    position: partial.position ?? "Lead",
    teamKind: kind,
    teamLabel,
    thanksName: publicThanksName(partial.thanksName ?? copy?.thanksName ?? (teamLabel === "team" ? "the team" : `the ${teamLabel} team`)),
    chip: publicChip(partial.chip, teamLabel, partial.position ?? "Lead"),
    status: partial.status ?? "sent",
    expiresAt: partial.expiresAt ?? "2026-12-06T22:00:00.000Z",
  };
}
