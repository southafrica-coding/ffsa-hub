import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FeedbackTab } from "@/components/missio/sundays-module/feedback-tab";
import { openLinkView } from "@/components/missio/sundays-module/open-link";
import { requireSundaysPastor } from "@/components/missio/sundays-module/pastor-gate";
import { SUNDAYS_FEEDBACK_HREF } from "@/components/missio/sundays-module/tabs-model";
import { TeamFeedbackPanel } from "@/components/missio/volunteers/team-feedback/team-feedback-panel";
import { isOpenLinkEnabled } from "@/lib/missio/sunday-feedback/open-link/flags";
import { sundayFeedbackSummaryActive } from "@/lib/missio/sunday-feedback/flags";
import { publicSiteUrl } from "@/lib/og/defaults";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Team feedback · Sundays · Missio" },
};

export default async function MissioSundaysFeedbackPage() {
  await requireSundaysPastor(SUNDAYS_FEEDBACK_HREF);
  if (!sundayFeedbackSummaryActive()) redirect("/missio/sundays");
  const openLink = isOpenLinkEnabled() ? openLinkView(publicSiteUrl()) : null;
  return <FeedbackTab openLink={openLink} panel={<TeamFeedbackPanel />} />;
}
