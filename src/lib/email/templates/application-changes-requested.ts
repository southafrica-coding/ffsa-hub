import { renderEmailShell, escapeHtml, bodyParagraph, emphasis } from "../shell";
import { feQuote } from "../ffsa-chrome";
import {
  changesRequestedEmailGuarantees,
  formatExpiry,
} from "@/lib/schools/change-requests";

export function applicationChangesRequestedEmailHtml(input: {
  firstName: string;
  programName: string;
  requesterName: string;
  note: string;
  sectionLabels: string[];
  updateUrl: string;
  expiresAt: Date | string;
  siteUrl?: string | null;
}): string {
  const guaranteed = changesRequestedEmailGuarantees({
    updateUrl: input.updateUrl,
    expiresAt: input.expiresAt,
  });
  const requester = escapeHtml(input.requesterName);
  const program = emphasis(escapeHtml(input.programName));
  const sectionList =
    input.sectionLabels.length > 0
      ? `<p style="margin:0 0 15px;font-family:'Roboto','Helvetica Neue',Arial,sans-serif;font-size:15px;line-height:1.72;color:#C5C2AE;">These sections need a look:</p>
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 14px;">
        ${input.sectionLabels
          .map(
            (label) =>
              `<tr><td style="padding:12px 16px;border:1px solid #242424;border-radius:10px;background:#0B0B0B;font-family:'Roboto','Helvetica Neue',Arial,sans-serif;font-size:14px;color:#C5C2AE;">${escapeHtml(label)}</td></tr><tr><td style="height:8px;line-height:8px;font-size:0;">&nbsp;</td></tr>`
          )
          .join("")}
      </table>`
      : "";

  return renderEmailShell({
    title: "Please update your application",
    preheader: `${input.requesterName} has asked you to update your ${input.programName} application.`,
    eyebrow: "Update needed",
    heading: "Please update<br/>your application",
    bodyHtml: `
      ${bodyParagraph(`Hi ${escapeHtml(input.firstName)},`)}
      ${bodyParagraph(
        `${requester} from ${program} has looked at your application and needs a couple of details changed before the team can keep reviewing it.`
      )}
      ${feQuote(input.note)}
      ${sectionList}
    `,
    notice: guaranteed.notice,
    cta: guaranteed.cta,
    siteUrl: input.siteUrl,
  });
}

export { formatExpiry };
