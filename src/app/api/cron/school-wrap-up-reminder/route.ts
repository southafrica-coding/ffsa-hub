import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { previewWriteRefusal } from "@/lib/preview-writes";
import { openConversation, postMessage } from "@/lib/slack/client";
import { remindersEnabled, todayInJohannesburg } from "@/lib/schools/wrap-up";
import {
  collectDueWrapUps,
  deliverNotices,
  leaderRecipients,
  supabaseNoticeStore,
  type ReminderSender,
} from "@/lib/schools/wrap-up-reminder-delivery";
import { cronAuthorized } from "@/lib/cron-auth";

export const maxDuration = 60;

function liveSender(): ReminderSender {
  // Slack-only: Jack's brief was a DM to each programme's leaders, and
  // a Resend throw would have aborted the rest of the run.
  return {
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
  // Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`; refused when CRON_SECRET is unset.
  if (!cronAuthorized(request)) {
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
  });
  return NextResponse.json({ ok: true, ...result });
}
