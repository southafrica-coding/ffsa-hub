"use client";

/**
 * /prayer-room/scheduling/availability/[rotationId]: the availability form,
 * Jaden's questions in one column. GET / PUT .../availability/me.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Masthead } from "@/components/ffsa";
import { call, errorText, toAvailability, toRotation, type ApiError } from "./api";
import { AnswerFields, answerBody, checkAnswer, draftFrom, type AnswerDraft, type AnswerProblems } from "./answer-fields";
import { ANSWERED_EVENT } from "./events";
import { fmtRange, fmtWhen } from "./format";
import { Btn, Loading, Notice } from "./ui";
import type { Rotation } from "./types";


type Loaded = {
  rotation: Rotation | null;
  name: string | null;
  onList: boolean;
  submittedAt: string | null;
  draft: AnswerDraft;
};

function firstName(n: string | null) {
  return n ? n.split(" ")[0] : null;
}

export function AvailabilityForm({ rotationId }: { rotationId: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [d, setD] = useState<AnswerDraft | null>(null);
  const [editing, setEditing] = useState(false);
  const [problems, setProblems] = useState<AnswerProblems>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [justSent, setJustSent] = useState(false);

  useEffect(() => {
    void (async () => {
      const r = await call<Record<string, unknown>>(`/api/prayer-sets/rotations/${rotationId}/availability/me`);
      if (!r.ok) {
        // 404: not on the list (or no such rotation); 403: on it but not eligible this time.
        if (r.error.status === 404 || r.error.status === 403) {
          setData({ rotation: null, name: null, onList: false, submittedAt: null, draft: draftFrom(null) });
          setD(draftFrom(null));
          return;
        }
        return setLoadError(r.error);
      }
      const body = r.data ?? {};
      const person = (body.person ?? null) as Record<string, unknown> | null;
      const availability = toAvailability(body.availability ?? null);
      const loaded: Loaded = {
        rotation: toRotation(body.rotation),
        name: typeof person?.display_name === "string" ? person.display_name : null,
        onList: body.on_list === false ? false : person !== null || body.on_list === true,
        submittedAt: availability?.submitted_at ?? null,
        draft: draftFrom(availability, typeof person?.current_team === "string" ? person.current_team : null),
      };
      setData(loaded);
      setD(loaded.draft);
      setEditing(!loaded.submittedAt);
    })();
  }, [rotationId]);

  async function submit() {
    if (!d) return;
    const p = checkAnswer(d);
    setProblems(p);
    if (Object.keys(p).length) {
      setError(null);
      return;
    }
    setBusy(true);
    setError(null);
    const r = await call(`/api/prayer-sets/rotations/${rotationId}/availability/me`, { method: "PUT", body: answerBody(d) });
    setBusy(false);
    if (!r.ok) {
      if (r.error.status === 409) setData((x) => (x?.rotation ? { ...x, rotation: { ...x.rotation, status: "building" } } : x));
      return setError(r.error.status === 409 ? { code: "not_open", status: 409 } : r.error);
    }
    const saved = toAvailability((r.data as Record<string, unknown> | null)?.availability ?? null);
    setData((x) => (x ? { ...x, submittedAt: saved?.submitted_at ?? new Date().toISOString() } : x));
    setEditing(false);
    setJustSent(true);
    window.dispatchEvent(new CustomEvent(ANSWERED_EVENT, { detail: { rotationId } }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const rot = data?.rotation ?? null;
  const open = !rot || rot.status === "availability_open";

  return (
    <div className="ffsa-screen min-w-0">
      <Masthead context="Prayer sets · Availability" title={rot?.name ?? "Availability"} />
      <div className="mx-auto w-full max-w-[640px] px-4 py-5 md:px-6 md:py-7">
        {loadError ? (
          <Notice tone="error">{errorText(loadError, "this form")}</Notice>
        ) : !data || !d ? (
          <Loading what="Loading the form" />
        ) : !data.onList ? (
          <Notice tone="info">
            You&rsquo;re not on the prayer set list for this rotation. If you think you should be, message Jaden.
          </Notice>
        ) : !editing ? (
          <div className="space-y-4">
            <div className="border border-grass bg-white px-4 py-5">
              <p className="font-display text-[24px] font-black uppercase leading-tight text-ink">
                {justSent ? "Thanks, your answer is in" : "You've answered"}
              </p>
              <p className="mt-2 text-[14px] leading-[1.55] text-[color:var(--text-secondary)]">
                {data.submittedAt ? `Sent ${fmtWhen(data.submittedAt)}. ` : ""}
                Jaden will build the teams from everyone&rsquo;s answers. The schedule comes from Planning Center once
                it&rsquo;s final.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {open && (
                <Btn tone="outline" onClick={() => setEditing(true)}>
                  Change my answer
                </Btn>
              )}
              <Link
                href="/dashboard"
                className="inline-flex min-h-11 items-center justify-center border border-ink bg-ink px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white hover:text-white"
              >
                Back to the Hub
              </Link>
            </div>
          </div>
        ) : !open ? (
          <Notice tone="info">This form is closed. If something has changed, message Jaden.</Notice>
        ) : (
          <div className="space-y-6">
            <p className="text-[15px] leading-[1.55] text-ink">
              {firstName(data.name) ? `Hi ${firstName(data.name)}. ` : ""}
              Let us know when you can serve on prayer sets
              {rot ? ` from ${fmtRange(rot.start_date, rot.end_date)}` : ""}.
              {rot?.form_closes_at ? ` Please answer by ${fmtWhen(rot.form_closes_at)}.` : ""}
            </p>
            <AnswerFields value={d} onChange={setD} problems={problems} idPrefix="ps-me" />
            {Object.keys(problems).length > 0 && <Notice tone="error">A few answers still need you. They&rsquo;re marked above.</Notice>}
            {error && <Notice tone="error">{errorText(error, "your answer")}</Notice>}
            <Btn block onClick={submit} disabled={busy} className="min-h-12">
              {busy ? "Sending…" : "Send my answer"}
            </Btn>
          </div>
        )}
      </div>
    </div>
  );
}
