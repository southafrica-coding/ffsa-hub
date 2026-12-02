"use client";

/**
 * One person: stage, actions, next step, number, prayer need (behind a tap), story.
 * Variants: opted out (do not contact), no contact (no number), under 18 (captains only).
 */
import { useState } from "react";
import { COMMON, PERSON, STAGE_LABEL, TONIGHT_LABEL_THEY, WHATSAPP_FIRST_MESSAGE, PLACEHOLDER } from "./copy";
import { Masthead, Pill, Sheet, campusStyle, cx } from "./parts";
import { isCaptainOrAbove } from "./roles";
import styles from "./hulc.module.css";
import { formatPhone, waLink } from "./whatsapp";
import { HULC_STAGES, type HulcViewer } from "@/lib/hulc/contract";
import type { PersonView } from "./view-models";

// NOT WIRED: phase 1 has no person endpoint. Built against view-models.ts only.

export interface PersonScreenProps {
  person: PersonView;
  viewer: HulcViewer;
  /** The viewer's first name, used in the first message. */
  senderName: string;
  /** The prayer text, once the parent has fetched it after onRevealPrayer. */
  prayerText?: string | null;
  onRevealPrayer: () => void;
  onHidePrayer?: () => void;
  onLogContact: () => void;
  onMore: () => void;
  onAddNumber: () => void;
  /** Answer to "Did you message …?" after coming back from WhatsApp. */
  onDidMessage: (messaged: boolean) => void;
}

type OpenSheet = "whatsapp" | "did_you" | null;

export function StageBar({ stage }: { stage: PersonView["stage"] }) {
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

export function PersonScreen({
  person,
  viewer,
  senderName,
  prayerText,
  onRevealPrayer,
  onHidePrayer,
  onLogContact,
  onMore,
  onAddNumber,
  onDidMessage,
}: PersonScreenProps) {
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const { flags } = person;
  const fullName = person.surname ? `${person.firstName} ${person.surname}` : person.firstName;

  if (flags.under18 && !isCaptainOrAbove(viewer)) {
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

  const canMessage = !flags.optedOut && !flags.noContact && !flags.under18 && !!person.phoneE164;
  const message = WHATSAPP_FIRST_MESSAGE.text(person.firstName, senderName, person.campusName);
  const href = canMessage ? waLink(person.phoneE164, message) : null;
  const showPrayer = person.hasPrayerNeed && !flags.under18 && !flags.optedOut;

  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={person.campusName} title={fullName} />
        <StageBar stage={person.stage} />

        <div className={styles.pills}>
          {flags.under18 ? <Pill>{COMMON.under18}</Pill> : null}
          {flags.noContact ? <Pill tone="muted">{COMMON.noNumber}</Pill> : null}
          {flags.optedOut ? <Pill tone="missing">{COMMON.optedOut}</Pill> : null}
          {person.ownerName ? (
            <Pill tone="muted">
              {PERSON.owner}: {person.ownerName}
            </Pill>
          ) : null}
        </div>

        {flags.optedOut ? (
          <p className={cx(styles.banner, styles.bannerDanger)} role="alert" data-testid="do-not-contact">
            {PERSON.optedOutBanner}
          </p>
        ) : null}
        {flags.noContact && !flags.optedOut ? (
          <div className={cx(styles.banner, styles.bannerWarn, styles.bannerRow)}>
            <span>{PERSON.noContactBanner}</span>
          </div>
        ) : null}
        {flags.under18 ? <p className={styles.banner}>{PERSON.under18Banner}</p> : null}

        <div className={styles.actionRow}>
          <button
            type="button"
            className={styles.primary}
            disabled={!href}
            onClick={() => setSheet("whatsapp")}
          >
            {flags.optedOut ? PERSON.whatsappOff : PERSON.whatsapp}
          </button>
          <button type="button" className={cx(styles.secondary, styles.small)} onClick={onLogContact} disabled={flags.optedOut}>
            {PERSON.logContact}
          </button>
          <button type="button" className={cx(styles.secondary, styles.small)} onClick={onMore}>
            {PERSON.more}
          </button>
        </div>

        {flags.noContact && !flags.optedOut && !flags.under18 ? (
          <button type="button" className={styles.secondary} onClick={onAddNumber}>
            {PERSON.addNumber}
          </button>
        ) : null}

        {person.nextStep && !flags.optedOut ? (
          <section className={cx(styles.panel, styles.nextStep)}>
            <span className={styles.label}>{PERSON.nextStep}</span>
            <strong>{person.nextStep.label}</strong>
            <span className={styles.muted}>{person.nextStep.dueLabel}</span>
          </section>
        ) : null}

        {!flags.optedOut && !flags.under18 && person.phoneE164 ? (
          <section className={styles.panel} style={campusStyle(person.campusColour)}>
            <span className={styles.label}>{PERSON.number}</span>
            <span className={styles.number}>{formatPhone(person.phoneE164)}</span>
          </section>
        ) : null}

        {flags.under18 && person.guardian && (person.guardian.name || person.guardian.phoneE164) ? (
          <section className={styles.panel} data-testid="guardian">
            <span className={styles.label}>{PERSON.guardian}</span>
            {person.guardian.name ? <strong>{person.guardian.name}</strong> : null}
            {person.guardian.phoneE164 ? (
              <span className={styles.number}>{formatPhone(person.guardian.phoneE164)}</span>
            ) : null}
            {waLink(person.guardian.phoneE164) ? (
              <a
                className={cx(styles.secondary, styles.small)}
                href={waLink(person.guardian.phoneE164)!}
                target="_blank"
                rel="noopener noreferrer"
              >
                {PERSON.whatsapp}
              </a>
            ) : null}
          </section>
        ) : null}

        {!flags.under18 && !flags.optedOut && person.responses.length > 0 ? (
          <section className={styles.stackTight}>
            <h2 className={styles.sectionTitle}>{PERSON.tonight}</h2>
            <div className={styles.pills}>
              {person.responses.map((r) => (
                <Pill key={r}>{TONIGHT_LABEL_THEY[r]}</Pill>
              ))}
            </div>
          </section>
        ) : null}

        {showPrayer ? (
          <section className={styles.panel} data-testid="prayer">
            <span className={styles.label}>{PERSON.prayerTitle}</span>
            {prayerText ? (
              <>
                <p className={styles.prayerText}>{prayerText}</p>
                {onHidePrayer ? (
                  <button type="button" className={styles.link} onClick={onHidePrayer}>
                    {PERSON.prayerHide}
                  </button>
                ) : null}
              </>
            ) : (
              <button type="button" className={cx(styles.secondary, styles.small)} onClick={onRevealPrayer}>
                {PERSON.prayerReveal}
              </button>
            )}
          </section>
        ) : null}

        {flags.optedOut ? (
          <section className={styles.stackTight}>
            {person.optedOutKept && person.optedOutKept.length > 0 ? (
              <>
                <h2 className={styles.sectionTitle}>{PERSON.kept}</h2>
                <ul className={styles.plainList}>
                  {person.optedOutKept.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            ) : null}
            {person.optedOutDeleted && person.optedOutDeleted.length > 0 ? (
              <>
                <h2 className={styles.sectionTitle}>{PERSON.deleted}</h2>
                <ul className={styles.plainList}>
                  {person.optedOutDeleted.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>
        ) : null}

        <section className={styles.stackTight}>
          <h2 className={styles.sectionTitle}>{PERSON.story}</h2>
          {person.story.length === 0 ? (
            <p className={styles.muted}>{PERSON.storyEmpty}</p>
          ) : (
            <ul className={styles.story}>
              {person.story.map((entry) => (
                <li key={entry.id} className={styles.storyItem}>
                  <span className={styles.mono}>
                    {entry.whenLabel}
                    {entry.byName ? ` · ${entry.byName}` : ""}
                  </span>
                  <span>{entry.text}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className={styles.privacy}>{PERSON.privacy}</p>
      </div>

      {sheet === "whatsapp" && href ? (
        <Sheet title={PERSON.whatsappSheetTitle(person.firstName)} onClose={() => setSheet(null)}>
          <div className={styles.stack}>
            <p className={styles.muted}>{PERSON.whatsappSheetBody}</p>
            {WHATSAPP_FIRST_MESSAGE.status === PLACEHOLDER ? (
              <span className={styles.placeholderTag} data-testid="placeholder-label">
                {PERSON.placeholderLabel}
              </span>
            ) : null}
            <p className={styles.messagePreview}>{message}</p>
            <a
              className={styles.primary}
              href={href}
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
            <button
              type="button"
              className={styles.primary}
              onClick={() => {
                setSheet(null);
                onDidMessage(true);
              }}
            >
              {PERSON.didYouYes}
            </button>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                setSheet(null);
                onDidMessage(false);
              }}
            >
              {PERSON.didYouNo}
            </button>
          </div>
        </Sheet>
      ) : null}
    </main>
  );
}
