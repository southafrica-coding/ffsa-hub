"use client";

import { useId, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import type { InterestClient } from "@/lib/interest/client";
import { interestErrorCopy } from "@/lib/interest/errors";
import { INTEREST_LIMITS, type InterestPageInput } from "@/lib/interest/types";
import { isoToSastLocal, sastLocalToIso, slugify, type PageDraftErrors } from "@/lib/interest/validation";
import { StandardFieldsEditor, WordingEditor } from "./form-fields-editor";
import { QuestionsEditor } from "./questions-editor";
import { ActionButton, FieldError, FieldHint, FieldLabel, Panel } from "./ui";

/**
 * Everything on a page staff can change: details, cover, form fields, extra
 * questions, wording and close date. Shared by step 2 of the new-page flow
 * and the edit screen, so both always offer the same options.
 */
export function PageDetailsForm({
  draft,
  onChange,
  errors,
  client,
  isNew,
  disabled,
  savedQuestionIds,
}: {
  draft: InterestPageInput;
  onChange: (next: InterestPageInput) => void;
  errors: PageDraftErrors;
  client: InterestClient;
  isNew: boolean;
  disabled?: boolean;
  savedQuestionIds?: Set<string>;
}) {
  const uid = useId();
  const [slugTouched, setSlugTouched] = useState(!isNew);
  const def = draft.form_definition;
  const set = (p: Partial<InterestPageInput>) => onChange({ ...draft, ...p });
  const setDef = (p: Partial<InterestPageInput["form_definition"]>) => set({ form_definition: { ...def, ...p } });
  const de = errors.definition;

  return (
    <div className="space-y-5">
      <Panel title="Page details">
        <div className="space-y-4 p-4">
          <div>
            <FieldLabel htmlFor={`${uid}-title`}>Title</FieldLabel>
            <input id={`${uid}-title`} value={draft.title} maxLength={INTEREST_LIMITS.titleMax} disabled={disabled} className="min-h-11 w-full"
              aria-invalid={errors.title ? true : undefined}
              onChange={(e) => set({ title: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value) }) })} placeholder="e.g. Send Night Durban 2026: Interest" />
            <FieldError>{errors.title}</FieldError>
            <FieldHint>Shown at the top of the public page and in link previews.</FieldHint>
          </div>
          <div>
            <FieldLabel htmlFor={`${uid}-slug`}>Link</FieldLabel>
            <div className="flex min-w-0 items-stretch">
              <span className="inline-flex shrink-0 items-center border border-r-0 border-rule-strong bg-bone px-2.5 font-mono text-[11.5px] text-[color:var(--text-tertiary)]">/interest/</span>
              <input id={`${uid}-slug`} value={draft.slug} maxLength={INTEREST_LIMITS.slugMax} disabled={disabled} className="min-h-11 min-w-0 flex-1 font-mono"
                aria-invalid={errors.slug ? true : undefined}
                onChange={(e) => { setSlugTouched(true); set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") }); }} />
            </div>
            <FieldError>{errors.slug}</FieldError>
            <FieldHint>{isNew ? "Made from the title. Lowercase letters, numbers and dashes." : "Changing the link breaks QR codes and links you've already shared."}</FieldHint>
          </div>
          <div>
            <FieldLabel htmlFor={`${uid}-blurb`} optional>Short blurb</FieldLabel>
            <textarea id={`${uid}-blurb`} rows={4} value={draft.blurb ?? ""} maxLength={INTEREST_LIMITS.blurbMax} disabled={disabled} className="w-full"
              onChange={(e) => set({ blurb: e.target.value })} placeholder="What is this, and what will you send people who sign up?" />
            <FieldError>{errors.blurb}</FieldError>
          </div>
          <CoverField url={draft.cover_image_url} onChange={(url) => set({ cover_image_url: url })} client={client} disabled={disabled} error={errors.cover_image_url} />
        </div>
      </Panel>

      <Panel title="Form fields" meta="Name, email, phone">
        <div className="p-4">
          <StandardFieldsEditor fields={def.fields} onChange={(fields) => setDef({ fields })} errors={de} disabled={disabled} />
        </div>
      </Panel>

      <Panel title="Extra questions" meta={`${def.questions.length} of ${INTEREST_LIMITS.questionsMax} · optional`}>
        <div className="p-4">
          <QuestionsEditor questions={def.questions} onChange={(questions) => setDef({ questions })} errors={de?.questions} allError={de?.questionsAll} disabled={disabled} answeredIds={savedQuestionIds} />
        </div>
      </Panel>

      <Panel title="Wording">
        <div className="p-4">
          <WordingEditor wording={def.wording} onChange={(wording) => setDef({ wording })} errors={de?.wording} disabled={disabled} />
        </div>
      </Panel>

      <Panel title="Close date" meta="Optional">
        <div className="p-4">
          <FieldLabel htmlFor={`${uid}-close`} optional>Close sign-ups on (SAST)</FieldLabel>
          <div className="flex gap-2">
            <input id={`${uid}-close`} type="datetime-local" value={isoToSastLocal(draft.closes_at)} disabled={disabled} className="min-h-11 min-w-0 flex-1"
              aria-invalid={errors.closes_at ? true : undefined}
              onChange={(e) => set({ closes_at: e.target.value ? sastLocalToIso(e.target.value) : null })} />
            {draft.closes_at && (
              <ActionButton tone="quiet" onClick={() => set({ closes_at: null })} disabled={disabled}>Clear</ActionButton>
            )}
          </div>
          <FieldError>{errors.closes_at}</FieldError>
          <FieldHint>After this, the page says sign-ups are closed and offers FFSA News instead. Leave it empty to keep the page open.</FieldHint>
        </div>
      </Panel>
    </div>
  );
}

function CoverField({ url, onChange, client, disabled, error }: { url: string | null; onChange: (url: string | null) => void; client: InterestClient; disabled?: boolean; error?: string }) {
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function upload(file: File) {
    setNote(null);
    if (!file.type.startsWith("image/")) return setNote("That file isn't an image. Try a JPG or PNG.");
    if (file.size > 5 * 1024 * 1024) return setNote("That image is too big. Try one under 5 MB.");
    setBusy(true);
    const res = await client.uploadCover(file);
    setBusy(false);
    if (res.ok) onChange(res.data);
    else setNote(interestErrorCopy(res.error, "cover_upload"));
  }

  return (
    <div>
      <span className="mono-label mb-1.5 block">Cover image <span className="text-[color:var(--text-quiet)]">· optional</span></span>
      {url ? (
        <div className="border border-rule-strong bg-ink">
          {/* eslint-disable-next-line @next/next/no-img-element -- staff-uploaded cover preview */}
          <img src={url} alt="Cover preview" className="block w-full object-cover" style={{ aspectRatio: "20 / 9" }} />
        </div>
      ) : (
        <div className="flex items-center justify-center border border-dashed border-rule-strong bg-bone px-4 text-center text-[12.5px] text-[color:var(--text-tertiary)]" style={{ aspectRatio: "20 / 9" }}>
          No cover yet. The page looks fine without one.
        </div>
      )}
      <input ref={fileRef} id={`${uid}-file`} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <ActionButton tone="outline" onClick={() => fileRef.current?.click()} disabled={disabled || busy}>
          <ImagePlus className="h-3.5 w-3.5" aria-hidden /> {busy ? "Uploading…" : url ? "Change" : "Upload"}
        </ActionButton>
        <ActionButton tone="quiet" onClick={() => { setNote(null); onChange(null); }} disabled={disabled || busy || !url}>Remove</ActionButton>
      </div>
      <FieldError>{note ?? error}</FieldError>
      <FieldHint>Wide images work best, at least 1200 × 540 px. Also used in WhatsApp and social link previews.</FieldHint>
    </div>
  );
}
