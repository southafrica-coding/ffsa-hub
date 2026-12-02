import { canSeeTeamFeedback } from "@/lib/missio/volunteers/team-feedback/page-data";
import { TeamFeedbackView } from "./team-feedback-view";

/**
 * Team feedback for one Sunday, gated on the server (read side on + Missio
 * pastor). All data comes from Backend's read path in the browser. Renders
 * nothing when the gate refuses. Drop it into any tab host:
 *   <TeamFeedbackPanel />                          // this week's Sunday (the route's rule)
 *   <TeamFeedbackPanel serviceDate="2026-11-29" />
 */
export async function TeamFeedbackPanel({ serviceDate }: { serviceDate?: string } = {}) {
  if (!(await canSeeTeamFeedback())) return null;
  return <TeamFeedbackView serviceDate={serviceDate} />;
}
