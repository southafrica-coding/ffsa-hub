// Preview / test / sandbox campaign sends may only go to this address.
// Keeps a preview from emailing an arbitrary recipient.
export const PREVIEW_SEND_ALLOWLIST: readonly string[] = ["jackery.kilman@gmail.com"];

export function isPreviewSendRecipientAllowed(address: string | null | undefined): boolean {
  const a = (address ?? "").trim().toLowerCase();
  return PREVIEW_SEND_ALLOWLIST.includes(a);
}
