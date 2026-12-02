"use client";

/**
 * "Set up a night" (POST nights: HulcCreateNightBody), on the Follow-up home for anyone whose
 * campuses say can.createNight (hosts, captains, national admins, FFSA admins).
 *
 * Campus comes from GET campuses (can.createNight only); the kind of night from GET
 * night-types, whose countsResponses flag picks the description line. Start is optional (empty
 * opens it now; a future time schedules it); title and location are optional. Only contract
 * fields are sent. A campus host may create at most 3 nights per 24h UTC window; a 4th is
 * 429 rate_limited, shown as night_create_rate_limited (no auto-retry). Captains and admins
 * are not limited.
 */
import { useId, useState, type FormEvent } from "react";
import type { HulcCampusOption, HulcCreateNightBody, HulcNightTypeOption } from "@/lib/hulc/contract";
import { COMMON, HOME } from "./copy";
import { fieldErrorCode, type HulcUiCode } from "./errors";
import { fromSastInput } from "./format";
import { ErrorBanner, FieldError, TextField, cx } from "./parts";
import styles from "./hulc.module.css";

export const NIGHT_TEXT_MAX = 120;

export interface CreateNightDraft {
  campusId: string;
  nightTypeId: string;
  startsAt: string;
  title: string;
  location: string;
}

type DraftField = "campusId" | "nightTypeId" | "startsAt";

export function validateNight(draft: CreateNightDraft): Partial<Record<DraftField, HulcUiCode>> {
  const errors: Partial<Record<DraftField, HulcUiCode>> = {};
  if (!draft.campusId) errors.campusId = "missing_campus";
  if (!draft.nightTypeId) errors.nightTypeId = "missing_night_type";
  if (draft.startsAt.trim() && !fromSastInput(draft.startsAt)) errors.startsAt = "check_starts_at";
  return errors;
}

/** The contract body for a valid draft, or null. Empty optional fields are left out. */
export function toCreateNightBody(draft: CreateNightDraft): HulcCreateNightBody | null {
  if (Object.keys(validateNight(draft)).length > 0) return null;
  const body: HulcCreateNightBody = { campusId: draft.campusId, nightTypeId: draft.nightTypeId };
  const startsAt = fromSastInput(draft.startsAt);
  if (startsAt) body.startsAt = startsAt;
  const title = draft.title.trim().replace(/\s+/g, " ");
  if (title) body.title = title.slice(0, NIGHT_TEXT_MAX);
  const location = draft.location.trim().replace(/\s+/g, " ");
  if (location) body.location = location.slice(0, NIGHT_TEXT_MAX);
  return body;
}

/** Map POST nights 429 rate_limited to the host cap copy. Other codes pass through. Never auto-retry. */
export function nightCreateError(code: HulcUiCode): HulcUiCode {
  return code === "rate_limited" ? "night_create_rate_limited" : code;
}

export interface CreateNightFormProps {
  /** Campuses with can.createNight. */
  campuses: readonly HulcCampusOption[];
  /** Null while loading. */
  nightTypes: readonly HulcNightTypeOption[] | null;
  nightTypesError?: HulcUiCode | null;
  onRetryNightTypes?: () => void;
  onSubmit: (body: HulcCreateNightBody) => void;
  onCancel: () => void;
  saving?: boolean;
  errorCode?: unknown;
  serverFieldKeys?: readonly string[];
}

export function CreateNightForm({
  campuses,
  nightTypes,
  nightTypesError,
  onRetryNightTypes,
  onSubmit,
  onCancel,
  saving = false,
  errorCode,
  serverFieldKeys,
}: CreateNightFormProps) {
  const uid = useId();
  const [draft, setDraft] = useState<CreateNightDraft>({
    campusId: campuses.length === 1 ? campuses[0]!.id : "",
    nightTypeId: "",
    startsAt: "",
    title: "",
    location: "",
  });
  const [errors, setErrors] = useState<Partial<Record<DraftField, HulcUiCode>>>({});
  const [attempted, setAttempted] = useState(false);
  const fromServer: Partial<Record<DraftField, HulcUiCode>> = {};
  for (const key of serverFieldKeys ?? []) {
    if (key === "campusId" || key === "nightTypeId" || key === "startsAt") fromServer[key] = fieldErrorCode(key);
  }
  const shown = { ...fromServer, ...errors };
  const type = nightTypes?.find((t) => t.id === draft.nightTypeId) ?? null;

  function update(patch: Partial<CreateNightDraft>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (attempted) setErrors(validateNight(next));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setAttempted(true);
    setErrors(validateNight(draft));
    const body = toCreateNightBody(draft);
    if (body) onSubmit(body);
  }

  const ids = { campusId: `${uid}-campus`, nightTypeId: `${uid}-type`, startsAt: `${uid}-when` };

  return (
    <form className={cx(styles.panel, styles.stack)} onSubmit={submit} noValidate aria-busy={saving || undefined} data-testid="create-night">
      <h2 className={styles.sectionTitle}>{HOME.newNightTitle}</h2>

      <div className={styles.field}>
        <label htmlFor={ids.campusId} className={styles.label}>
          {HOME.newNightCampus}
        </label>
        <select
          id={ids.campusId}
          className={cx(styles.input, shown.campusId && styles.inputError)}
          value={draft.campusId}
          aria-invalid={shown.campusId ? true : undefined}
          onChange={(e) => update({ campusId: e.target.value })}
        >
          {campuses.length > 1 ? <option value="">{HOME.newNightTypePick}</option> : null}
          {campuses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <FieldError id={`${ids.campusId}-error`} code={shown.campusId} />
      </div>

      <div className={styles.field}>
        <label htmlFor={ids.nightTypeId} className={styles.label}>
          {HOME.newNightType}
        </label>
        {nightTypesError ? (
          <ErrorBanner code={nightTypesError} onRetry={onRetryNightTypes} />
        ) : (
          <select
            id={ids.nightTypeId}
            className={cx(styles.input, shown.nightTypeId && styles.inputError)}
            value={draft.nightTypeId}
            disabled={!nightTypes}
            aria-invalid={shown.nightTypeId ? true : undefined}
            onChange={(e) => update({ nightTypeId: e.target.value })}
          >
            <option value="">{nightTypes ? HOME.newNightTypePick : COMMON.loading}</option>
            {(nightTypes ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
        {type ? (
          <p className={styles.hint} data-testid="night-type-hint">
            {type.countsResponses ? HOME.newNightCounts : HOME.newNightNoCounts}
          </p>
        ) : null}
        <FieldError id={`${ids.nightTypeId}-error`} code={shown.nightTypeId} />
      </div>

      <div className={styles.field}>
        <label htmlFor={ids.startsAt} className={styles.label}>
          {HOME.newNightWhen}
          <span className={styles.optional}>({COMMON.optional})</span>
        </label>
        <input
          id={ids.startsAt}
          type="datetime-local"
          className={cx(styles.input, shown.startsAt && styles.inputError)}
          value={draft.startsAt}
          onChange={(e) => update({ startsAt: e.target.value })}
        />
        <p className={styles.hint}>{HOME.newNightWhenHint}</p>
        <FieldError id={`${ids.startsAt}-error`} code={shown.startsAt} />
      </div>

      <TextField
        id={`${uid}-title`}
        label={HOME.newNightTitleLabel}
        optional
        maxLength={NIGHT_TEXT_MAX}
        value={draft.title}
        onChange={(title) => update({ title })}
      />
      <TextField
        id={`${uid}-location`}
        label={HOME.newNightLocation}
        optional
        maxLength={NIGHT_TEXT_MAX}
        value={draft.location}
        onChange={(location) => update({ location })}
      />

      {errorCode ? <ErrorBanner code={errorCode} /> : null}
      <button type="submit" className={styles.primary} disabled={saving}>
        {saving ? HOME.newNightSaving : HOME.newNightSave}
      </button>
      <button type="button" className={styles.link} onClick={onCancel}>
        {HOME.newNightCancel}
      </button>
    </form>
  );
}
