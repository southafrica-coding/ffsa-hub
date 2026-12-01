"use client";

import { useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { missioSkinVars } from "@/components/missio/access";
import { missioBody, missioDisplay } from "@/components/missio/fonts";
import { MissioPublicMark } from "@/components/missio/public-mark";
import {
  SERVE_JOIN_DATA_CONSENT_TEXT,
  SERVE_JOIN_GUARDIAN_CONSENT_TEXT,
  SERVE_JOIN_PHOTO_CONSENT_TEXT,
  SERVE_JOIN_PRIVACY_HREF,
  SERVE_JOIN_WHATSAPP_OPT_IN_TEXT,
} from "@/lib/missio/serve-join/consent";
import { JOIN_HONEYPOT_NAME } from "@/lib/missio/serve-join/constants";
import { cleanServedBefore, type ServedBeforeMap } from "@/lib/missio/serve-join/served-before";
import {
  AGE_BANDS,
  AGE_BAND_LABELS,
  AVAILABILITY_LABELS,
  AVAILABILITY_OPTIONS,
  EXPERIENCE_LABELS,
  EXPERIENCE_OPTIONS,
  PERSON_ROLES,
  ROLE_LABELS,
  TIME_LABELS,
  TIME_OPTIONS,
  type JoinPersonInput,
} from "@/lib/missio/serve-join/schema";
import type { ConfirmationView, ServeJoinFormView } from "@/lib/missio/serve-join/types";
import { CAMPUS_LABEL } from "@/lib/missio/serve-join/labels";
import { DEFAULT_SERVE_FORM_INTRO, DEFAULT_SERVE_FORM_QUESTIONS, DEFAULT_SERVE_FORM_TITLE, serveTeamPublicDescription } from "@/lib/missio/serve-form-config";
import { SERVE_TEAMS } from "@/lib/missio/serve-teams";
import { resolvePreselectedTeamId } from "@/components/missio/sundays-types";
import styles from "./public-form.module.css";

const skin = missioSkinVars() as CSSProperties;

const STATUS_COPY = {
  invalid: { title: "This link doesn't work", body: "Ask your pastor to send it again." },
  expired: { title: "This link has expired", body: "Ask your pastor for a new one." },
  used: { title: "This link was already used", body: "If you need to change something, message Missio on WhatsApp." },
  limited: { title: "Too many tries", body: "Wait a minute, then open the form again." },
  unavailable: { title: "Missio didn't load this form", body: "Try again in a moment." },
  opening: { title: "Opening soon", body: "This form is opening soon. Please check back shortly." },
} as const;

function emptyPerson(role: JoinPersonInput["role"], kind: JoinPersonInput["kind"]): JoinPersonInput {
  return {
    role,
    kind,
    firstName: "",
    lastName: undefined,
    phone: undefined,
    email: undefined,
    teamIds: [],
    servedBefore: {},
  };
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function JoinStatus({ state }: { state: keyof typeof STATUS_COPY }) {
  const copy = STATUS_COPY[state];
  return (
    <div className={`${styles.page} ${missioBody.variable} ${missioDisplay.variable} ${missioBody.className}`} style={skin}>
      <div className={styles.column}>
        <MissioPublicMark />
        <h1 className={styles.title}>{copy.title}</h1>
        <p className={styles.lede}>{copy.body}</p>
      </div>
    </div>
  );
}

export function JoinConfirmation({ view }: { view: ConfirmationView }) {
  return (
    <div className={`${styles.page} ${missioBody.variable} ${missioDisplay.variable} ${missioBody.className}`} style={skin}>
      <div className={styles.column}>
        <MissioPublicMark />
        <h1 className={styles.sentTitle}>Thank you</h1>
        <p className={styles.lede}>We’ve got this. A team leader will follow up about serving and Planning Center.</p>
        <div className={styles.people}>
          {view.people.map((person) => (
            <article key={`${person.name}-${person.roleLabel}`} className={styles.card}>
              <p className={styles.cardName}>{person.name}</p>
              <p className={styles.role}>
                {person.roleLabel}
                {person.ageBand ? ` · ${AGE_BAND_LABELS[person.ageBand]}` : ""}
                {person.teams.length ? ` · ${person.teams.join(", ")}` : ""}
              </p>
              <p className={styles.pco}>
                {person.pco.message}
              </p>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}

export function PublicJoinForm({
  view,
  token,
  endpoint,
  preselectedTeamId = null,
}: {
  view: ServeJoinFormView;
  token: string | null;
  endpoint: string;
  /** Public form team id from ?team=. Unknown values are ignored. */
  preselectedTeamId?: string | null;
}) {
  const startedAt = useMemo(() => Date.now(), []);
  // Never fall back to SERVE_TEAMS for ?team=: a team hidden in Form settings must not be preselectable when view.teams is empty or omits it.
  const initialTeamId = resolvePreselectedTeamId(preselectedTeamId, view.teams);
  const [people, setPeople] = useState<JoinPersonInput[]>(() => [
    {
      role: "submitter",
      kind: "adult",
      firstName: view.prefill.firstName ?? "",
      lastName: view.prefill.lastName,
      phone: view.prefill.phone ?? "",
      email: view.prefill.email,
      teamIds: initialTeamId ? [initialTeamId] : [],
      servedBefore: {},
    },
  ]);
  const [timeIds, setTimeIds] = useState<Array<(typeof TIME_OPTIONS)[number]>>([]);
  const [availability, setAvailability] = useState<(typeof AVAILABILITY_OPTIONS)[number] | "">("");
  const [experience, setExperience] = useState<(typeof EXPERIENCE_OPTIONS)[number] | "">("");
  const [inHouseChurch, setInHouseChurch] = useState<boolean | null>(null);
  const [houseId, setHouseId] = useState("");
  const [campus, setCampus] = useState<"potch" | "jhb" | "">("");
  const [note, setNote] = useState("");
  const [photoConsent, setPhotoConsent] = useState(false);
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [dataConsent, setDataConsent] = useState(false);
  const [guardianConsent, setGuardianConsent] = useState(false);
  const [honeypot, setHoneypot] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationView | null>(null);

  const teams = view.teams.length > 0 ? view.teams : SERVE_TEAMS;
  const title = view.title?.trim() || DEFAULT_SERVE_FORM_TITLE;
  const intro = view.intro?.trim() || DEFAULT_SERVE_FORM_INTRO;
  const questions = view.questions ?? DEFAULT_SERVE_FORM_QUESTIONS;

  function updatePerson(index: number, patch: Partial<JoinPersonInput>) {
    setPeople((current) => current.map((person, i) => (i === index ? { ...person, ...patch } : person)));
  }

  function setTeams(index: number, teamIds: string[]) {
    setPeople((current) =>
      current.map((person, i) =>
        i === index ? { ...person, teamIds, servedBefore: cleanServedBefore(teamIds, person.servedBefore) } : person
      )
    );
  }

  function setServedBefore(index: number, teamId: string, value: boolean) {
    setPeople((current) =>
      current.map((person, i) => {
        if (i !== index) return person;
        const servedBefore: ServedBeforeMap = { ...(person.servedBefore ?? {}) };
        if (servedBefore[teamId] === value) delete servedBefore[teamId];
        else servedBefore[teamId] = value;
        return { ...person, servedBefore };
      })
    );
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          [JOIN_HONEYPOT_NAME]: honeypot,
          startedAt,
          people: questions.family ? people : people.slice(0, 1),
          timeIds: questions.availability ? timeIds : [],
          availability: questions.availability ? availability || undefined : undefined,
          experience: questions.servedBefore ? experience || undefined : undefined,
          inHouseChurch: questions.houseChurch ? Boolean(inHouseChurch) : undefined,
          houseId: questions.houseChurch && inHouseChurch ? houseId || undefined : undefined,
          campus: questions.houseChurch && inHouseChurch === false ? campus || undefined : undefined,
          note,
          photoConsent,
          whatsappOptIn: whatsappOptIn || undefined,
          dataConsent: dataConsent || undefined,
          guardianConsent: guardianConsent || undefined,
        }),
      });
      const body = (await response.json().catch(() => null)) as
        | ConfirmationView
        | { error?: string; code?: string }
        | null;
      if (!response.ok || !body || !("people" in body)) {
        setError((body && "error" in body && body.error) || "Check the fields and try again.");
        return;
      }
      setConfirmation(body);
    } catch {
      setError("Missio couldn't save this just now.");
    } finally {
      setBusy(false);
    }
  }

  if (confirmation) return <JoinConfirmation view={confirmation} />;

  return (
    <div className={`${styles.page} ${missioBody.variable} ${missioDisplay.variable} ${missioBody.className}`} style={skin}>
      <form onSubmit={onSubmit}>
        <div className={styles.column}>
          <MissioPublicMark />
          <h1 className={styles.title}>{title}</h1>
          <p className={styles.lede}>{intro}</p>

          <section className={styles.section} id="teams" aria-labelledby="you-heading">
            <h2 id="you-heading">You</h2>
            <div className={styles.row}>
              <label className={styles.field}>
                First name <span className={styles.req}>*</span>
                <input
                  name="firstName"
                  autoComplete="given-name"
                  required
                  value={people[0]?.firstName ?? ""}
                  onChange={(event) => updatePerson(0, { firstName: event.target.value })}
                />
              </label>
              <label className={styles.field}>
                Surname <span className={styles.req}>*</span>
                <input
                  name="lastName"
                  autoComplete="family-name"
                  required
                  value={people[0]?.lastName ?? ""}
                  onChange={(event) => updatePerson(0, { lastName: event.target.value })}
                />
              </label>
            </div>
            <label className={styles.field}>
              WhatsApp number <span className={styles.req}>*</span>
              <input
                name="phone"
                type="tel" maxLength={32}
                autoComplete="tel"
                required
                readOnly={Boolean(view.prefill.phoneLocked)}
                value={people[0]?.phone ?? ""}
                onChange={(event) => updatePerson(0, { phone: event.target.value })}
              />
            </label>
            <label className={styles.field}>
              Email <span className={styles.req}>*</span>
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                value={people[0]?.email ?? ""}
                onChange={(event) => updatePerson(0, { email: event.target.value })}
              />
            </label>
            <p className={styles.legend}>
              Where could you serve? <span className={styles.req}>*</span>
            </p>
            <p className={styles.hint}>Pick every team that interests you.</p>
            <TeamChips
              labelledBy="you-heading"
              selected={people[0]?.teamIds ?? []}
              servedBefore={people[0]?.servedBefore}
              askServedBefore={questions.servedBefore}
              onChange={(teamIds) => setTeams(0, teamIds)}
              onServedBefore={(teamId, value) => setServedBefore(0, teamId, value)}
              teams={teams}
            />
          </section>

          {questions.availability ? (
          <section className={styles.section} id="teams-when" aria-labelledby="when-heading">
            <h2 id="when-heading">When are you free?</h2>
            <p className={styles.legend}>
              How often <span className={styles.req}>*</span>
            </p>
            <div className={styles.choices}>
              {AVAILABILITY_OPTIONS.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={styles.choice}
                  aria-pressed={availability === id}
                  onClick={() => setAvailability(id)}
                >
                  {AVAILABILITY_LABELS[id]}
                </button>
              ))}
            </div>
            <p className={styles.legend}>
              When you could help <span className={styles.req}>*</span>
            </p>
            <div className={styles.chips}>
              {TIME_OPTIONS.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={styles.chip}
                  aria-pressed={timeIds.includes(id)}
                  onClick={() => setTimeIds((current) => toggle(current, id))}
                >
                  {TIME_LABELS[id]}
                </button>
              ))}
            </div>
          </section>

          ) : null}

          <section className={styles.section} aria-labelledby="background-heading">
            <h2 id="background-heading">A little background</h2>
            {questions.servedBefore ? (
              <>
                <p className={styles.hint}>
                  Have you served on a church team before? <span className={styles.req}>*</span>
                </p>
                <div className={styles.choices}>
                  {EXPERIENCE_OPTIONS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={styles.choice}
                      aria-pressed={experience === id}
                      onClick={() => setExperience(id)}
                    >
                      {EXPERIENCE_LABELS[id]}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            <label className={styles.field}>
              Anything else we should know?
              <textarea name="note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
            </label>
          </section>

          {questions.family ? (
          <section className={styles.section} id="family" aria-labelledby="family-heading">
            <h2 id="family-heading">Your family</h2>
            <p className={styles.hint}>Add anyone else who might serve, including children. Adults can pick their own teams.</p>
            {people.slice(1).map((person, offset) => {
              const index = offset + 1;
              return (
                <div key={index} className={styles.person}>
                  <div className={styles.personHead}>
                    <p className={styles.legend} style={{ margin: 0 }}>
                      {ROLE_LABELS[person.role]}
                    </p>
                    <button type="button" className={styles.remove} onClick={() => setPeople((current) => current.filter((_, i) => i !== index))}>
                      Remove
                    </button>
                  </div>
                  <label className={styles.field}>
                    Who are they?
                    <select
                      value={person.role}
                      onChange={(event) => {
                        const role = event.target.value as JoinPersonInput["role"];
                        const kind = role === "child" ? "child" : "adult";
                        updatePerson(index, { role, kind, ageBand: kind === "child" ? person.ageBand : undefined });
                      }}
                    >
                      {PERSON_ROLES.filter((role) => role !== "submitter").map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className={styles.row}>
                    <label className={styles.field}>
                      First name <span className={styles.req}>*</span>
                      <input value={person.firstName} onChange={(event) => updatePerson(index, { firstName: event.target.value })} required />
                    </label>
                    <label className={styles.field}>
                      Surname
                      <input value={person.lastName ?? ""} onChange={(event) => updatePerson(index, { lastName: event.target.value })} />
                    </label>
                  </div>
                  {person.kind === "child" ? (
                    <label className={styles.field}>
                      Age band <span className={styles.req}>*</span>
                      <select
                        value={person.ageBand ?? ""}
                        onChange={(event) => updatePerson(index, { ageBand: event.target.value as JoinPersonInput["ageBand"] })}
                      >
                        <option value="">Choose</option>
                        {AGE_BANDS.map((band) => (
                          <option key={band} value={band}>
                            {AGE_BAND_LABELS[band]}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <>
                      <label className={styles.field}>
                        WhatsApp number
                        <input type="tel" maxLength={32} value={person.phone ?? ""} onChange={(event) => updatePerson(index, { phone: event.target.value })} />
                      </label>
                      <label className={styles.field}>
                        Email
                        <input type="email" value={person.email ?? ""} onChange={(event) => updatePerson(index, { email: event.target.value })} />
                      </label>
                    </>
                  )}
                  <p className={styles.legend}>
                    Teams <span className={styles.req}>*</span>
                  </p>
                  <TeamChips
                    labelledBy="family-heading"
                    idPrefix={`family-${index}`}
                    askServedBefore={questions.servedBefore}
                    selected={person.teamIds}
                    servedBefore={person.servedBefore}
                    onChange={(teamIds) => setTeams(index, teamIds)}
                    onServedBefore={(teamId, value) => setServedBefore(index, teamId, value)}
                    teams={teams}
                  />
                </div>
              );
            })}
            <button
              type="button"
              className={styles.ghost}
              onClick={() => setPeople((current) => [...current, emptyPerson("spouse", "adult")])}
            >
              Add a family member
            </button>
          </section>

          ) : null}

          {questions.houseChurch ? (
          <section className={styles.section} id="house" aria-labelledby="house-heading">
            <h2 id="house-heading">House church</h2>
            <p className={styles.hint}>
              Are you in a Missio house church? <span className={styles.req}>*</span>
            </p>
            <div className={styles.choices}>
              <button type="button" className={styles.choice} aria-pressed={inHouseChurch === true} onClick={() => setInHouseChurch(true)}>
                Yes
              </button>
              <button
                type="button"
                className={styles.choice}
                aria-pressed={inHouseChurch === false}
                onClick={() => {
                  setInHouseChurch(false);
                  setHouseId("");
                }}
              >
                Not yet
              </button>
            </div>
            {inHouseChurch ? (
              <label className={styles.field}>
                Which house? <span className={styles.req}>*</span>
                <select value={houseId} onChange={(event) => setHouseId(event.target.value)} required>
                  <option value="">Choose a house</option>
                  {view.houses.map((house) => (
                    <option key={house.id} value={house.id}>
                      {house.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {inHouseChurch === false ? (
              <label className={styles.field}>
                Which campus? <span className={styles.req}>*</span>
                <select value={campus} onChange={(event) => setCampus(event.target.value as "potch" | "jhb" | "")} required>
                  <option value="">Choose</option>
                  <option value="potch">{CAMPUS_LABEL.potch}</option>
                  <option value="jhb">{CAMPUS_LABEL.jhb}</option>
                </select>
              </label>
            ) : null}
          </section>

          ) : null}

          <section className={styles.section} aria-labelledby="consent-heading">
            <h2 id="consent-heading">Before you send</h2>
            <label className={styles.consent}>
              <input
                type="checkbox"
                checked={dataConsent}
                required
                onChange={(event) => setDataConsent(event.target.checked)}
              />
              <span>
                {SERVE_JOIN_DATA_CONSENT_TEXT}{" "}
                <a href={SERVE_JOIN_PRIVACY_HREF} target="_blank" rel="noreferrer">
                  Privacy notice
                </a>
              </span>
            </label>
            <label className={styles.consent}>
              <input
                type="checkbox"
                checked={whatsappOptIn}
                required
                onChange={(event) => setWhatsappOptIn(event.target.checked)}
              />
              <span>{SERVE_JOIN_WHATSAPP_OPT_IN_TEXT}</span>
            </label>
            <label className={styles.consent}>
              <input type="checkbox" checked={photoConsent} onChange={(event) => setPhotoConsent(event.target.checked)} />
              <span>{SERVE_JOIN_PHOTO_CONSENT_TEXT}</span>
            </label>
            {people.some((person) => person.kind === "child") ? (
              <label className={styles.consent}>
                <input
                  type="checkbox"
                  checked={guardianConsent}
                  required
                  onChange={(event) => setGuardianConsent(event.target.checked)}
                />
                <span>{SERVE_JOIN_GUARDIAN_CONSENT_TEXT}</span>
              </label>
            ) : null}
          </section>

          <label className={styles.honey} aria-hidden="true">
            Company website
            <input tabIndex={-1} autoComplete="off" name={JOIN_HONEYPOT_NAME} value={honeypot} onChange={(event) => setHoneypot(event.target.value)} />
          </label>
          {token ? <input type="hidden" name="token" value={token} /> : null}
          {error ? <p className={styles.error}>{error}</p> : null}
        </div>
        <div className={styles.bar}>
          <button type="submit" className={styles.send} disabled={busy}>
            {busy ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
    </div>
  );
}

function TeamChips({
  labelledBy,
  idPrefix,
  selected,
  servedBefore,
  askServedBefore = true,
  onChange,
  onServedBefore,
  teams,
}: {
  labelledBy: string;
  idPrefix?: string;
  selected: string[];
  servedBefore?: ServedBeforeMap;
  askServedBefore?: boolean;
  onChange: (teamIds: string[]) => void;
  onServedBefore: (teamId: string, value: boolean) => void;
  teams: ServeJoinFormView["teams"];
}) {
  const picked = teams.filter((team) => selected.includes(team.id));
  return (
    <>
      <div className={styles.chips} role="group" aria-labelledby={labelledBy}>
        {teams.map((team) => {
          const hint = serveTeamPublicDescription(team);
          return (
          <button
            key={team.id}
            type="button"
            className={styles.chip}
            aria-pressed={selected.includes(team.id)}
            title={hint}
            onClick={() => onChange(toggle(selected, team.id))}
          >
            <span className={styles.chipLabel}>{team.label}</span>
            {hint ? <span className={styles.chipHint}>{hint}</span> : null}
          </button>
          );
        })}
      </div>
      {askServedBefore && picked.length > 0 ? (
        <div className={styles.servedList}>
          {picked.map((team) => {
            const answer = servedBefore?.[team.id];
            const questionId = `${idPrefix ?? labelledBy}-${team.id}-served`;
            return (
              <div key={team.id} className={styles.servedItem}>
                <p className={styles.servedTeam}>{team.label}</p>
                <p className={styles.servedQ} id={questionId}>
                  Have you served on this team before?
                </p>
                <div className={styles.servedChoices} role="group" aria-labelledby={questionId}>
                  <button
                    type="button"
                    className={styles.choice}
                    aria-pressed={answer === true}
                    onClick={() => onServedBefore(team.id, true)}
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    className={styles.choice}
                    aria-pressed={answer === false}
                    onClick={() => onServedBefore(team.id, false)}
                  >
                    No
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
