"use client";

import { useState } from "react";
import { interestClient, type InterestClient } from "@/lib/interest/client";
import { interestErrorCopy } from "@/lib/interest/errors";
import { defaultFormDefinition, type InterestPage, type InterestPageInput } from "@/lib/interest/types";
import { cleanDefinition, hasDraftErrors, validatePageDraft, type PageDraftErrors } from "@/lib/interest/validation";
import { LabelStep, type LabelOption } from "./label-step";
import { PageDetailsForm } from "./page-details-form";
import { SharePanel } from "./share-panel";
import { ActionButton, ActionLink, LabelTag, Panel, Stepper } from "./ui";

const STEPS = ["Label", "Page", "Share"];

export function emptyDraft(): InterestPageInput {
  return { slug: "", label_id: "", title: "", blurb: "", cover_image_url: null, form_definition: defaultFormDefinition(), opens_at: null, closes_at: null };
}

/** The 3-step "New sign-up page" flow: label → page details → share. */
export function InterestPageWizard({
  labels: initialLabels,
  canCreateLabel,
  client = interestClient,
  initialStep = 1,
  initialDraft,
  initialCreated,
  origin,
}: {
  labels: LabelOption[];
  canCreateLabel: boolean;
  client?: InterestClient;
  initialStep?: 1 | 2 | 3;
  initialDraft?: InterestPageInput;
  initialCreated?: InterestPage;
  origin?: string;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(initialStep);
  const [labels, setLabels] = useState(initialLabels);
  const [draft, setDraft] = useState<InterestPageInput>(initialDraft ?? emptyDraft());
  const [errors, setErrors] = useState<PageDraftErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<InterestPage | null>(initialCreated ?? null);
  const label = labels.find((l) => l.id === draft.label_id) ?? null;

  function go(n: 1 | 2 | 3) {
    setStep(n);
    setBanner(null);
    window.scrollTo?.({ top: 0 });
  }

  async function createPage() {
    const input: InterestPageInput = { ...draft, title: draft.title.trim(), blurb: draft.blurb?.trim() || null, form_definition: cleanDefinition(draft.form_definition) };
    const errs = validatePageDraft(input, new Date(), { isNew: true });
    setErrors(errs);
    if (hasDraftErrors(errs)) {
      setBanner("Some details need fixing. Check the fields marked in red.");
      return;
    }
    setBusy(true);
    setBanner(null);
    const res = await client.createPage(input);
    setBusy(false);
    if (res.ok) {
      setCreated(res.data);
      go(3);
      return;
    }
    if (res.error.kind === "conflict") setErrors({ slug: "That link is already used by another page. Try a different one." });
    setBanner(interestErrorCopy(res.error, "staff_save"));
  }

  return (
    <div className="space-y-5" data-interest-wizard="" data-step={step}>
      <Stepper step={step} labels={STEPS} />

      {step > 1 && label && (
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-[color:var(--text-tertiary)]">
          <span className="mono-label">Label</span> <LabelTag name={label.name} color={label.color} />
        </p>
      )}

      {banner && (
        <p role="alert" className="border border-destructive bg-white px-4 py-3 text-[13px] leading-snug text-destructive">{banner}</p>
      )}

      {step === 1 && (
        <>
          <LabelStep labels={labels} selectedId={draft.label_id} onSelect={(id) => setDraft((d) => ({ ...d, label_id: id }))} canCreate={canCreateLabel} client={client}
            onCreated={(l) => setLabels((ls) => [l, ...ls.filter((x) => x.id !== l.id)])} />
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
            <ActionLink tone="outline" href="/communications/interest">Cancel</ActionLink>
            <ActionButton onClick={() => go(2)} disabled={!draft.label_id}>Next: page details</ActionButton>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <PageDetailsForm draft={draft} onChange={setDraft} errors={errors} client={client} isNew disabled={busy} />
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
            <ActionButton tone="outline" onClick={() => go(1)} disabled={busy}>Back</ActionButton>
            <ActionButton onClick={createPage} disabled={busy}>{busy ? "Creating…" : "Create page and share"}</ActionButton>
          </div>
        </>
      )}

      {step === 3 && created && (
        <>
          <Panel title="Step 3 · Share" meta="Page is live">
            <div className="border-b border-rule bg-bone px-4 py-3">
              <p className="text-[13px] leading-snug text-ink">
                <strong>{created.title}</strong> is open for sign-ups. Download the QR code for slides and posters, or copy the link for WhatsApp and socials.
              </p>
            </div>
            <SharePanel slug={created.slug} title={created.title} origin={origin} />
          </Panel>
          <div className="grid grid-cols-2 gap-2">
            <ActionLink tone="outline" href="/communications/interest">All pages</ActionLink>
            <ActionLink href={`/communications/interest/${created.id}`}>View sign-ups</ActionLink>
          </div>
        </>
      )}
    </div>
  );
}
