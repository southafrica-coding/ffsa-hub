"use client";

/**
 * "Resend acceptance email" for one accepted applicant: a confirm step, then
 * a success or failure toast mapped from the route's error code. It sends the
 * acceptance email only. It never sends an account setup link, so the confirm
 * says so in plain words.
 */

import { useState } from "react";
import { Loader2, MailCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmAccessDialog } from "@/components/confirm-access-dialog";
import { requestResendAcceptance } from "@/lib/schools/resend-acceptance-client";
import { RESEND_ACCEPTANCE_COOLDOWN_MINUTES, resendAcceptanceErrorMessage } from "@/lib/schools/resend-acceptance-codes";
import { cn } from "@/lib/utils/cn";

export function ResendAcceptanceAction({
  responseId,
  name,
  email,
  variant = "bar",
}: {
  responseId: string;
  name: string;
  email: string;
  /** `bar`: the labelled 44px button on the review screen. `icon`: the applicants-list row button. */
  variant?: "bar" | "icon";
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    const outcome = await requestResendAcceptance(responseId);
    setBusy(false);
    setOpen(false);
    if (outcome.ok) {
      toast.success(`Acceptance email sent to ${outcome.email ?? email}.`);
    } else {
      toast.error(resendAcceptanceErrorMessage(outcome.code, outcome.retryAfterSeconds));
    }
  }

  return (
    <>
      {variant === "icon" ? (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground"
          title="Resend acceptance email"
          aria-label="Resend acceptance email"
          disabled={busy}
          onClick={() => setOpen(true)}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MailCheck className="h-3.5 w-3.5" />}
        </Button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => setOpen(true)}
          className={cn(
            "inline-flex min-h-11 w-full items-center justify-center gap-2 border border-ink bg-white px-4 py-2.5",
            "font-mono text-[10px] font-bold tracking-[0.12em] text-ink hover:bg-bone disabled:opacity-50 md:w-auto"
          )}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MailCheck className="h-3.5 w-3.5" />}
          RESEND ACCEPTANCE EMAIL
        </button>
      )}
      <ConfirmAccessDialog
        open={open}
        title={`Resend the acceptance email to ${name}?`}
        confirmLabel="Resend email"
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setOpen(false)}
      >
        <p>
          This sends {name} the acceptance email again, to <span className="break-all font-medium text-foreground">{email}</span>.
        </p>
        <p>
          It does <strong className="font-semibold text-foreground">not</strong> include an account setup link, and nothing
          else about the application changes.
        </p>
        <p>You can&apos;t send another for {RESEND_ACCEPTANCE_COOLDOWN_MINUTES} minutes.</p>
      </ConfirmAccessDialog>
    </>
  );
}
