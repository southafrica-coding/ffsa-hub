import { loadTeamFeedbackPageData } from "@/lib/missio/volunteers/team-feedback/page-data";
import { TeamFeedbackView } from "./team-feedback-view";

/**
 * Team feedback for one Sunday, loading its own server data (Past feedback
 * history, gated on Sunday feedback + the Volunteers pastor gate). Renders
 * nothing when the gate refuses. Drop it into any tab host:
 *   <TeamFeedbackPanel />                      // last Sunday (SAST)
 *   <TeamFeedbackPanel serviceDate="2026-11-29" />
 */
export async function TeamFeedbackPanel({ serviceDate }: { serviceDate?: string } = {}) {
  const data = await loadTeamFeedbackPageData({ serviceDate });
  if (!data) return null;
  return <TeamFeedbackView {...data} />;
}
