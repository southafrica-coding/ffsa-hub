"use client";

/**
 * One person (HulcPersonDetail from GET people/:id): stage, actions, next step, contact,
 * prayer need (behind a tap), story.
 *
 * What shows comes from the data, never guessed:
 *   - access "full": contact, prayer needs and the story (each null otherwise);
 *     access "inbox": the person row only, with a note that the rest shows once they're yours.
 *   - whatsappLink is used exactly as given (the button's href is that string). Null: no
 *     WhatsApp button at all (opted out, under 18, no number, or not 'full').
 *   - optedOut: do-not-contact; no actions except a captain's "Undo opt-out" (reason needed).
 *   - isMinor: guardian and school only, captains only.
 *
 * Actions call back to the container (PersonFlow), which talks to the API. Each resolves to
 * true when saved (the sheet closes) or false (the sheet stays, the error shows by code).
 */
import { useId, useState, type FormEvent } from "react";
import {
  HULC_SIDE_STATES,
  HULC_STAGES,
  type HulcContactLogBody,
  type HulcNextStepBody,
  type HulcPersonDetail,
  type HulcSideState,
  type HulcStage,
  type HulcStageBody,
} from "@/lib/hulc/contract";
import {
  CHANNEL_LABEL,
  COMMON,
  PERSON,
  PLACEHOLDER,
  RELATIONSHIP_LABEL,
  SIDE_STATE_LABEL,
  STAGE_LABEL,
  TIMELINE_LABEL,
  TONIGHT_LABEL_THEY,
  WHATSAPP_FIRST_MESSAGE,
} from "./copy";
import type { HulcUiCode } from "./errors";
import { dayAndTime, fromSastInput, shortDay, toSastInput } from "./format";
import { ErrorBanner, FieldError, Masthead, Pill, Sheet, TextField, cx } from "./parts";
import { telHref } from "./wave4-types";
import styles from "./hulc.module.css";
import { formatPhone, waLink } from "./whatsapp";

export const NEXT_STEP_MAX = 200;
export const NOTE_MAX = 500;
export const REASON_MAX = 500;

const CHANNELS = Object.keys(CHANNEL_LABEL) as HulcContactLogBody["channel"][];

export interface PersonScreenProps {
  person: HulcPersonDetail;
  /** Captain, national admin or FFSA admin (a boolean from the server page; grants stay there). */
  isCaptain: boolean;
  /** A code from the last failed action. Mapped to fixed copy. */
  errorCode?: unknown;
  /** A short "Saved." after an action. */
  notice?: string | null;
  onStage: (body: HulcStageBody) => Promise<boolean>;
  onNextStep: (body: HulcNextStepBody) => Promise<boolean>;
  onLogContact: (body: HulcContactLogBody) => Promise<boolean>;
  onReverseOptOut: (reason: string) => Promise<boolean>;
  /** The signed-in user: the current owner may unassign too. */
  viewerUserId?: string | null;
  /** Back to the inbox. Shown to captains and above, and to the current owner. */
  onUnassign?: () => Promise<boolean>;
}

type OpenSheet = "whatsapp" | "did_you" | "log" | "stage" | "next" | "reverse" | "unassign" | null;

/** Unassign shows for an owned person to captains / national / FFSA admins, or to the owner. The server decides. */
export function canUnassign(person: Pick<HulcPersonDetail, "ownerUserId">, isCaptain: boolean, viewerUserId?: string | null): boolean {
  if (!person.ownerUserId) return false;
  return isCaptain || (!!viewerUserId && person.ownerUserId === viewerUserId);
}

export function StageBar({ stage }: { stage: HulcStage }) {
  const index = HULC_STAGES.indexOf(stage);
  return (
    <div>
      <div
        className={styles.stageBar}
        role="progressbar"
        aria-label={PERSON.stage}
        aria-valuemin={1}
        aria-valuemax={HULC_STAGES.length}
        aria-valuenow={index + 1}
        aria-valuetext={STAGE_LABEL[stage]}
      >
        {HULC_STAGES.map((s, i) => (
          <span
            key={s}
            className={cx(styles.stageSeg, i < index && styles.stageSegOn, i === index && styles.stageSegNow)}
          />
        ))}
      </div>
      <p className={cx(styles.mono, styles.stageCaption)}>
        {PERSON.stageOf(index + 1, HULC_STAGES.length, STAGE_LABEL[stage])}
      </p>
    </div>
  );
}

/**
 * "Stage changed · Contacted → Met up · by Thandi N.". Only enum values are turned into words;
 * ids never show. owner_changed uses the server's fromName / toName; the actor's name is added
 * when the server gives one (full access only). Absent names: the plain wording as before.
 */
export function timelineText(entry: {
  kind: string;
  from: string | null;
  to: string | null;
  actorName?: string | null;
  fromName?: string | null;
  toName?: string | null;
}): string {
  const label = TIMELINE_LABEL[entry.kind] ?? PERSON.storyUpdated;
  const word = (value: string | null): string | null => {
    if (!value) return null;
    if (entry.kind === "stage_changed") return STAGE_LABEL[value as HulcStage] ?? null;
    if (entry.kind === "side_state_changed") return SIDE_STATE_LABEL[value as HulcSideState] ?? null;
    return null;
  };
  let text = label;
  if (entry.kind === "owner_changed") {
    const change = PERSON.ownerChange(entry.fromName ?? null, entry.toName ?? null);
    if (change) text = `${label} · ${change}`;
  } else {
    const from = word(entry.from);
    const to = word(entry.to);
    if (from && to) text = `${label} · ${from} → ${to}`;
    else if (to) text = `${label} · ${to}`;
  }
  return entry.actorName ? `${text} · ${PERSON.by(entry.actorName)}` : text;
}

export function PersonScreen({
  person,
  isCaptain,
  errorCode,
  notice,
  onStage,
  onNextStep,
  onLogContact,
  onReverseOptOut,
  viewerUserId = null,
  onUnassign,
}: PersonScreenProps) {
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const [prayerShown, setPrayerShown] = useState(false);
  const fullName = person.lastName ? `${person.firstName} ${person.lastName}` : person.firstName;
  const full = person.access === "full";
  const optedOut = person.optedOut;
  const minor = person.isMinor;

  if (minor && !isCaptain) {
    return (
      <main className={styles.screen}>
        <div className={styles.stack}>
          <Masthead eyebrow={COMMON.captainOnly} title={person.firstName} />
          <p className={styles.banner} role="status">
            {PERSON.under18Hidden}
          </p>
        </div>
      </main>
    );
  }

  const contact = person.contact;
  // whatsappLink is left out for a no_contact person: no link means no WhatsApp action, and
  // (with full access, an adult, not opted out) the no-contact state.
  const noNumber = full && !minor && !optedOut && (!contact?.whatsapp || !person.whatsappLink);
  const canAct = full && !optedOut;
  const prayer = !minor && !optedOut ? (person.prayerNeeds ?? []) : [];
  const sideState = person.sideState && person.sideState !== "opted_out" ? person.sideState : null;

  async function run(action: Promise<boolean>) {
    if (await action) setSheet(null);
  }

  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={PERSON.eyebrow} title={fullName} />
        <StageBar stage={person.stage} />

        <div className={styles.pills}>
          {minor ? <Pill>{COMMON.under18}</Pill> : null}
          {noNumber ? <Pill tone="muted">{COMMON.noNumber}</Pill> : null}
          {optedOut ? <Pill tone="missing">{COMMON.optedOut}</Pill> : null}
          {sideState ? <Pill tone="muted">{SIDE_STATE_LABEL[sideState]}</Pill> : null}
        </div>

        {optedOut ? (
          <p className={cx(styles.banner, styles.bannerDanger)} role="alert" data-testid="do-not-contact">
            {PERSON.optedOutBanner}
          </p>
        ) : null}
        {noNumber ? (
          <p className={cx(styles.banner, styles.bannerWarn)} data-testid="no-contact">
            {PERSON.noContactBanner}
          </p>
        ) : null}
        {minor ? <p className={styles.banner}>{PERSON.under18Banner}</p> : null}
        {!full ? (
          <p className={styles.banner} data-testid="inbox-only">
            {PERSON.inboxOnly}
          </p>
        ) : null}
        {notice ? (
          <p className={cx(styles.banner, styles.bannerGood)} role="status">
            {notice}
          </p>
        ) : null}
        {errorCode && !sheet ? <ErrorBanner code={errorCode} /> : null}

        <div className={styles.actionRow}>
          {person.whatsappLink ? (
            <button type="button" className={styles.primary} onClick={() => setSheet("whatsapp")} data-testid="whatsapp">
              {PERSON.whatsapp}
            </button>
          ) : null}
          {canAct ? (
            <>
              <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => setSheet("log")}>
                {PERSON.logContact}
              </button>
              <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => setSheet("stage")}>
                {PERSON.more}
              </button>
            </>
          ) : null}
          {optedOut && isCaptain && full ? (
            <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => setSheet("reverse")}>
              {PERSON.reverse}
            </button>
          ) : null}
          {onUnassign && canUnassign(person, isCaptain, viewerUserId) ? (
            <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => setSheet("unassign")} data-testid="unassign">
              {PERSON.unassign}
            </button>
          ) : null}
        </div>

        {person.campusName || full ? (
          <section className={styles.panel} data-testid="person-campus-owner">
            {person.campusName ? (
              <>
                <span className={styles.label}>{PERSON.campus}</span>
                <span>{person.campusName}</span>
              </>
            ) : null}
            {full ? (
              <>
                <span className={styles.label}>{PERSON.owner}</span>
                <span data-testid="owner-name">
                  {person.ownerName ?? (person.ownerUserId ? PERSON.ownerSomeone : PERSON.ownerNone)}
                </span>
              </>
            ) : null}
          </section>
        ) : null}

        {!optedOut ? (
          <section className={cx(styles.panel, styles.nextStep)} data-testid="next-step">
            <span className={styles.label}>{PERSON.nextStep}</span>
            {person.nextStep ? (
              <>
                <strong>{person.nextStep}</strong>
                {person.nextStepAt ? <span className={styles.muted}>{dayAndTime(person.nextStepAt)}</span> : null}
              </>
            ) : (
              <span className={styles.muted}>{PERSON.nextStepEmpty}</span>
            )}
            {canAct ? (
              <button type="button" className={styles.link} onClick={() => setSheet("next")}>
                {person.nextStep ? PERSON.editNextStep : PERSON.addNextStep}
              </button>
            ) : null}
          </section>
        ) : null}

        {!optedOut && !minor && contact && (contact.whatsapp || contact.email) ? (
          <section className={styles.panel} data-testid="contact">
            {contact.whatsapp ? (
              <>
                <span className={styles.label}>{PERSON.number}</span>
                {telHref(contact.whatsapp) ? (
                  <a
                    className={cx(styles.number, styles.phoneLink)}
                    href={telHref(contact.whatsapp)!}
                    aria-label={PERSON.callNumber(formatPhone(contact.whatsapp))}
                    data-testid="contact-phone-link"
                  >
                    {formatPhone(contact.whatsapp)}
                  </a>
                ) : (
                  <span className={styles.number}>{formatPhone(contact.whatsapp)}</span>
                )}
              </>
            ) : null}
            {contact.email ? (
              <>
                <span className={styles.label}>{PERSON.email}</span>
                <span>{contact.email}</span>
              </>
            ) : null}
          </section>
        ) : null}

        {minor && person.schoolName ? (
          <section className={styles.panel}>
            <span className={styles.label}>{PERSON.school}</span>
            <span>{person.schoolName}</span>
          </section>
        ) : null}

        {minor && contact && (contact.guardianName || contact.guardianWhatsapp) ? (
          <section className={styles.panel} data-testid="guardian">
            <span className={styles.label}>
              {PERSON.guardian}
              {contact.guardianRelationship ? ` · ${RELATIONSHIP_LABEL[contact.guardianRelationship]}` : ""}
            </span>
            {contact.guardianName ? <strong>{contact.guardianName}</strong> : null}
            {contact.guardianWhatsapp ? (
              telHref(contact.guardianWhatsapp) ? (
                <a
                  className={cx(styles.number, styles.phoneLink)}
                  href={telHref(contact.guardianWhatsapp)!}
                  aria-label={PERSON.callNumber(formatPhone(contact.guardianWhatsapp))}
                  data-testid="guardian-phone-link"
                >
                  {formatPhone(contact.guardianWhatsapp)}
                </a>
              ) : (
                <span className={styles.number}>{formatPhone(contact.guardianWhatsapp)}</span>
              )
            ) : null}
            {waLink(contact.guardianWhatsapp) ? (
              <a
                className={cx(styles.secondary, styles.small)}
                href={waLink(contact.guardianWhatsapp)!}
                target="_blank"
                rel="noopener noreferrer"
              >
                {PERSON.whatsapp}
              </a>
            ) : null}
          </section>
        ) : null}

        {!minor && !optedOut && person.responses.length > 0 ? (
          <section className={styles.stackTight}>
            <h2 className={styles.sectionTitle}>{PERSON.tonight}</h2>
            <div className={styles.pills}>
              {person.responses.map((r) => (
                <Pill key={r}>{TONIGHT_LABEL_THEY[r]}</Pill>
              ))}
            </div>
          </section>
        ) : null}

        {prayer.length > 0 ? (
          <section className={styles.panel} data-testid="prayer">
            <span className={styles.label}>{PERSON.prayerTitle}</span>
            {prayerShown ? (
              <>
                {prayer.map((need) => (
                  <p key={need.createdAt} className={styles.prayerText}>
                    {need.body}
                  </p>
                ))}
                <button type="button" className={styles.link} onClick={() => setPrayerShown(false)}>
                  {PERSON.prayerHide}
                </button>
              </>
            ) : (
              <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => setPrayerShown(true)}>
                {PERSON.prayerReveal}
              </button>
            )}
          </section>
        ) : null}

        {person.timeline ? (
          <section className={styles.stackTight}>
            <h2 className={styles.sectionTitle}>{PERSON.story}</h2>
            {person.timeline.length === 0 ? (
              <p className={styles.muted}>{PERSON.storyEmpty}</p>
            ) : (
              <ul className={styles.story} data-testid="story">
                {person.timeline.map((entry, i) => (
                  <li key={`${entry.at}-${i}`} className={styles.storyItem}>
                    <span className={styles.mono}>{shortDay(entry.at)}</span>
                    <span>{timelineText(entry)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        <p className={styles.privacy}>{PERSON.privacy}</p>
      </div>

      {sheet === "whatsapp" && person.whatsappLink ? (
        <Sheet title={PERSON.whatsappSheetTitle(person.firstName)} onClose={() => setSheet(null)}>
          <div className={styles.stack}>
            <p className={styles.muted}>{PERSON.whatsappSheetBody}</p>
            {WHATSAPP_FIRST_MESSAGE.status === PLACEHOLDER ? (
              <span className={styles.hint} data-testid="placeholder-label">
                {PERSON.placeholderLabel}
              </span>
            ) : null}
            {/* Exactly the link Backend built: never rebuilt or edited here. */}
            <a
              className={styles.primary}
              href={person.whatsappLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setSheet("did_you")}
            >
              {PERSON.openWhatsapp}
            </a>
          </div>
        </Sheet>
      ) : null}

      {sheet === "did_you" ? (
        <Sheet title={PERSON.didYouTitle(person.firstName)} onClose={() => setSheet(null)}>
          <div className={styles.stackTight}>
            <p className={styles.muted}>{PERSON.didYouBody}</p>
            {errorCode ? <ErrorBanner code={errorCode} /> : null}
            <button
              type="button"
              className={styles.primary}
              onClick={() => void run(onLogContact({ channel: "whatsapp", markContacted: true }))}
            >
              {PERSON.didYouYes}
            </button>
            <button type="button" className={styles.secondary} onClick={() => setSheet(null)}>
              {PERSON.didYouNo}
            </button>
          </div>
        </Sheet>
      ) : null}

      {sheet === "log" ? (
        <LogContactSheet
          name={person.firstName}
          errorCode={errorCode}
          onClose={() => setSheet(null)}
          onSave={(body) => run(onLogContact(body))}
        />
      ) : null}

      {sheet === "stage" ? (
        <StageSheet
          person={person}
          errorCode={errorCode}
          onClose={() => setSheet(null)}
          onSave={(body) => run(onStage(body))}
        />
      ) : null}

      {sheet === "next" ? (
        <NextStepSheet
          person={person}
          errorCode={errorCode}
          onClose={() => setSheet(null)}
          onSave={(body) => run(onNextStep(body))}
        />
      ) : null}

      {sheet === "unassign" && onUnassign ? (
        <UnassignSheet name={person.firstName} errorCode={errorCode} onClose={() => setSheet(null)} onConfirm={() => run(onUnassign())} />
      ) : null}

      {sheet === "reverse" ? (
        <ReverseSheet
          name={person.firstName}
          errorCode={errorCode}
          onClose={() => setSheet(null)}
          onSave={(reason) => run(onReverseOptOut(reason))}
        />
      ) : null}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------

/** The parent closes the sheet on success; on failure it stays open and can be tried again. */
function useSaving<T>(onSave: (value: T) => Promise<void>) {
  const [saving, setSaving] = useState(false);
  return {
    saving,
    save: async (value: T) => {
      if (saving) return;
      setSaving(true);
      try {
        await onSave(value);
      } finally {
        setSaving(false);
      }
    },
  };
}

function LogContactSheet({
  name,
  errorCode,
  onClose,
  onSave,
}: {
  name: string;
  errorCode?: unknown;
  onClose: () => void;
  onSave: (body: HulcContactLogBody) => Promise<void>;
}) {
  const uid = useId();
  const [channel, setChannel] = useState<HulcContactLogBody["channel"] | null>(null);
  const [note, setNote] = useState("");
  const [markContacted, setMarkContacted] = useState(true);
  const [error, setError] = useState<HulcUiCode | undefined>(undefined);
  const { saving, save } = useSaving(onSave);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!channel) return setError("missing_channel");
    setError(undefined);
    const trimmed = note.trim();
    void save({ channel, note: trimmed ? trimmed.slice(0, NOTE_MAX) : null, markContacted });
  }

  return (
    <Sheet title={PERSON.logTitle(name)} onClose={onClose}>
      <form className={styles.stack} onSubmit={submit} noValidate>
        <fieldset id={`${uid}-channel`} className={styles.field}>
          <legend className={styles.label}>{PERSON.logChannel}</legend>
          <div className={cx(styles.radioPair, styles.radioStack)}>
            {CHANNELS.map((key) => (
              <label key={key} className={styles.radio}>
                <input type="radio" name={`${uid}-channel`} value={key} checked={channel === key} onChange={() => setChannel(key)} />
                {CHANNEL_LABEL[key]}
              </label>
            ))}
          </div>
          <FieldError id={`${uid}-channel-error`} code={error} />
        </fieldset>
        <TextField id={`${uid}-note`} label={PERSON.logNote} optional multiline maxLength={NOTE_MAX} value={note} onChange={setNote} />
        <label className={styles.check} htmlFor={`${uid}-mark`}>
          <input id={`${uid}-mark`} type="checkbox" checked={markContacted} onChange={(e) => setMarkContacted(e.target.checked)} />
          <span className={styles.checkText}>{PERSON.logMarkContacted}</span>
        </label>
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        <div className={styles.sheetFooter} data-testid="sheet-footer">
          <button type="submit" className={styles.primary} disabled={saving}>
            {saving ? PERSON.saving : PERSON.save}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

type SideChoice = "keep" | "clear" | HulcSideState;

function StageSheet({
  person,
  errorCode,
  onClose,
  onSave,
}: {
  person: HulcPersonDetail;
  errorCode?: unknown;
  onClose: () => void;
  onSave: (body: HulcStageBody) => Promise<void>;
}) {
  const uid = useId();
  const [stage, setStage] = useState<HulcStage>(person.stage);
  const [side, setSide] = useState<SideChoice>("keep");
  const { saving, save } = useSaving(onSave);

  function submit(event: FormEvent) {
    event.preventDefault();
    // sideState left out keeps it; "clear" clears it (contract HulcStageBody).
    void save(side === "keep" ? { stage } : { stage, sideState: side });
  }

  return (
    <Sheet title={PERSON.stageTitle(person.firstName)} onClose={onClose}>
      <form className={styles.stack} onSubmit={submit} noValidate>
        <fieldset className={styles.field}>
          <legend className={styles.label}>{PERSON.stage}</legend>
          <div className={cx(styles.radioPair, styles.radioStack)}>
            {HULC_STAGES.map((key) => (
              <label key={key} className={styles.radio}>
                <input type="radio" name={`${uid}-stage`} value={key} checked={stage === key} onChange={() => setStage(key)} />
                {STAGE_LABEL[key]}
              </label>
            ))}
          </div>
        </fieldset>
        <div className={styles.field}>
          <label htmlFor={`${uid}-side`} className={styles.label}>
            {PERSON.sideStateTitle}
          </label>
          <select id={`${uid}-side`} className={styles.input} value={side} onChange={(e) => setSide(e.target.value as SideChoice)}>
            <option value="keep">
              {person.sideState ? `${PERSON.sideStateKeep} (${SIDE_STATE_LABEL[person.sideState]})` : PERSON.sideStateKeep}
            </option>
            <option value="clear">{PERSON.sideStateClear}</option>
            {HULC_SIDE_STATES.map((key) => (
              <option key={key} value={key}>
                {SIDE_STATE_LABEL[key]}
              </option>
            ))}
          </select>
        </div>
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        <div className={styles.sheetFooter} data-testid="sheet-footer">
          <button type="submit" className={styles.primary} disabled={saving}>
            {saving ? PERSON.saving : PERSON.save}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function NextStepSheet({
  person,
  errorCode,
  onClose,
  onSave,
}: {
  person: HulcPersonDetail;
  errorCode?: unknown;
  onClose: () => void;
  onSave: (body: HulcNextStepBody) => Promise<void>;
}) {
  const uid = useId();
  const [text, setText] = useState(person.nextStep ?? "");
  const [when, setWhen] = useState(toSastInput(person.nextStepAt));
  const [error, setError] = useState<HulcUiCode | undefined>(undefined);
  const { saving, save } = useSaving(onSave);

  function submit(event: FormEvent) {
    event.preventDefault();
    const nextStep = text.trim().replace(/\s+/g, " ");
    if (!nextStep || nextStep.length > NEXT_STEP_MAX) return setError("check_next_step");
    setError(undefined);
    void save({ nextStep, nextStepAt: fromSastInput(when) });
  }

  return (
    <Sheet title={PERSON.nextStepTitle} onClose={onClose}>
      <form className={styles.stack} onSubmit={submit} noValidate>
        <TextField
          id={`${uid}-text`}
          label={PERSON.nextStepLabel}
          maxLength={NEXT_STEP_MAX}
          value={text}
          onChange={setText}
          errorCode={error}
        />
        <div className={styles.field}>
          <label htmlFor={`${uid}-when`} className={styles.label}>
            {PERSON.nextStepWhen}
            <span className={styles.optional}>({COMMON.optional})</span>
          </label>
          <input id={`${uid}-when`} type="datetime-local" className={styles.input} value={when} onChange={(e) => setWhen(e.target.value)} />
        </div>
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        <div className={styles.sheetFooter} data-testid="sheet-footer">
          <button type="submit" className={styles.primary} disabled={saving}>
            {saving ? PERSON.saving : PERSON.save}
          </button>
        </div>
        {person.nextStep ? (
          <button type="button" className={styles.link} disabled={saving} onClick={() => void save({ nextStep: null, nextStepAt: null })}>
            {PERSON.nextStepClear}
          </button>
        ) : null}
      </form>
    </Sheet>
  );
}

function UnassignSheet({
  name,
  errorCode,
  onClose,
  onConfirm,
}: {
  name: string;
  errorCode?: unknown;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { saving, save } = useSaving<void>(onConfirm);
  return (
    <Sheet title={PERSON.unassignTitle(name)} onClose={onClose}>
      <div className={styles.stackTight}>
        <p className={styles.muted}>{PERSON.unassignBody}</p>
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        <button type="button" className={styles.primary} disabled={saving} onClick={() => void save()} data-testid="unassign-confirm">
          {saving ? PERSON.unassigning : PERSON.unassignConfirm}
        </button>
        <button type="button" className={styles.secondary} onClick={onClose}>
          {COMMON.cancel}
        </button>
      </div>
    </Sheet>
  );
}

function ReverseSheet({
  name,
  errorCode,
  onClose,
  onSave,
}: {
  name: string;
  errorCode?: unknown;
  onClose: () => void;
  onSave: (reason: string) => Promise<void>;
}) {
  const uid = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<HulcUiCode | undefined>(undefined);
  const { saving, save } = useSaving(onSave);

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = reason.trim();
    // Required (contract: 1-500 characters).
    if (!trimmed) return setError("missing_reason_text");
    setError(undefined);
    void save(trimmed.slice(0, REASON_MAX));
  }

  return (
    <Sheet title={PERSON.reverseTitle(name)} onClose={onClose}>
      <form className={styles.stack} onSubmit={submit} noValidate>
        <p className={styles.muted}>{PERSON.reverseBody}</p>
        <TextField
          id={`${uid}-reason`}
          label={PERSON.reverseReason}
          multiline
          maxLength={REASON_MAX}
          value={reason}
          onChange={setReason}
          errorCode={error}
        />
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        <div className={styles.sheetFooter} data-testid="sheet-footer">
          <button type="submit" className={styles.primary} disabled={saving}>
            {saving ? PERSON.saving : PERSON.reverse}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
