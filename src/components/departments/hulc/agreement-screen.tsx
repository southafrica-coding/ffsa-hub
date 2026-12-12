"use client";

/**
 * The HULC volunteer confidentiality step: one screen, shown once, before any HULC data loads.
 * The wording is the single placeholder AGREEMENT_WORDING, shown for whatever version GET
 * just returned (never hardcoded). PLACEHOLDER: PROVISIONAL, pending Jack and POPIA sign-off.
 * A missing or empty version shows a plain "ask your captain" state with no button.
 */
import { agreementWording } from "./agreement";
import { AGREEMENT } from "./copy";
import { ErrorBanner, Masthead } from "./parts";
import styles from "./hulc.module.css";

export interface AgreementScreenProps {
  /** The version the server asked for. Null: the server named none we can show. */
  version: string | null;
  saving?: boolean;
  errorCode?: unknown;
  onAgree: (version: string) => void;
}

export function AgreementScreen({ version, saving = false, errorCode, onAgree }: AgreementScreenProps) {
  const wording = agreementWording(version);
  if (!version || !wording) {
    return (
      <main className={styles.screen} data-testid="agreement-blocked">
        <div className={styles.stack}>
          <Masthead eyebrow={AGREEMENT.eyebrow} title={AGREEMENT.unknownTitle} lede={AGREEMENT.unknownBody} />
        </div>
      </main>
    );
  }
  return (
    <main className={styles.screen} data-testid="agreement" data-version={version}>
      <div className={styles.stack}>
        <Masthead eyebrow={AGREEMENT.eyebrow} title={wording.title} />
        <p className={styles.hint}>
          <span className={styles.placeholderTag}>{AGREEMENT.draftNote}</span>
        </p>
        <ul className={styles.plainList}>
          {wording.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        <button type="button" className={styles.primary} disabled={saving} aria-busy={saving || undefined} onClick={() => onAgree(version)}>
          {saving ? AGREEMENT.agreeing : AGREEMENT.agree}
        </button>
      </div>
    </main>
  );
}
