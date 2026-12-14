"use client";

// Confirm received / Revoke for one EFT order paid on proof. Both ask first,
// inline (no window.confirm), so a stray tap on a phone does nothing.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

type Step = "idle" | "confirm" | "revoke";

const LINK =
  "inline-flex min-h-11 items-center justify-center border border-ink px-3 font-mono text-[10px] font-bold uppercase tracking-[0.14em] hover:bg-bone";

export function EftVerifyActions({
  orderId,
  reference,
  amount,
  buyerName,
  hasProof,
  canConfirm = true,
  initialStep = "idle",
}: {
  orderId: string;
  reference: string;
  /** Formatted, e.g. "R150.00". */
  amount: string;
  buyerName: string;
  hasProof: boolean;
  /** False once a Revoke has been claimed but not finished: Confirm must not race it. */
  canConfirm?: boolean;
  /** Screenshots and tests only. */
  initialStep?: Step;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(initialStep);
  const [busy, setBusy] = useState(false);

  async function act(kind: "confirm" | "revoke") {
    setBusy(true);
    const res = await fetch(`/api/store/admin/orders/${orderId}/eft-verify/${kind}`, { method: "POST" }).catch(() => null);
    const out = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) return toast.error(out?.error ?? "That didn't work");
    toast.success(kind === "confirm" ? `${reference} confirmed as received` : `${reference} revoked. The order is unpaid again.`);
    setStep("idle");
    router.refresh();
  }

  if (step === "confirm" && canConfirm) {
    return (
      <div role="group" aria-label={`Confirm ${reference} received`} className="min-w-0 border border-ink bg-bone px-4 py-3">
        <p className="text-[14px] leading-snug">
          Seen <strong className="tabular-nums">{amount}</strong> with reference <strong className="font-mono">{reference}</strong> in the bank?
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => act("confirm")}>
            {busy ? "Confirming…" : "Yes, it's in"}
          </Button>
          <Button variant="ghost" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => setStep("idle")}>
            Back
          </Button>
        </div>
      </div>
    );
  }

  if (step === "revoke") {
    return (
      <div role="alertdialog" aria-label={`Revoke ${reference}`} className="min-w-0 border border-destructive bg-bone px-4 py-3">
        <p className="font-semibold leading-snug">Revoke {reference}?</p>
        <p className="mt-1 text-[13px] leading-snug text-[color:var(--text-secondary)]">
          {buyerName || "The buyer"} loses access to what they bought. A gift or pack code nobody has used yet stops working; someone who already redeemed one keeps that access. The order goes back to unpaid. Merch stock is not put back: put it back yourself, and do that before anyone marks this order paid again. Only do this if the money never arrived.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button variant="destructive" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => act("revoke")}>
            {busy ? "Revoking…" : "Yes, revoke"}
          </Button>
          <Button variant="ghost" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => setStep("idle")}>
            Keep it
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap md:justify-end">
      {hasProof && (
        <a href={`/api/store/admin/orders/${orderId}/eft-proof`} target="_blank" rel="noreferrer" className={LINK}>
          Open proof
        </a>
      )}
      {canConfirm && (
        <Button className="min-h-11 w-full sm:w-auto" onClick={() => setStep("confirm")}>
          Confirm received
        </Button>
      )}
      <Button variant="outline" className="min-h-11 w-full sm:w-auto" onClick={() => setStep("revoke")}>
        Revoke
      </Button>
    </div>
  );
}
