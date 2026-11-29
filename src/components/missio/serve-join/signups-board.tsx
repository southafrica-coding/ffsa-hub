"use client";

import { useEffect, useState } from "react";
import content from "@/components/missio/content.module.css";
import { shareQrFilename, shareQrPngDataUrl } from "@/components/share/share-qr-png";
import { SERVE_JOIN_PUBLIC_URL } from "@/lib/missio/serve-join/constants";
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
  const [phase, setPhase] = useState<"loading" | "ready" | "error" | "opening">(initial ? "ready" : "loading");
  const [copied, setCopied] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [downloadingQr, setDownloadingQr] = useState(false);

  useEffect(() => {
    if (!live) return;
    let cancelled = false;
    fetch("/api/missio/serve-signups", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (body && typeof body === "object" && "code" in body && body.code === "opening_soon") {
          return { openingSoon: true as const, message: String(body.error || "Sign-ups are opening soon. Please check back shortly.") };
        }
        if (!response.ok) throw new Error(body?.error || "Sign-ups didn't load.");
        return { openingSoon: false as const, list: Array.isArray(body) ? (body as SignupView[]) : [] };
      })
      .then((result) => {
        if (cancelled) return;
        if (result.openingSoon) {
          setError(result.message);
          setPhase("opening");
          return;
        }
        setRows(result.list);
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

  async function copyFormLink() {
    setActionNotice(null);
    try {
      await navigator.clipboard.writeText(SERVE_JOIN_PUBLIC_URL);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = SERVE_JOIN_PUBLIC_URL;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        setActionNotice("Copy didn’t work here. Select the link and copy it by hand.");
        return;
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function downloadFormQr() {
    setActionNotice(null);
    setDownloadingQr(true);
    try {
      const dataUrl = await shareQrPngDataUrl(SERVE_JOIN_PUBLIC_URL);
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = shareQrFilename("missio-serve-form");
      a.click();
    } catch {
      setActionNotice("Couldn't build the QR image.");
    } finally {
      setDownloadingQr(false);
    }
  }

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
      <div className={styles.head}>
        <div>
          <h1 id="signups-heading" className={styles.title}>
            Sign-ups
          </h1>
          <p className={styles.sub}>People who asked to serve, and whether we found them in Planning Center.</p>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.action} onClick={() => void copyFormLink()} data-testid="copy-serve-form-link">
            {copied ? "Copied" : "Copy serve form link"}
          </button>
          <button
            type="button"
            className={styles.action}
            onClick={() => void downloadFormQr()}
            disabled={downloadingQr}
            data-testid="download-serve-form-qr"
          >
            {downloadingQr ? "Preparing QR…" : "Download QR"}
          </button>
        </div>
      </div>
      {actionNotice ? (
        <p className={styles.error} role="status">
          {actionNotice}
        </p>
      ) : null}
      <p className={styles.formUrl} data-testid="serve-form-url">
        {SERVE_JOIN_PUBLIC_URL}
      </p>
      {phase === "loading" ? <p className={styles.meta}>Loading sign-ups…</p> : null}
      {phase === "opening" ? <p className={styles.empty}>{error ?? "Sign-ups are opening soon. Please check back shortly."}</p> : null}
      {phase === "error" && error ? <p className={styles.error}>{error}</p> : null}
      {phase === "ready" && rows.length === 0 ? <p className={styles.empty}>No sign-ups yet.</p> : null}
      <ul className={styles.list}>
        {rows.map((row) => (
          <li key={row.id} className={styles.card}>
            <div className={styles.cardHead}>
              <p className={styles.name}>{row.submitterName}</p>
              <p className={styles.meta}>
                {formatWhen(row.createdAt)} · {row.source === "whatsapp" ? "WhatsApp link" : row.source === "token" ? "Personal link" : "Open form"}
              </p>
            </div>
            <div className={styles.facts}>
              <div className={styles.fact}>
                <span className={styles.k} id={`${row.id}-status-label`}>
                  Status
                </span>
                <select
                  className={styles.status}
                  aria-labelledby={`${row.id}-status-label`}
                  value={row.status}
                  onChange={(event) => void setStatus(row.id, event.target.value as SignupStatus)}
                >
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {STATUS_LABEL[status]}
                    </option>
                  ))}
                </select>
              </div>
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
