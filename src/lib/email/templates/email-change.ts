import { renderEmailShell, escapeHtml, bodyParagraph, emphasis } from "../shell";

export function emailChangeConfirmHtml({
  firstName,
  confirmUrl,
  newEmail,
  siteUrl,
}: {
  firstName?: string;
  confirmUrl: string;
  newEmail: string;
  siteUrl?: string | null;
}): string {
  const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : "Hi,";

  return renderEmailShell({
    title: "Confirm your new FFSA Hub email",
    preheader: "Confirm the new email address for your FFSA Hub account.",
    eyebrow: "Email Change",
    heading: "Confirm your<br/>new email",
    bodyHtml: `
      ${bodyParagraph(greeting)}
      ${bodyParagraph(`We received a request to change the sign-in email on your ${emphasis("FFSA Hub")} account to ${emphasis(escapeHtml(newEmail))}. Click the button below to confirm it's really you.`)}
      ${bodyParagraph("Your sign-in email won't change until you confirm. This link expires in 1 hour.")}
      <p style="margin:24px 0 4px;font-size:12px;color:#5a4e44;line-height:1.6;">If the button doesn't work, copy and paste this link into your browser:</p>
      <p style="margin:0;font-size:11px;color:#7a6e64;word-break:break-all;line-height:1.6;">
        <a href="${escapeHtml(confirmUrl)}" style="color:#F5C518;text-decoration:none;">${escapeHtml(confirmUrl)}</a>
      </p>
      <p style="margin:20px 0 0;font-size:12px;color:#5a4e44;line-height:1.6;">If you didn't request this, you can safely ignore this email — nothing will change.</p>
    `,
    cta: { label: "Confirm New Email", url: confirmUrl },
    siteUrl,
  });
}


export const EMAIL_CHANGE_OFFICE = "info@fireandfragrance.com";

export function emailChangeRequestedNoticeHtml({
  firstName,
  oldEmail,
  newEmail,
  officeEmail = EMAIL_CHANGE_OFFICE,
  siteUrl,
}: {
  firstName?: string;
  oldEmail: string;
  newEmail: string;
  officeEmail?: string;
  siteUrl?: string | null;
}): string {
  const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : "Hi,";
  return renderEmailShell({
    title: "Your FFSA Hub email change was requested",
    preheader: "A request was made to change the sign-in email on your FFSA Hub account.",
    eyebrow: "Email Change",
    heading: "A change was<br/>requested",
    bodyHtml: `
      ${bodyParagraph(greeting)}
      ${bodyParagraph(`Someone asked to change the sign-in email on your ${emphasis("FFSA Hub")} account from ${emphasis(escapeHtml(oldEmail))} to ${emphasis(escapeHtml(newEmail))}. Your current address stays in force until the new one is confirmed.`)}
      ${bodyParagraph(`If this wasn't you, contact the office at <a href="mailto:${escapeHtml(officeEmail)}" style="color:#F5C518;text-decoration:none;">${escapeHtml(officeEmail)}</a> and we'll help lock the account down.`)}
    `,
    siteUrl,
  });
}

export function emailChangeAppliedNoticeHtml({
  firstName,
  oldEmail,
  newEmail,
  officeEmail = EMAIL_CHANGE_OFFICE,
  siteUrl,
}: {
  firstName?: string;
  oldEmail: string;
  newEmail: string;
  officeEmail?: string;
  siteUrl?: string | null;
}): string {
  const greeting = firstName ? `Hi ${escapeHtml(firstName)},` : "Hi,";
  return renderEmailShell({
    title: "Your FFSA Hub sign-in email has changed",
    preheader: "The sign-in email on your FFSA Hub account has been updated.",
    eyebrow: "Email Change",
    heading: "Your sign-in<br/>email changed",
    bodyHtml: `
      ${bodyParagraph(greeting)}
      ${bodyParagraph(`The sign-in email on your ${emphasis("FFSA Hub")} account has been changed from ${emphasis(escapeHtml(oldEmail))} to ${emphasis(escapeHtml(newEmail))}. From now on, sign in with the new address.`)}
      ${bodyParagraph(`If this wasn't you, contact the office at <a href="mailto:${escapeHtml(officeEmail)}" style="color:#F5C518;text-decoration:none;">${escapeHtml(officeEmail)}</a> straight away.`)}
    `,
    siteUrl,
  });
}
