import { renderEmailShell, escapeHtml, bodyParagraph, emphasis } from "../shell";

export function applicationResubmittedEmailHtml(input: {
  staffFirstName: string;
  applicantName: string;
  programName: string;
  reviewUrl: string;
  siteUrl?: string | null;
}): string {
  return renderEmailShell({
    title: "Application resubmitted",
    preheader: `${input.applicantName} has sent their ${input.programName} application back in.`,
    eyebrow: "Application update",
    heading: "An application<br/>was resubmitted",
    bodyHtml: `
      ${bodyParagraph(`Hi ${escapeHtml(input.staffFirstName)},`)}
      ${bodyParagraph(
        `${emphasis(escapeHtml(input.applicantName))} has updated their application to ${emphasis(escapeHtml(input.programName))} and sent it back in. The flagged sections are ready for another look.`
      )}
    `,
    cta: { label: "Open the application", url: input.reviewUrl },
    siteUrl: input.siteUrl,
  });
}
