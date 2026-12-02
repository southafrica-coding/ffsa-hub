"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import content from "@/components/missio/content.module.css";
import { SERVE_JOIN_PUBLIC_URL } from "@/lib/missio/serve-join/constants";
import { PCO_BADGE_SETTINGS_NOTE } from "@/lib/missio/serve-join/pco-status";
import {
  defaultServeFormConfig,
  suggestTeamId,
  validateServeFormConfig,
  visibleServeTeams,
  type ServeFormConfig,
  type ServeFormQuestions,
  type ServeFormTeam,
} from "@/lib/missio/serve-form-config";
import styles from "./volunteers-page.module.css";

const QUESTION_COPY: { key: keyof ServeFormQuestions; title: string; hint: string }[] = [
  { key: "family", title: "Family members", hint: "Let people add a spouse, child, or other family." },
  { key: "houseChurch", title: "House church", hint: "Ask if they’re in a house church, and which campus if not." },
  { key: "availability", title: "Availability", hint: "How often they can serve, and which times." },
  { key: "servedBefore", title: "Served before", hint: "Yes or no under each team they pick." },
];

export function FormSettingsPage({
  initial = null,
  live = initial == null,
}: {
  initial?: { config: ServeFormConfig; persisted: boolean; unapplied: boolean } | null;
  live?: boolean;
}) {
  const [config, setConfig] = useState<ServeFormConfig>(initial?.config ?? defaultServeFormConfig());
  const [unapplied, setUnapplied] = useState(Boolean(initial?.unapplied));
  const [phase, setPhase] = useState<"loading" | "ready" | "error">(initial ? "ready" : "loading");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    fetch("/api/missio/serve-form-config", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || "Form settings didn’t load.");
        return body as { config: ServeFormConfig; unapplied?: boolean };
      })
      .then((body) => {
        if (cancelled) return;
        setConfig(body.config ?? defaultServeFormConfig());
        setUnapplied(Boolean(body.unapplied));
        setPhase("ready");
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "Form settings didn’t load.");
        setPhase("error");
      });
    return () => {
      cancelled = true;
    };
  }, [live]);

  function updateTeam(index: number, patch: Partial<ServeFormTeam>) {
    setConfig((current) => ({
      ...current,
      teams: current.teams.map((team, i) => (i === index ? { ...team, ...patch, id: team.id } : team)),
    }));
  }

  function moveTeam(index: number, direction: -1 | 1) {
    setConfig((current) => {
      const next = index + direction;
      if (next < 0 || next >= current.teams.length) return current;
      const teams = current.teams.slice();
      const [row] = teams.splice(index, 1);
      teams.splice(next, 0, row);
      return { ...current, teams: teams.map((team, sort) => ({ ...team, sort })) };
    });
  }

  function addTeam() {
    setConfig((current) => {
      const id = suggestTeamId("New team", current.teams.map((team) => team.id));
      return {
        ...current,
        teams: [...current.teams, { id, label: "New team", description: "", sort: current.teams.length, hidden: false }],
      };
    });
  }

  async function save() {
    const validated = validateServeFormConfig(config);
    if (!validated.ok) {
      setError(validated.issues[0]?.message ?? "Check the fields and try again.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/missio/serve-form-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validated.config),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error || "Couldn’t save form settings.");
        return;
      }
      setConfig(body.config ?? validated.config);
      setUnapplied(Boolean(body.unapplied));
      setSaved(true);
      setNotice("Saved. The public form will use these settings.");
      window.setTimeout(() => setSaved(false), 2000);
    } finally {
      setBusy(false);
    }
  }

  const previewTeams = useMemo(() => visibleServeTeams(config), [config]);

  return (
    <div className={`${content.page} ${content.reveal} ${styles.wrap}`} data-testid="form-settings-page">
      <Link href="/missio/sundays/volunteers" className={styles.back}>
        ← Volunteers
      </Link>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>Form settings</h1>
          <p className={styles.lede}>
            Change the public serve form. Renaming a team keeps its id, so earlier answers still match.
          </p>
        </div>
      </header>
      <p className={styles.pcoNote}>{PCO_BADGE_SETTINGS_NOTE}</p>
      {unapplied ? (
        <p className={styles.notice} role="status">
          These settings aren’t on this database yet, so save will wait until that’s applied. The public form still uses the
          default teams and questions.
        </p>
      ) : null}
      {phase === "loading" ? <p className={styles.notice}>Loading form settings…</p> : null}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      ) : null}

      <div className={styles.settings}>
        <div className={styles.stack}>
          <section className={styles.panel} aria-labelledby="title-heading">
            <h2 id="title-heading">Title and intro</h2>
            <label className={styles.field}>
              Title
              <input
                value={config.title}
                onChange={(event) => setConfig((current) => ({ ...current, title: event.target.value }))}
                maxLength={120}
              />
            </label>
            <label className={styles.field}>
              Intro
              <textarea
                value={config.intro}
                onChange={(event) => setConfig((current) => ({ ...current, intro: event.target.value }))}
                maxLength={2000}
              />
            </label>
          </section>

          <section className={styles.panel} aria-labelledby="teams-heading">
            <h2 id="teams-heading">Teams</h2>
            <p className={styles.hint}>Drag isn’t required — use the arrows to reorder. Hide a team to take it off the public form without losing past sign-ups.</p>
            {config.teams.map((team, index) => (
              <div key={team.id} className={styles.team}>
                <div className={styles.handles}>
                  <button type="button" aria-label={`Move ${team.label} up`} onClick={() => moveTeam(index, -1)} disabled={index === 0}>
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${team.label} down`}
                    onClick={() => moveTeam(index, 1)}
                    disabled={index === config.teams.length - 1}
                  >
                    ↓
                  </button>
                </div>
                <div className={styles.teamFields}>
                  <label className={styles.field}>
                    Name
                    <input value={team.label} onChange={(event) => updateTeam(index, { label: event.target.value })} maxLength={80} />
                  </label>
                  <label className={styles.field}>
                    Short description
                    <input
                      value={team.description}
                      onChange={(event) => updateTeam(index, { description: event.target.value })}
                      maxLength={200}
                    />
                  </label>
                </div>
                <label className={styles.toggle}>
                  <input
                    type="checkbox"
                    checked={!team.hidden}
                    onChange={(event) => updateTeam(index, { hidden: !event.target.checked })}
                  />
                  Visible
                </label>
              </div>
            ))}
            <button type="button" className={`${styles.ghost} ${styles.add}`} onClick={addTeam}>
              Add a team
            </button>
          </section>

          <section className={styles.panel} aria-labelledby="questions-heading">
            <h2 id="questions-heading">Optional questions</h2>
            {QUESTION_COPY.map((item) => (
              <div key={item.key} className={styles.question}>
                <div>
                  <b>{item.title}</b>
                  <span>{item.hint}</span>
                </div>
                <label className={styles.toggle}>
                  <input
                    type="checkbox"
                    checked={config.questions[item.key]}
                    onChange={(event) =>
                      setConfig((current) => ({
                        ...current,
                        questions: { ...current.questions, [item.key]: event.target.checked },
                      }))
                    }
                  />
                  {config.questions[item.key] ? "On" : "Off"}
                </label>
              </div>
            ))}
          </section>

          <div className={styles.actionsRow}>
            <button type="button" className={styles.primary} onClick={() => void save()} disabled={busy}>
              {saved ? "Saved" : busy ? "Saving…" : "Save changes"}
            </button>
            <a className={styles.ghost} href="/serve/missio/join" target="_blank" rel="noopener noreferrer">
              Preview the form
            </a>
          </div>
        </div>

        <aside className={styles.previewCol}>
          <p className={styles.previewNote}>
            This preview follows the fields on the left. Nothing is saved until you press Save. The public form link shows what’s already saved.
          </p>
          <div className={styles.phone} role="region" aria-label="Live preview">
            <span className={styles.mark}>Missio</span>
            <h3>{config.title.trim() || "I’d like to serve"}</h3>
            <p>{config.intro.trim() || "Tell us how you can serve at Missio."}</p>
            <div className={styles.previewChips}>
              {previewTeams.map((team) => (
                <span key={team.id} className={styles.previewChip} title={team.description || undefined}>
                  {team.label}
                  {team.description ? <span className={styles.previewChipHint}>{team.description}</span> : null}
                </span>
              ))}
            </div>
          </div>
          <a className={styles.previewLink} href={SERVE_JOIN_PUBLIC_URL} target="_blank" rel="noopener noreferrer">
            Open preview in a new tab
          </a>
        </aside>
      </div>
    </div>
  );
}
