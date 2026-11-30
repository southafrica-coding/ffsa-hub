"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import {
  PublicFormInputStyles,
  PublicFormNotice,
  PublicFormShell,
  PUBLIC_SHELL_TOKENS,
} from "@/components/public-form-shell";
import { FFSA_TINTS } from "@/lib/brand/ffsa";
import { FormField } from "@/components/form/form-field";
import { mapDbQuestion, type FileValue, type FormQuestion } from "@/lib/form-types";
import { isLockedAnswerQuestion, type ApplicationAnswer } from "@/lib/schools/change-requests-client";

const T = PUBLIC_SHELL_TOKENS;

type LoadedQuestion = {
  id: string;
  label: string;
  type: string;
  sort_order: number;
  description: string | null;
  is_required: boolean;
  options: string[] | null;
  system_key: string | null;
  flagged: boolean;
  locked: boolean;
};

type Payload = {
  application_id: string;
  program_name: string;
  first_name: string;
  requester_name: string;
  note: string;
  expires_at: string;
  expires_label: string;
  section_ids: string[];
  section_labels: string[];
  questions: LoadedQuestion[];
  answers: ApplicationAnswer[];
};

type FormValues = Record<string, unknown>;

function isStoragePath(value: string): boolean {
  return value.startsWith("applications/") && value.length > 20;
}

function defaultValueFor(question: FormQuestion, raw: string | undefined): unknown {
  if (raw == null) return question.type === "checkbox_group" ? [] : question.type === "consent" ? false : "";
  if (question.type === "file") {
    if (isStoragePath(raw)) {
      return {
        storagePath: raw,
        mimeType: "image/jpeg",
        size: 0,
        originalName: "Current photo",
      } satisfies FileValue;
    }
    return null;
  }
  if (question.type === "checkbox_group") {
    return raw ? raw.split(", ").filter(Boolean) : [];
  }
  if (question.type === "consent") {
    return raw.trim().toLowerCase() === "yes";
  }
  return raw;
}

function serializeAnswers(
  questions: FormQuestion[],
  labels: Map<string, string>,
  values: FormValues
): ApplicationAnswer[] {
  const answers: ApplicationAnswer[] = [];
  for (const question of questions) {
    if (question.type === "section_header") continue;
    if (isLockedAnswerQuestion(question.id, question.label)) {
      continue;
    }
    const value = values[question.id];
    let answer = "";
    if (question.type === "file" && value && typeof value === "object") {
      answer = (value as FileValue).storagePath ?? "";
    } else if (question.type === "checkbox_group" && Array.isArray(value)) {
      answer = (value as string[]).join(", ");
    } else if (question.type === "consent") {
      answer = value ? "Yes" : "No";
    } else {
      answer = String(value ?? "");
    }
    answers.push({
      question_id: question.id,
      question_label: labels.get(question.id) ?? question.label,
      answer,
    });
  }
  return answers;
}

export function UpdateApplicationClient({ token }: { token: string }) {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error"; heading: string; body: string }
    | { kind: "ready"; data: Payload }
    | { kind: "done"; programName: string; requesterName: string }
  >({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/public/applications/update/${encodeURIComponent(token)}`);
        const data = (await res.json().catch(() => ({}))) as Payload & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setState({
            kind: "error",
            heading: res.status === 404 ? "This link is not valid" : "This link is no longer open",
            body:
              data.error ??
              "Reply to the email you were sent and we'll send you a new link.",
          });
          return;
        }
        setState({ kind: "ready", data });
      } catch {
        if (!cancelled) {
          setState({
            kind: "error",
            heading: "Something went wrong",
            body: "Please refresh the page, or reply to the email if this keeps happening.",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (state.kind === "loading") {
    return (
      <div className="ffsa-public">
        <PublicFormInputStyles />
        <PublicFormShell eyebrow="Your application" heading="Update your application" maxWidth={680}>
          <p className="text-sm text-muted-foreground">Loading your answers…</p>
        </PublicFormShell>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className="ffsa-public">
        <PublicFormInputStyles />
        <PublicFormNotice eyebrow="Your application" heading={state.heading} body={state.body} />
      </div>
    );
  }

  if (state.kind === "done") {
    return (
      <div className="ffsa-public">
        <PublicFormInputStyles />
        <PublicFormShell eyebrow={state.programName} heading="We've got your updates" maxWidth={680}>
          <p className="text-[15px] leading-relaxed" style={{ color: T.textDim }}>
            Thanks — we emailed {state.requesterName} to let them know this is back in. You don&apos;t need
            to do anything else unless the school writes again.
          </p>
        </PublicFormShell>
      </div>
    );
  }

  return (
    <ReadyForm
      token={token}
      data={state.data}
      onDone={() =>
        setState({
          kind: "done",
          programName: state.data.program_name,
          requesterName: state.data.requester_name,
        })
      }
    />
  );
}

function ReadyForm({
  token,
  data,
  onDone,
}: {
  token: string;
  data: Payload;
  onDone: () => void;
}) {
  const mapped = useMemo(
    () =>
      data.questions.map((question) => ({
        raw: question,
        form: mapDbQuestion({
          id: question.id,
          label: question.label,
          description: question.description,
          type: question.type,
          is_required: question.is_required,
          options: question.options,
          system_key: question.system_key ?? undefined,
        }),
      })),
    [data.questions]
  );

  const answersById = useMemo(() => {
    const map = new Map<string, ApplicationAnswer>();
    for (const answer of data.answers) map.set(answer.question_id, answer);
    return map;
  }, [data.answers]);

  const defaultValues = useMemo(() => {
    const values: FormValues = {};
    for (const item of mapped) {
      if (item.form.type === "section_header") continue;
      values[item.form.id] = defaultValueFor(item.form, answersById.get(item.form.id)?.answer);
    }
    for (const answer of data.answers) {
      if (values[answer.question_id] !== undefined) continue;
      if (isLockedAnswerQuestion(answer.question_id, answer.question_label)) {
        values[answer.question_id] = answer.answer;
      }
    }
    return values;
  }, [mapped, answersById, data.answers]);

  const form = useForm<FormValues>({ defaultValues });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const saveTimer = useRef<number | null>(null);

  const labelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const answer of data.answers) map.set(answer.question_id, answer.question_label);
    for (const question of data.questions) map.set(question.id, question.label);
    return map;
  }, [data.answers, data.questions]);

  const collect = useCallback(() => {
    const fromQuestions = serializeAnswers(
      mapped.map((item) => item.form),
      labelMap,
      form.getValues()
    );
    const seen = new Set(fromQuestions.map((row) => row.question_id));
    const extras = data.answers.filter(
      (row) => !seen.has(row.question_id) && !isLockedAnswerQuestion(row.question_id, row.question_label)
    );
    // Keep extra answers the form doesn't know about (e.g. identity fields shown as read-only).
    return [
      ...fromQuestions,
      ...extras.map((row) => {
        const value = form.getValues(row.question_id);
        return {
          ...row,
          answer: value == null || value === "" ? row.answer : String(value),
        };
      }),
    ];
  }, [mapped, labelMap, form, data.answers]);

  const saveDraft = useCallback(async () => {
    const res = await fetch(`/api/public/applications/update/${encodeURIComponent(token)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers: collect() }),
    });
    if (!res.ok) return false;
    setSavedAt(new Date().toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" }));
    return true;
  }, [collect, token]);

  useEffect(() => {
    const sub = form.watch(() => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        void saveDraft();
      }, 2000);
    });
    return () => {
      sub.unsubscribe();
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [form, saveDraft]);

  async function resubmit() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/applications/update/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: collect() }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "Could not send your updates. Please try again.");
        return;
      }
      onDone();
    } catch {
      setError("Could not send your updates. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const firstName = data.first_name || "there";
  const sections: Array<{ header: LoadedQuestion | null; items: typeof mapped }> = [];
  let current: { header: LoadedQuestion | null; items: typeof mapped } = { header: null, items: [] };
  for (const item of mapped) {
    if (item.raw.type === "section_header") {
      if (current.header || current.items.length) sections.push(current);
      current = { header: item.raw, items: [item] };
    } else {
      current.items.push(item);
    }
  }
  if (current.header || current.items.length) sections.push(current);

  const strayAnswers = data.answers.filter(
    (answer) =>
      !data.questions.some((question) => question.id === answer.question_id) &&
      !isLockedAnswerQuestion(answer.question_id, answer.question_label)
  );

  return (
    <div className="ffsa-public">
      <PublicFormInputStyles />
      <PublicFormShell
        eyebrow={data.program_name}
        heading="Update your application"
        subheading={`${data.requester_name} has asked you to change a couple of answers. The sections that need a look are highlighted. Everything else is already filled in — you can still edit it if you need to.`}
        maxWidth={680}
        footerNote={`We'll email ${data.requester_name} when this comes back in. You can return to this link until ${data.expires_label}.`}
      >
        <div
          className="mb-6 px-4 py-4"
          style={{
            border: `1px solid ${T.border}`,
            borderLeftWidth: 3,
            borderLeftColor: T.yellow,
            background: FFSA_TINTS.YELLOW_WASH,
          }}
        >
          <p
            className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em]"
            style={{ color: T.textDim }}
          >
            A note from {data.requester_name}
          </p>
          <p className="whitespace-pre-wrap text-[15px] leading-relaxed" style={{ color: T.text }}>
            {data.note}
          </p>
          <p className="mt-3 text-[12.5px]" style={{ color: T.textDim }}>
            This link is just for your application. It expires on {data.expires_label}. You don&apos;t
            need a Hub account.
          </p>
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void resubmit();
          }}
          className="space-y-5"
        >
          {sections.map((section, index) => {
            const flagged = section.header?.flagged || section.items.some((item) => item.raw.flagged);
            return (
              <section
                key={section.header?.id ?? `block-${index}`}
                className={flagged ? "px-3 py-4 md:px-4" : "space-y-3"}
                style={
                  flagged
                    ? {
                        border: `1px solid ${T.border}`,
                        borderLeftWidth: 3,
                        borderLeftColor: T.yellow,
                        background: FFSA_TINTS.YELLOW_WASH,
                      }
                    : undefined
                }
              >
                {flagged && (
                  <span
                    className="mb-2 inline-block px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em]"
                    style={{ background: T.yellow, color: "#000" }}
                  >
                    Needs an update
                  </span>
                )}
                {section.items.map((item) => {
                  if (item.form.type === "section_header") {
                    return (
                      <h2
                        key={item.form.id}
                        className="font-display text-[22px] font-black uppercase tracking-[-0.02em]"
                        style={{ color: T.text }}
                      >
                        {item.form.label}
                      </h2>
                    );
                  }
                  if (item.raw.locked || isLockedAnswerQuestion(item.form.id, item.form.label, item.raw.system_key)) {
                    const value = String(form.getValues(item.form.id) ?? answersById.get(item.form.id)?.answer ?? "");
                    return (
                      <label key={item.form.id} className="block">
                        <span className="mb-1 block text-[12px] font-medium" style={{ color: T.textDim }}>
                          {item.form.label}
                        </span>
                        <input
                          value={value}
                          readOnly
                          className="w-full px-3 py-2.5 text-[15px]"
                          style={{ border: `1px solid ${T.border}`, background: T.cardElev, color: T.text }}
                        />
                      </label>
                    );
                  }
                  return (
                    <div key={item.form.id}>
                      {item.form.type === "file" && isStoragePath(String(answersById.get(item.form.id)?.answer ?? "")) && (
                        <p className="mb-1 text-[12.5px]" style={{ color: T.textDim }}>
                          A photo is already on file. Choose a clearer one to replace it.
                        </p>
                      )}
                      <FormField
                        question={item.form}
                        control={form.control}
                        applicationId={data.application_id}
                      />
                    </div>
                  );
                })}
              </section>
            );
          })}

          {strayAnswers.length > 0 && (
            <section className="space-y-3">
              {strayAnswers.map((answer) => {
                return (
                  <label key={answer.question_id} className="block">
                    <span className="mb-1 block text-[12px] font-medium" style={{ color: T.textDim }}>
                      {answer.question_label}
                    </span>
                    <input
                      defaultValue={answer.answer}
                      onChange={(event) => form.setValue(answer.question_id, event.target.value, { shouldDirty: true })}
                      className="w-full px-3 py-2.5 text-[15px]"
                      style={{ border: `1px solid ${T.border}`, background: T.cardElev, color: T.text }}
                    />
                  </label>
                );
              })}
            </section>
          )}

          {error && <p className="text-[14px]" style={{ color: T.red }}>{error}</p>}

          <div
            className="sticky bottom-0 -mx-1 px-1 py-3"
            style={{ borderTop: `1px solid ${T.border}`, background: T.card }}
          >
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-12 w-full items-center justify-center px-4 font-mono text-[12px] font-bold uppercase tracking-[0.14em] disabled:opacity-50"
              style={{ background: T.yellow, color: "#000" }}
            >
              {busy ? "Sending…" : "Resubmit application  →"}
            </button>
            <p className="mt-2 text-center text-[12px]" style={{ color: T.textDim }}>
              {savedAt ? `Draft saved at ${savedAt}. ` : ""}
              Hi {firstName} — you can return until {data.expires_label}.
            </p>
          </div>
        </form>
      </PublicFormShell>
    </div>
  );
}
