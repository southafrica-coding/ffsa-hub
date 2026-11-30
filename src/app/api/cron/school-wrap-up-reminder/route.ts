import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { previewWriteRefusal } from "@/lib/preview-writes";
import { getResend } from "@/lib/email/resend";
import { openConversation, postMessage } from "@/lib/slack/client";
import { remindersEnabled, todayInJohannesburg } from "@/lib/schools/wrap-up";
import {
  collectDueWrapUps,
  deliverNotices,
  leaderRecipients,
  supabaseNoticeStore,
  type ReminderSender,
} from "@/lib/schools/wrap-up-reminder-delivery";

export const maxDuration = 60;

function liveSender(): ReminderSender {
  const fromEmail = (process.env.RESEND_FROM_EMAIL || "noreply@ffsahub.com").trim();
  return {
    async email(to, subject, html, text) {
      await getResend().emails.send({
        from: `Fire & Fragrance SA <${fromEmail}>`,
        to,
        subject,
        html,
        text,
      });
    },
    async slack(slackUserId, text, blocks) {
      try {
        const convo = await openConversation(slackUserId);
        const channelId = convo.channel?.id;
        if (!convo.ok || !channelId) {
          return { ok: false, error: convo.error ?? "conversations_open_failed" };
        }
        const res = await postMessage({ channel: channelId, text, blocks });
        if (!res.ok) return { ok: false, error: res.error ?? "post_failed" };
        return { ok: true, ts: res.ts };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization");
  // Refuse when the secret is missing, not just when it doesn't match.
  if (!cronSecret || auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Registered in vercel.json, but still off until SCHOOL_WRAP_UP_REMINDERS
  // is flipped at go-live. Previews and tests never send.
  if (!remindersEnabled()) {
    return NextResponse.json({ ok: true, skipped: true, reason: "disabled" });
  }

  const refusal = previewWriteRefusal();
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });

  const admin = createAdminClient();
  const today = todayInJohannesburg();
  const due = await collectDueWrapUps(admin, today);
  const result = await deliverNotices({
    schools: due,
    today,
    recipientsFor: (id) => leaderRecipients(admin, id),
    store: supabaseNoticeStore(admin),
    sender: liveSender(),
    sendEmail: true,
  });
  return NextResponse.json({ ok: true, ...result });
}
