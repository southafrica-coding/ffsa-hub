"use client";

import { useEffect, useState } from "react";
import content from "@/components/missio/content.module.css";
import { ROLE_LABELS, AGE_BAND_LABELS } from "@/lib/missio/serve-join/schema";
import type { SignupStatus, SignupView } from "@/lib/missio/serve-join/types";
import styles from "./signups-board.module.css";

const STATUSES: SignupStatus[] = ["new", "reviewed", "invited", "closed"];
const STATUS_LABEL: Record<SignupStatus, string> = {
  new: "New",
  reviewed: "Reviewed",
  invited: "Invited",
  closed: "Closed",
};

const PCO_LABEL: Record<SignupView["people"][number]["pcoStatus"], string> = {
  matched: "Planning Center account found",
  not_found: "No Planning Center account found",
  ambiguous: "Needs a pastor to review the Planning Center match",
  skipped: "Planning Center lookup is off",
};

function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

export function ServeSignupsBoard({
  initial = null,
  live = initial == null,
}: {
  initial?: SignupView[] | null;
  live?: boolean;
}) {
  const [rows, setRows] = useState<SignupView[]>(initial ?? []);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">(initial ? "ready" : "loading");

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    fetch("/api/missio/serve-signups", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || "Sign-ups didn't load.");
        return body as SignupView[];
      })
      .then((list) => {
        if (cancelled) return;
        setRows(Array.isArray(list) ? list : []);
        setPhase("ready");
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "Sign-ups didn't load.");
        setPhase("error");
      });
    return () => {
      cancelled = true;
    };
  }, [live]);

  async function setStatus(id: string, status: SignupStatus) {
    const previous = rows;
    setRows((current) => current.map((row) => (row.id === id ? { ...row, status } : row)));
    const response = await fetch(`/api/missio/serve-signups/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (!response.ok) {
      setRows(previous);
      const body = await response.json().catch(() => null);
      setError(body?.error || "Couldn't update that sign-up.");
    }
  }

  return (
    <section className={`${content.page} ${styles.root}`} data-testid="serve-signups-board" aria-labelledby="signups-heading">
      <h1 id="signups-heading" className={styles.title}>
        Sign-ups
      </h1>
      <p className={styles.sub}>People who asked to serve, and whether we found them in Planning Center.</p>
      {phase === "loading" ? <p className={styles.meta}>Loading sign-ups…</p> : null}
      {error ? <p className={styles.error}>{error}</p> : null}
      {phase === "ready" && rows.length === 0 ? <p className={styles.empty}>No sign-ups yet.</p> : null}
      <ul className={styles.list}>
        {rows.map((row) => (
          <li key={row.id} className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <p className={styles.name}>{row.submitterName}</p>
                <p className={styles.meta}>
                  {formatWhen(row.createdAt)} · {row.source === "whatsapp" ? "WhatsApp link" : row.source === "token" ? "Personal link" : "Open form"}
                </p>
              </div>
              <label className={styles.meta}>
                Status
                <select
                  className={styles.status}
                  aria-label={`Status for ${row.submitterName}`}
                  value={row.status}
                  onChange={(event) => void setStatus(row.id, event.target.value as SignupStatus)}
                >
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABEL[status]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className={styles.facts}>
              <div className={styles.fact}>
                <span className={styles.k}>WhatsApp</span>
                <span className={styles.v}>{row.submitterPhone}</span>
              </div>
              <div className={styles.fact}>
                <span className={styles.k}>Email</span>
                <span className={styles.v}>{row.submitterEmail}</span>
              </div>
              <div className={styles.fact}>
                <span className={styles.k}>When</span>
                <span className={styles.v}>{[row.availabilityLabel, ...row.timeLabels].join(" · ")}</span>
              </div>
              <div className={styles.fact}>
                <span className={styles.k}>House</span>
                <span className={styles.v}>{row.houseLabel ?? row.campusLabel ?? "Not in a house church"}</span>
              </div>
              {row.note ? (
                <div className={styles.fact}>
                  <span className={styles.k}>Note</span>
                  <span className={styles.v}>{row.note}</span>
                </div>
              ) : null}
            </div>
            <ul className={styles.people}>
              {row.people.map((person) => (
                <li key={person.id} className={styles.person}>
                  <p className={styles.name}>{person.name}</p>
                  <p className={styles.role}>
                    {ROLE_LABELS[person.role]}
                    {person.ageBand ? ` · ${AGE_BAND_LABELS[person.ageBand]}` : ` · ${person.kind === "child" ? "Child" : "Adult"}`}
                    {person.teams.length ? ` · ${person.teams.join(", ")}` : ""}
                  </p>
                  <p className={styles.pco}>
                    {PCO_LABEL[person.pcoStatus]}
                    {person.pcoPersonName ? ` · ${person.pcoPersonName}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
