"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { interestClient, type InterestClient } from "@/lib/interest/client";
import { interestErrorCopy } from "@/lib/interest/errors";
import type { InterestPage, InterestPageInput } from "@/lib/interest/types";
import { cleanDefinition, hasDraftErrors, readDefinition, validatePageDraft, type PageDraftErrors } from "@/lib/interest/validation";
import { PageDetailsForm } from "./page-details-form";
import { ActionButton, ActionLink, LabelTag, LoadError, Loading, useInterestLoad } from "./ui";
import { defaultFormDefinition } from "@/lib/interest/types";

function toDraft(p: InterestPage): InterestPageInput {
  return {
    slug: p.slug,
    label_id: p.label_id,
    title: p.title,
    blurb: p.blurb ?? "",
    cover_image_url: p.cover_image_url,
    form_definition: readDefinition(p.form_definition, defaultFormDefinition()),
    opens_at: p.opens_at,
    closes_at: p.closes_at,
  };
}

/** Edit an existing page: every option from step 2, saved in one go. */
export function InterestPageEditor({ pageId, client = interestClient, initialPage }: { pageId: string; client?: InterestClient; initialPage?: InterestPage }) {
  const { state, reload } = useInterestLoad(
    () => (initialPage ? Promise.resolve({ ok: true as const, data: initialPage }) : client.getPage(pageId)),
    [pageId]
  );
  if (state.status === "loading") return <Loading />;
  if (state.status === "error") return <LoadError error={state.error} onRetry={reload} />;
  return <EditorBody page={state.data} client={client} />;
}

function EditorBody({ page, client }: { page: InterestPage; client: InterestClient }) {
  const router = useRouter();
  const [draft, setDraft] = useState<InterestPageInput>(() => toDraft(page));
  const [errors, setErrors] = useState<PageDraftErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedIds] = useState(() => new Set(readDefinition(page.form_definition, defaultFormDefinition()).questions.map((q) => q.id)));

  async function save() {
    const input: InterestPageInput = { ...draft, title: draft.title.trim(), blurb: draft.blurb?.trim() || null, form_definition: cleanDefinition(draft.form_definition) };
    const errs = validatePageDraft(input);
    setErrors(errs);
    if (hasDraftErrors(errs)) {
      setBanner("Some details need fixing. Check the fields marked in red.");
      window.scrollTo?.({ top: 0 });
      return;
    }
    setBusy(true);
    setBanner(null);
    const res = await client.updatePage(page.id, input);
    setBusy(false);
    if (res.ok) {
      router.push(`/communications/interest/${page.id}?saved=1`);
      router.refresh();
      return;
    }
    if (res.error.kind === "conflict") setErrors({ slug: "That link is already used by another page. Try a different one." });
    setBanner(interestErrorCopy(res.error, "staff_save"));
    window.scrollTo?.({ top: 0 });
  }

  return (
    <div className="space-y-5" data-interest-editor="">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[color:var(--text-tertiary)]">
        <span className="mono-label">Label</span>
        <LabelTag name={page.label?.name ?? "Label"} color={page.label?.color} />
        <span>To use a different label, create a new page.</span>
      </div>
      {banner && <p role="alert" className="border border-destructive bg-white px-4 py-3 text-[13px] leading-snug text-destructive">{banner}</p>}
      <PageDetailsForm draft={draft} onChange={setDraft} errors={errors} client={client} isNew={false} disabled={busy} savedQuestionIds={savedIds} />
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
        <ActionLink tone="outline" href={`/communications/interest/${page.id}`}>Cancel</ActionLink>
        <ActionButton onClick={save} disabled={busy}>{busy ? "Saving…" : "Save changes"}</ActionButton>
      </div>
    </div>
  );
}
