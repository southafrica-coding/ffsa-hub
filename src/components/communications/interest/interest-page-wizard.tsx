"use client";

import { useState } from "react";
import { interestClient, type InterestClient } from "@/lib/interest/client";
import { interestErrorCopy } from "@/lib/interest/errors";
import { defaultFormDefinition, type InterestPage } from "@/lib/interest/types";
import { hasDraftErrors, toPageInput, validatePageDraft, type PageDraft, type PageDraftErrors } from "@/lib/interest/validation";
import { LabelStep, type LabelOption } from "./label-step";
import { PageDetailsForm } from "./page-details-form";
import { SharePanel } from "./share-panel";
import { ActionButton, ActionLink, LabelTag, Panel, Stepper } from "./ui";

const STEPS = ["Label", "Page", "Share"];

export function emptyDraft(): PageDraft {
  return { slug: "", labelId: "", labelName: "", title: "", blurb: "", coverImageUrl: null, formDefinition: defaultFormDefinition(), opensAt: null, closesAt: null };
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
  initialDraft?: PageDraft;
  initialCreated?: InterestPage;
  origin?: string;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(initialStep);
  const labels = initialLabels;
  const [draft, setDraft] = useState<PageDraft>(initialDraft ?? emptyDraft());
  const [errors, setErrors] = useState<PageDraftErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<InterestPage | null>(initialCreated ?? null);
  const picked = labels.find((l) => l.id === draft.labelId) ?? null;
  const label = picked ?? (draft.labelName.trim() ? { name: draft.labelName.trim(), color: null } : null);

  function go(n: 1 | 2 | 3) {
    setStep(n);
    setBanner(null);
    window.scrollTo?.({ top: 0 });
  }

  async function createPage() {
    const errs = validatePageDraft(draft, new Date(), { isNew: true });
    setErrors(errs);
    if (hasDraftErrors(errs)) {
      setBanner("Some details need fixing. Check the fields marked in red.");
      return;
    }
    setBusy(true);
    setBanner(null);
    const res = await client.createPage(toPageInput(draft, { includeLabel: true }));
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
          {!picked && <span>(new, created with the page)</span>}
        </p>
      )}

      {banner && (
        <p role="alert" className="border border-destructive bg-white px-4 py-3 text-[13px] leading-snug text-destructive">{banner}</p>
      )}

      {step === 1 && (
        <>
          <LabelStep labels={labels} selectedId={draft.labelId} newName={draft.labelName}
            onSelect={(id) => setDraft((d) => ({ ...d, labelId: id, labelName: "" }))}
            onNewName={(name) => setDraft((d) => ({ ...d, labelId: "", labelName: name }))}
            canCreate={canCreateLabel} />
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
            <ActionLink tone="outline" href="/communications/interest">Cancel</ActionLink>
            <ActionButton onClick={() => go(2)} disabled={!draft.labelId && !draft.labelName.trim()}>Next: page details</ActionButton>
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
          <Panel title="Step 3 · Share" meta={created.isClosed ? "Page is closed" : "Page is live"}>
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
