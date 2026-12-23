// Unified 4-stage Evaluations funnel over the existing prayer_room_applications
// pipeline (migration 084 status vocabulary):
//   applied   <- status 'applied' (and legacy 'pending')
//   scheduled <- status 'assigned'
//   evaluated <- status 'evaluated'
//   signed_off<- status 'approved'
//   coaching  <- status 'denied'   (ASSUMPTION: the existing "denied" decision is
//                                  surfaced as "Coaching"; no new status is added)
//   withdrawn applications are left out of the funnel.

import * as slack from "@/lib/slack/client";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://www.ffsahub.com";

export const EVALUATION_FUNNEL_STAGES = ["applied", "scheduled", "evaluated", "signed_off", "coaching"] as const;
export type EvaluationFunnelStage = (typeof EVALUATION_FUNNEL_STAGES)[number];

const STATUS_TO_STAGE: Record<string, EvaluationFunnelStage> = {
  applied: "applied",
  pending: "applied",
  assigned: "scheduled",
  evaluated: "evaluated",
  approved: "signed_off",
  denied: "coaching",
};

const STAGE_TO_STATUS: Record<EvaluationFunnelStage, string> = {
  applied: "applied",
  scheduled: "assigned",
  evaluated: "evaluated",
  signed_off: "approved",
  coaching: "denied",
};

const ALLOWED_TRANSITIONS: Record<EvaluationFunnelStage, readonly EvaluationFunnelStage[]> = {
  applied: ["scheduled"],
  scheduled: ["evaluated", "applied"],
  evaluated: ["signed_off", "coaching", "scheduled"],
  coaching: ["scheduled", "evaluated"],
  signed_off: [],
};

export function isEvaluationFunnelStage(value: unknown): value is EvaluationFunnelStage {
  return typeof value === "string" && (EVALUATION_FUNNEL_STAGES as readonly string[]).includes(value);
}

/** Null for statuses outside the funnel (e.g. withdrawn). */
export function mapRawStatusToStage(status: string | null | undefined): EvaluationFunnelStage | null {
  if (!status) return "applied";
  return STATUS_TO_STAGE[status] ?? null;
}

export function mapStageToRawStatuses(stage: EvaluationFunnelStage): string[] {
  return stage === "applied" ? ["applied", "pending"] : [STAGE_TO_STATUS[stage]];
}

export function mapStageToRawStatus(stage: EvaluationFunnelStage): string {
  return STAGE_TO_STATUS[stage];
}

export function validateFunnelTransition(
  currentStage: EvaluationFunnelStage,
  nextStage: EvaluationFunnelStage
): { ok: true } | { ok: false; status: 400 | 409; error: string } {
  if (currentStage === nextStage) return { ok: false, status: 409, error: `Candidate is already in stage "${currentStage}"` };
  if (currentStage === "signed_off") {
    return { ok: false, status: 409, error: "A signed-off candidate cannot be moved back from the funnel" };
  }
  if (!(ALLOWED_TRANSITIONS[currentStage] ?? []).includes(nextStage)) {
    return { ok: false, status: 400, error: `Cannot move a candidate from "${currentStage}" to "${nextStage}"` };
  }
  return { ok: true };
}

export function escapeSlackText(input: string): string {
  return input.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export interface FunnelUserRef {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  preferred_name?: string | null;
  email?: string | null;
}

export interface FunnelCandidateDto {
  id: string;
  applicantId: string;
  applicantName: string | null;
  stage: EvaluationFunnelStage;
  rawStatus: string;
  evaluatorId: string | null;
  evaluatorName: string | null;
  background: string | null;
  decisionNote: string | null;
  assignedAt: string | null;
  decidedAt: string | null;
  createdAt: string | null;
  latestEvaluation: { id: string; notes: string | null; metAt: string | null; createdAt: string | null; evaluatorId: string | null } | null;
  seats: Array<{ seatTypeId: string; previouslyEvaluated: boolean }>;
  skills: Array<{ id: string; name: string; category: string | null }>;
}

export function formatPersonName(user: FunnelUserRef | null | undefined): string | null {
  if (!user) return null;
  const full = `${user.preferred_name?.trim() || user.first_name?.trim() || ""} ${user.last_name?.trim() || ""}`.trim();
  return full || null;
}

/** includePrivateNotes=false hides evaluator notes and decision notes (for the applicant's own view). */
export function mapApplicationRowToFunnelDto(
  row: Record<string, unknown>,
  options?: { includePrivateNotes?: boolean }
): FunnelCandidateDto | null {
  const rawStatus = String(row.status ?? "applied");
  const stage = mapRawStatusToStage(rawStatus);
  if (!stage) return null;
  const includeNotes = options?.includePrivateNotes !== false;
  const evaluations = Array.isArray(row.evaluations) ? (row.evaluations as Array<Record<string, unknown>>) : [];
  const latest = [...evaluations].sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")))[0] ?? null;

  const seats = Array.isArray(row.seats)
    ? (row.seats as Array<Record<string, unknown>>).map((s) => ({
        seatTypeId: String(s.seat_type_id ?? ""),
        previouslyEvaluated: Boolean(s.previously_evaluated),
      }))
    : [];
  const skills = Array.isArray(row.skills)
    ? (row.skills as Array<Record<string, unknown>>)
        .map((s) => (s.label && typeof s.label === "object" ? (s.label as Record<string, unknown>) : null))
        .filter((l): l is Record<string, unknown> => l !== null && Boolean(l.id))
        .map((l) => ({ id: String(l.id), name: String(l.name ?? ""), category: l.category ? String(l.category) : null }))
    : [];

  return {
    id: String(row.id),
    applicantId: String(row.applicant_id),
    applicantName: formatPersonName(row.applicant as FunnelUserRef | null),
    stage,
    rawStatus,
    evaluatorId: row.evaluator_id ? String(row.evaluator_id) : null,
    evaluatorName: formatPersonName(row.evaluator as FunnelUserRef | null),
    background: row.background ? String(row.background) : null,
    decisionNote: includeNotes && row.decision_note ? String(row.decision_note) : null,
    assignedAt: row.assigned_at ? String(row.assigned_at) : null,
    decidedAt: row.decided_at ? String(row.decided_at) : null,
    createdAt: row.created_at ? String(row.created_at) : null,
    latestEvaluation: latest
      ? {
          id: String(latest.id),
          notes: includeNotes && latest.notes ? String(latest.notes) : null,
          metAt: latest.met_at ? String(latest.met_at) : null,
          createdAt: latest.created_at ? String(latest.created_at) : null,
          evaluatorId: latest.evaluator_id ? String(latest.evaluator_id) : null,
        }
      : null,
    seats,
    skills,
  };
}

export interface EvaluationSlackDeps {
  lookupUserByEmail: typeof slack.lookupUserByEmail;
  openConversation: typeof slack.openConversation;
  postMessage: typeof slack.postMessage;
}

export interface EvaluationSlackResult {
  ok: boolean;
  skipped?: string;
  sent: number;
  targets: Array<{ recipient: "applicant" | "evaluator"; ok: boolean; error?: string }>;
}

async function sendDm(
  deps: EvaluationSlackDeps,
  email: string,
  text: string,
  blocks: unknown[]
): Promise<{ ok: boolean; error?: string }> {
  try {
    const lookup = await deps.lookupUserByEmail(email);
    const slackUserId = (lookup as { user?: { id?: string } }).user?.id;
    if (!lookup.ok || !slackUserId) return { ok: false, error: lookup.error ?? "slack_user_not_found" };
    const dm = await deps.openConversation(slackUserId);
    const channelId = (dm as { channel?: { id?: string } }).channel?.id;
    if (!dm.ok || !channelId) return { ok: false, error: dm.error ?? "dm_open_failed" };
    const posted = await deps.postMessage({ channel: channelId, text, blocks });
    if (!posted.ok) return { ok: false, error: posted.error ?? "post_failed" };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "slack_error" };
  }
}

/**
 * Best-effort Slack DMs on stage change. Never throws.
 * Evaluator notes are never included in a message to the applicant (migration 169
 * privacy), only in the evaluator's own DM.
 */
export async function notifyEvaluationStageChange(args: {
  nextStage: EvaluationFunnelStage;
  applicantName: string | null;
  applicantEmail: string | null;
  evaluatorName?: string | null;
  evaluatorEmail?: string | null;
  evaluatorNote?: string | null;
  metAt?: string | null;
  slackDeps?: EvaluationSlackDeps;
  env?: Readonly<Record<string, string | undefined>>;
}): Promise<EvaluationSlackResult> {
  try {
    const env = args.env ?? process.env;
    if (!env.SLACK_BOT_TOKEN?.trim()) return { ok: false, skipped: "not_configured", sent: 0, targets: [] };
    const deps = args.slackDeps ?? {
      lookupUserByEmail: slack.lookupUserByEmail,
      openConversation: slack.openConversation,
      postMessage: slack.postMessage,
    };
    const safeApplicant = escapeSlackText(args.applicantName || "Candidate");
    const safeEvaluator = escapeSlackText(args.evaluatorName || "your evaluator");
    const safeNote = args.evaluatorNote?.trim() ? escapeSlackText(args.evaluatorNote.trim()) : null;
    const link = `${APP_URL}/prayer-room/evaluations`;
    const context = (url: string, label: string) => ({ type: "context", elements: [{ type: "mrkdwn", text: `<${url}|${label}>` }] });

    const dispatches: Array<{ recipient: "applicant" | "evaluator"; email: string; text: string; blocks: unknown[] }> = [];

    if (args.nextStage === "scheduled") {
      const whenLine = args.metAt ? `\n*Scheduled for:* ${escapeSlackText(args.metAt)}` : "";
      if (args.evaluatorEmail) {
        dispatches.push({
          recipient: "evaluator",
          email: args.evaluatorEmail,
          text: `Prayer Room evaluation scheduled: ${safeApplicant}`,
          blocks: [
            { type: "section", text: { type: "mrkdwn", text: `*🎙️ Prayer Room Evaluation Scheduled*\n*Candidate:* ${safeApplicant}${whenLine}${safeNote ? `\n*Notes:* ${safeNote}` : ""}` } },
            context(link, "Open Evaluations Funnel"),
          ],
        });
      }
      if (args.applicantEmail) {
        dispatches.push({
          recipient: "applicant",
          email: args.applicantEmail,
          text: `Your Prayer Room evaluation has been scheduled with ${safeEvaluator}`,
          blocks: [
            { type: "section", text: { type: "mrkdwn", text: `*🎙️ Your Prayer Room Evaluation is Scheduled*\n*Evaluator:* ${safeEvaluator}${whenLine}` } },
            context(link, "View status in FFSA Hub"),
          ],
        });
      }
    } else if (args.nextStage === "signed_off" && args.applicantEmail) {
      dispatches.push({
        recipient: "applicant",
        email: args.applicantEmail,
        text: "You have been signed off for the Prayer Room team!",
        blocks: [
          { type: "section", text: { type: "mrkdwn", text: `*✅ Prayer Room Sign-Off*\nWelcome to the Prayer Room team, ${safeApplicant}!` } },
          context(`${APP_URL}/prayer-room`, "Open Prayer Room"),
        ],
      });
    } else if (args.nextStage === "coaching" && args.applicantEmail) {
      dispatches.push({
        recipient: "applicant",
        email: args.applicantEmail,
        text: "Prayer Room evaluation update: next steps",
        blocks: [
          { type: "section", text: { type: "mrkdwn", text: `*🌱 Prayer Room Evaluation: Next Steps*\nHi ${safeApplicant}, thank you for evaluating with us. A leader will be in touch about coaching next steps.` } },
          context(link, "View status in FFSA Hub"),
        ],
      });
    }

    if (dispatches.length === 0) return { ok: true, skipped: "no_targets", sent: 0, targets: [] };
    const targets = await Promise.all(
      dispatches.map(async (d) => ({ recipient: d.recipient, ...(await sendDm(deps, d.email, d.text, d.blocks)) }))
    );
    const sent = targets.filter((t) => t.ok).length;
    return { ok: sent > 0, sent, targets };
  } catch (err) {
    console.error("[prayer-room/evaluations/funnel] slack alert failed", err);
    return { ok: false, skipped: "error", sent: 0, targets: [] };
  }
}
