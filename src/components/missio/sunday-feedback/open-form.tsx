"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { FORM_TITLE, OPTIONAL, SEND_LABEL } from "@/lib/missio/sunday-feedback/copy";
import {
  NAME_LABEL,
  NAME_PLACEHOLDER,
  OPEN_DETAILS_HINT,
  OPEN_DETAILS_LABEL,
  OPEN_LEDE,
  SENDING_LABEL,
  TEAM_PICKER_HINT,
  TEAM_PICKER_LABEL,
  TEAM_PICKER_PLACEHOLDER,
  openMessageForCode,
} from "@/lib/missio/sunday-feedback/open-link/copy";
import {
  OPEN_NAME_MAX,
  emptyOpenDraft,
  isTeamKind,
  validateOpenLink,
  type OpenLinkDraft,
  type OpenLinkFieldErrors,
} from "@/lib/missio/sunday-feedback/open-link/validate";
import {
  SUNDAY_FEEDBACK_TEAM_KINDS,
  teamCopy,
  teamOverallQuestion,
} from "@/lib/missio/sunday-feedback/teams";
import { TEXT_MAX } from "@/lib/missio/sunday-feedback/validate";
import { FieldError, Score, StatePage, SundayFeedbackThanks, rateLimitedCopy } from "./form";
import styles from "./form.module.css";

export function OpenLinkState({ title, body }: { title: string; body: string }) {
  return <StatePage title={title} body={body} />;
}

export type OpenLinkPreview = {
  thanks?: boolean;
  draft?: OpenLinkDraft;
  banner?: string;
  fieldErrors?: OpenLinkFieldErrors;
};

/**
 * The open Sunday note: pick your team, add your name, then the same two
 * optional questions every team gets (wording from teams.ts), in the same
 * "B" skin and form.module.css as the personal-link form.
 */
export function OpenLinkForm({
  sunday,
  serviceDateLabel,
  initialTeam,
  preview,
}: {
  sunday: string;
  serviceDateLabel: string;
  /** From the reminder link's &team=. Used only when it is one of the nine team keys; anything else is ignored. */
  initialTeam?: string;
  preview?: OpenLinkPreview;
}) {
  const [draft, setDraft] = useState<OpenLinkDraft>(
    preview?.draft ?? { ...emptyOpenDraft(), teamKind: isTeamKind(initialTeam) ? initialTeam : "" },
  );
  const [fieldErrors, setFieldErrors] = useState<OpenLinkFieldErrors>(preview?.fieldErrors ?? {});
  const [banner, setBanner] = useState(preview?.banner ?? "");
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState(Boolean(preview?.thanks));
  // A failed send puts the message where the person is looking: focus the banner and scroll it to the middle.
  const [failures, setFailures] = useState(0);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (failures === 0) return;
    const node = bannerRef.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView?.({ block: "center" });
  }, [failures]);

  const kind = isTeamKind(draft.teamKind) ? draft.teamKind : null;
  const team = kind ? teamCopy(kind) : null;
  const update = (patch: Partial<OpenLinkDraft>) => setDraft((current) => ({ ...current, ...patch }));

  if (thanks) return <SundayFeedbackThanks teamThanks={team?.thanksName ?? "your team"} />;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (preview) return;
    const checked = validateOpenLink(draft);
    if (!checked.ok) {
      setFieldErrors(checked.fieldErrors);
      setBanner(openMessageForCode("invalid_input"));
      setFailures((n) => n + 1);
      return;
    }
    setBusy(true);
    setBanner("");
    setFieldErrors({});
    try {
      const res = await fetch("/api/missio/sunday-feedback/open", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...draft, sunday }),
      });
      // Map by `code` only. Never render body.error or other server text;
      // fieldErrors are the one exception.
      const body = (await res.json().catch(() => ({}))) as { code?: string; fieldErrors?: OpenLinkFieldErrors };
      if (res.ok) {
        setThanks(true);
        return;
      }
      setFailures((n) => n + 1);
      if (body.code === "invalid_input" && body.fieldErrors) {
        setFieldErrors(body.fieldErrors);
        setBanner(openMessageForCode("invalid_input"));
      } else if (body.code === "rate_limited" || res.status === 429) {
        setBanner(rateLimitedCopy(res.headers.get("Retry-After")));
      } else {
        setBanner(openMessageForCode(body.code ?? "unavailable"));
      }
    } catch {
      setBanner(openMessageForCode("unavailable"));
      setFailures((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page} data-skin="missio" data-scheme="B" data-testid="sunday-feedback-open-form">
      <div className={styles.column}>
        <header>
          <Image src="/brands/missio/missio-wordmark.png" alt="Missio" width={677} height={188} className={styles.mark} priority />
          <p className={styles.eyebrow}>{serviceDateLabel}</p>
          <h1 className={styles.title}>{FORM_TITLE}</h1>
          <p className={styles.lede}>{OPEN_LEDE}</p>
        </header>

        <form className={styles.form} onSubmit={onSubmit} noValidate aria-busy={busy}>
          {banner ? (
            <p className={styles.banner} role="alert" tabIndex={-1} ref={bannerRef}>
              {banner}
            </p>
          ) : null}
          {fieldErrors.form ? (
            <p className={styles.banner} role="alert">
              {fieldErrors.form}
            </p>
          ) : null}

          <div className={styles.field}>
            <label htmlFor="open-team">{TEAM_PICKER_LABEL}</label>
            <select
              id="open-team"
              name="team"
              className={fieldErrors.teamKind ? styles.invalid : undefined}
              aria-describedby={team ? undefined : "open-team-hint"}
              value={draft.teamKind}
              onChange={(event) => update({ teamKind: event.target.value })}
            >
              <option value="">{TEAM_PICKER_PLACEHOLDER}</option>
              {SUNDAY_FEEDBACK_TEAM_KINDS.map((value) => (
                <option key={value} value={value}>
                  {teamCopy(value).displayName}
                </option>
              ))}
            </select>
            {team ? null : (
              <p className={styles.help} id="open-team-hint">
                {TEAM_PICKER_HINT}
              </p>
            )}
            <FieldError message={fieldErrors.teamKind} />
          </div>

          <div className={styles.field}>
            <label htmlFor="open-name">{NAME_LABEL}</label>
            <input
              id="open-name"
              name="name"
              autoComplete="name"
              className={fieldErrors.name ? styles.invalid : undefined}
              maxLength={OPEN_NAME_MAX}
              placeholder={NAME_PLACEHOLDER}
              value={draft.name}
              onChange={(event) => update({ name: event.target.value })}
            />
            <FieldError message={fieldErrors.name} />
          </div>

          {team ? (
            <div className={styles.team}>
              <h2 className={styles.teamHeading}>{team.heading}</h2>
              <div className={styles.field}>
                <p className={styles.fieldLabel} id="open-overall-label">
                  {teamOverallQuestion(team.displayName)} <span className={styles.optional}>{OPTIONAL}</span>
                </p>
                <div
                  className={fieldErrors.overall ? `${styles.scale} ${styles.invalid}` : styles.scale}
                  role="radiogroup"
                  aria-labelledby="open-overall-label"
                >
                  {[1, 2, 3, 4, 5].map((value) => (
                    <Score
                      key={value}
                      name="overall"
                      value={value}
                      selected={typeof draft.overall === "number" ? draft.overall : null}
                      labelledBy="open-overall-label"
                      onChange={(overall) => update({ overall })}
                    />
                  ))}
                </div>
                <FieldError message={fieldErrors.overall} />
              </div>

              <div className={styles.field}>
                <label htmlFor="open-details">
                  {OPEN_DETAILS_LABEL} <span className={styles.optional}>{OPTIONAL}</span>
                </label>
                <p className={styles.help} id="open-details-hint">
                  {OPEN_DETAILS_HINT}
                </p>
                <textarea
                  id="open-details"
                  name="details"
                  aria-describedby="open-details-hint"
                  className={fieldErrors.details ? styles.invalid : undefined}
                  maxLength={TEXT_MAX}
                  value={draft.details}
                  onChange={(event) => update({ details: event.target.value })}
                />
                <FieldError message={fieldErrors.details} />
              </div>
            </div>
          ) : null}

          <div className={styles.honeypot} aria-hidden="true">
            <label htmlFor="open-website">Website</label>
            <input
              id="open-website"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={draft.website ?? ""}
              onChange={(event) => update({ website: event.target.value })}
            />
          </div>

          <div className={styles.sendBlock}>
            <button type="submit" className={styles.send} disabled={busy} aria-busy={busy}>
              {busy ? SENDING_LABEL : SEND_LABEL}
            </button>
          </div>
        </form>
      </div>
    </main>
  );
}
