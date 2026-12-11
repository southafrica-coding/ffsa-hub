"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import type { InterestClient } from "@/lib/interest/client";
import { interestErrorCopy } from "@/lib/interest/errors";
import { ActionButton, FieldError, FieldHint, FieldLabel, LabelTag } from "./ui";

export type IdentityOption = { id: string; display_name: string; from_email: string };

/**
 * "Message these people": makes a draft email whose audience is this page's
 * label (the existing POST /api/campaigns), then opens it in the composer.
 * Nothing is sent from here; the normal checks and approval still apply.
 */
export function MessagePeople({
  client,
  label,
  pageTitle,
  identities,
  notTicked,
  onCancel,
}: {
  client: InterestClient;
  label: { id: string; name: string; color: string | null };
  pageTitle: string;
  identities: IdentityOption[];
  /** Sign-ups who didn't tick "Keep me updated" (null when unknown). */
  notTicked: number | null;
  onCancel: () => void;
}) {
  const uid = useId();
  const router = useRouter();
  const [name, setName] = useState(`${pageTitle}: follow-up`.slice(0, 120));
  const [identityId, setIdentityId] = useState(identities[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function create() {
    if (!name.trim()) return setErr("Give the email a name. Only staff see it.");
    if (!identityId) return setErr("Pick who the email is from.");
    setBusy(true);
    setErr(null);
    const res = await client.createCampaign({ name: name.trim(), labelIds: [label.id], sendingIdentityId: identityId });
    if (res.ok) {
      router.push(`/communications/campaigns/${res.data.id}`);
      return;
    }
    setBusy(false);
    setErr(interestErrorCopy(res.error, "message_people"));
  }

  return (
    <div data-message-people="" className="space-y-3 border border-ink bg-bone p-4">
      <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
        <span className="mono-label !text-ink">Audience</span> <LabelTag name={label.name} color={label.color} />
      </p>
      {/* Contract §10: a campaign to this label can reach sign-ups who didn't tick (no consent). */}
      <p data-consent-caution="" className="border-l-[3px] border-yellow bg-white px-3 py-2 text-[12.5px] leading-snug text-ink">
        {notTicked === null
          ? "Some people on this label may not have ticked “Keep me updated”."
          : notTicked === 0
            ? "Everyone who signed up ticked “Keep me updated”."
            : `${notTicked} ${notTicked === 1 ? "person" : "people"} on this label didn't tick “Keep me updated”.`}{" "}
        {notTicked !== 0 && "Only send them a direct follow-up about this sign-up, not general news."}
      </p>
      <div>
        <FieldLabel htmlFor={`${uid}-n`}>Email name (internal)</FieldLabel>
        <input id={`${uid}-n`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} disabled={busy} className="min-h-11 w-full" />
      </div>
      <div>
        <FieldLabel htmlFor={`${uid}-i`}>Send from</FieldLabel>
        {identities.length ? (
          <select id={`${uid}-i`} value={identityId} onChange={(e) => setIdentityId(e.target.value)} disabled={busy} className="min-h-11 w-full">
            {identities.map((i) => (
              <option key={i.id} value={i.id}>{i.display_name} ({i.from_email})</option>
            ))}
          </select>
        ) : (
          <FieldHint>No sending identities yet. Add one under Communications → Identities first.</FieldHint>
        )}
      </div>
      <FieldError>{err}</FieldError>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
        <ActionButton tone="outline" onClick={onCancel} disabled={busy}>Cancel</ActionButton>
        <ActionButton onClick={create} disabled={busy || !identities.length}>{busy ? "Creating…" : "Create draft & open composer"}</ActionButton>
      </div>
      <FieldHint>Nothing is sent yet. You write the email next, then it goes through the usual checks.</FieldHint>
    </div>
  );
}
