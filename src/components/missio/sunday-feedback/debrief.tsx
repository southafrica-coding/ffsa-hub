import { Fragment } from "react";
import { asRating } from "@/lib/missio/sunday-feedback/format";
import { teamCopy, type TeamQuestionField } from "@/lib/missio/sunday-feedback/teams";
import type { DebriefInviteState, DebriefNote, SundayDebriefView } from "@/lib/missio/sunday-feedback/types";
import styles from "./debrief.module.css";

const STATE_LABEL: Record<DebriefInviteState, string> = {
  submitted: "Submitted",
  sent: "Sent",
  missing: "Missing",
};

const PILL: Record<DebriefInviteState, string> = {
  submitted: styles.pillSubmitted,
  sent: styles.pillSent,
  missing: styles.pillMissing,
};

function teamStates(notes: DebriefNote[]): DebriefInviteState[] {
  const order: DebriefInviteState[] = ["submitted", "sent", "missing"];
  return order.filter((state) => notes.some((note) => note.state === state));
}

function teamAnswerRow(field: TeamQuestionField, value: unknown): { label: string; value: string } | null {
  if (value == null || value === "") return null;
  if (field.kind === "scale") {
    const rating = asRating(value);
    if (rating == null) return null;
    return { label: "Rating", value: `${rating}/5` };
  }
  return { label: "Details", value: String(value) };
}

/** Short labels so the facts grid stays inside 390px. Empty answers are omitted.
 * Unknown keys (including leftover Tech `av_quality` / `equipment` rows) are
 * shown with the stored key as the label so the debrief never crashes; they
 * are not remapped to Rating/Details.
 */

export function teamAnswerFacts(
  teamAnswers: Record<string, unknown> | null | undefined,
  kind: SundayDebriefView["teams"][number]["kind"],
): Array<{ label: string; value: string }> {
  const answers = teamAnswers ?? {};
  const rows: Array<{ label: string; value: string }> = [];
  const seen = new Set<string>();
  const fields = kind ? teamCopy(kind).fields : [];
  for (const field of fields) {
    seen.add(field.key);
    const row = teamAnswerRow(field, answers[field.key]);
    if (row) rows.push(row);
  }
  for (const [key, value] of Object.entries(answers)) {
    if (seen.has(key) || value == null || value === "") continue;
    rows.push({ label: key, value: String(value) });
  }
  return rows;
}

function NoteFacts({ note, kind }: { note: DebriefNote; kind: SundayDebriefView["teams"][number]["kind"] }) {
  if (note.state !== "submitted") return null;
  const extras = teamAnswerFacts(note.teamAnswers, kind);
  return (
    <div className={styles.note}>
      {note.position ? <p className={styles.position}>{note.position}</p> : null}
      {note.rating != null ? <p className={styles.rating}>Overall {note.rating}/5</p> : null}
      <dl className={styles.facts}>
        {note.wentWell ? (
          <>
            <dt>Went well</dt>
            <dd>{note.wentWell}</dd>
          </>
        ) : null}
        {note.improve ? (
          <>
            <dt>Improve</dt>
            <dd>{note.improve}</dd>
          </>
        ) : null}
        {note.issues ? (
          <>
            <dt>Issues</dt>
            <dd>{note.issues}</dd>
          </>
        ) : null}
        {note.celebrateFollowup ? (
          <>
            <dt>Celebrate</dt>
            <dd>{note.celebrateFollowup}</dd>
          </>
        ) : null}
        {extras.map((item, index) => (
          <Fragment key={`${item.label}-${index}`}>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

export function SundayDebrief({ view }: { view: SundayDebriefView }) {
  return (
    <section className={styles.panel} data-testid="sunday-feedback-debrief" aria-labelledby="sunday-debrief-title">
      <p className={styles.eyebrow}>Last Sunday</p>
      <h2 id="sunday-debrief-title" className={styles.title}>
        Team notes
      </h2>
      <p className={styles.date}>{view.serviceDateLabel}</p>
      {view.teams.length === 0 ? (
        <p className={styles.empty}>No notes were requested for last Sunday.</p>
      ) : (
        <div className={styles.teams}>
          {view.teams.map((team) => {
            const compact = team.notes.every((note) => note.state !== "submitted");
            return (
              <article
                key={team.key}
                className={compact ? `${styles.team} ${styles.compact}` : styles.team}
                data-testid={`debrief-team-${team.key}`}
              >
                <div className={styles.teamHead}>
                  <div className={styles.name}>{team.label}</div>
                  <div className={styles.pills}>
                    {teamStates(team.notes).map((state) => (
                      <span key={state} className={PILL[state]}>
                        {STATE_LABEL[state]}
                      </span>
                    ))}
                  </div>
                </div>
                {team.notes.map((note) => (
                  <NoteFacts key={note.inviteId} note={note} kind={team.kind} />
                ))}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
