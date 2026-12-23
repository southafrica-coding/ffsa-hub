import { Resend } from "resend";
import { getEmailSendMode, sandboxResendClient } from "@/lib/email/send-mode";

// Shared, lazily-constructed Resend client.
//
// Every mail-sending module used to build its own client at module scope:
//
//   const resend = new Resend(process.env.RESEND_API_KEY?.trim());
//
// Resend's constructor throws when the key is missing, and `next build`
// imports every route module to collect page data — so a single absent env
// var failed the whole production build before a line of app code ran, with
// an error naming Resend rather than the missing variable.
//
// Constructing on first send instead means a missing key can only ever fail
// the one email that needed it, and it fails loudly, naming the variable.
// Callers that would rather degrade than throw can check isEmailConfigured()
// first.
//
// SEND MODE (stream 0B): outside production (VERCEL_ENV !== "production")
// the client handed out is wrapped by sandboxResendClient, so emails.send and
// batch.send only reach EMAIL_SANDBOX_ALLOWLIST (or EMAIL_SANDBOX_REDIRECT)
// and are otherwise skipped. Previews share the prod database; this is what
// stops them emailing real contacts. See ./send-mode.ts.

let client: Resend | null = null;
let cachedKey: string | null = null;

export function isEmailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY?.trim();
}

export function getResend(): Resend {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) {
    throw new Error(
      "RESEND_API_KEY is not set — no email can be sent. Set it in the Vercel project env (all environments) and redeploy."
    );
  }
  // Rebuild if the key changed under us (env reload between invocations).
  if (!client || cachedKey !== key) {
    client = new Resend(key);
    cachedKey = key;
  }
  return getEmailSendMode() === "live" ? client : sandboxResendClient(client);
}
