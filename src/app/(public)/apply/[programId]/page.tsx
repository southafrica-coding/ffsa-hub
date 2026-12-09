import type { Metadata } from "next";
import { applyShareMetadata } from "@/lib/apply/apply-share";
import { publicApplyListing } from "@/lib/apply/public-visibility";
import { createAdminClient } from "@/lib/supabase/admin";
import { getProgramPublicInfo, getQuestionsByProgram, getReferenceSlotsByProgram } from "@/services/schools";
import { getCountryTiers } from "@/services/school-fees";
import { getTrackSegments } from "@/lib/schools/track-segments";
import { getCurrentConsentAgreement } from "@/services/consent";
import { PublicApplicationForm } from "./public-application-form";
import {
  PublicFormNotice,
  PublicFormShell,
  PublicFormInputStyles,
} from "@/components/public-form-shell";

/** What a messaging app shows when an application link is pasted. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ programId: string }>;
}): Promise<Metadata> {
  const { programId } = await params;
  const supabase = createAdminClient();
  const { data: program } = await getProgramPublicInfo(supabase, programId);
  return applyShareMetadata(program);
}

export default async function PublicApplyPage({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const { programId } = await params;
  const supabase = createAdminClient();

  const { data: fetched } = await getProgramPublicInfo(supabase, programId);

  // Same visibility check as generateMetadata and the OG image.
  const listing = publicApplyListing(fetched);
  if (listing.kind === "hidden") {
    const deadlinePassed = fetched?.application_deadline
      ? new Date(fetched.application_deadline) < new Date()
      : false;
    const body = deadlinePassed
      ? `The application deadline for ${fetched.name} has passed.`
      : fetched
        ? `Applications for ${fetched.name} are currently closed. Please check back later.`
        : "This program was not found or is no longer available.";
    return (
      <PublicFormNotice
        eyebrow="Applications"
        heading="Applications closed"
        body={body}
      />
    );
  }

  const program = listing.program;

  const { data: questions } = await getQuestionsByProgram(supabase, programId);
  const { data: referenceSlots } = await getReferenceSlotsByProgram(supabase, programId);
  const { data: agreement } = await getCurrentConsentAgreement(supabase);
  const { data: countryRows } = await getCountryTiers(supabase);
  const countries = (countryRows ?? []).map(
    (c: { country_name: string }) => c.country_name
  );

  // Track selection (migration 221) — only offered for a school actually
  // split into segments (FFX: FFX/FFBX/FFWV). Everything else keeps the
  // form exactly as it was: no picker renders, no track_choice is sent.
  const segments = (await getTrackSegments(supabase, programId)).map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    sequence: c.sequence,
  }));
  // The whole programme is always on offer alongside the segments — whether
  // finance has priced it yet is a billing question, not an availability one.
  const hasWholeProgramOption = segments.length > 0;

  return (
    <div className="ffsa-public">
      <PublicFormInputStyles />
      <PublicFormShell
        eyebrow="Application"
        heading={`Apply to ${program.name}`}
        subheading={program.description ?? undefined}
        maxWidth={680}
      >
        <PublicApplicationForm
          programId={programId}
          programName={program.name}
          questions={questions ?? []}
          referenceSlots={referenceSlots ?? []}
          countries={countries}
          consentAgreementVersion={agreement?.version ?? null}
          segments={segments}
          hasWholeProgramOption={hasWholeProgramOption}
        />
      </PublicFormShell>
    </div>
  );
}
