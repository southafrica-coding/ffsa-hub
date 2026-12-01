import "server-only";
import { storedTeamName } from "./server/team-name";
import { createAdminClient } from "@/lib/supabase/admin";
import type { MissioSundayFeedbackInviteRow } from "@/lib/missio/db-types";
import { formatServiceDate, lastSundayOnOrBefore } from "./dates";
import { missioSundayFeedbackEnabled, type SundayFeedbackFlags } from "./flags";
import { asRating } from "./format";
import { hashSundayFeedbackToken, tokenHashesMatch, tokenLooksValid } from "./hash";
import { genericTeamLabel, resolveTeamKind, teamCopy } from "./teams";
import type {
  DebriefInviteState,
  DebriefNote,
  DebriefTeam,
  FeedbackRow,
  SundayDebriefView,
  SundayFeedbackFormView,
  SundayFeedbackInviteView,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

const INVITE_COLUMNS =
  "id, org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, hub_team_id, team_name, position, channel, status, token_hash, expires_at, sent_at, reminded_at, submitted_at, created_at, updated_at";

const FEEDBACK_COLUMNS =
  "id, invite_id, rating, went_well, improve, issues, celebrate_followup, team_answers, submitted_at";

export function isInviteExpired(invite: { status: string; expires_at: string | null }, now = new Date()): boolean {
  if (invite.status === "expired") return true;
  if (!invite.expires_at) return false;
  const at = Date.parse(invite.expires_at);
  if (Number.isNaN(at)) return false;
  return at <= now.getTime();
}

/**
 * Not used by the feedback paths any more: they read invites.team_name
 * (472 @ d4da6f84). Kept exported for compatibility.
 *
 * The PCO team name from Hub Data's team map (460). missio_pco_team_map has
 * no org_id column (one Missio config), so this looks up by pco_team_id only;
 * `orgId` stays in the signature for callers. Null when there's no mapped
 * name, or the table isn't there yet (460 unapplied), or the read fails.
 */
export async function lookupPcoTeamName(
  db: Client,
  orgId: string,
  pcoTeamId: string,
): Promise<string | null> {
  void orgId;
  if (!/^[0-9]{1,20}$/.test(String(pcoTeamId ?? ""))) return null;
  const { data, error } = await db
    .from("missio_pco_team_map")
    .select("pco_team_name")
    .eq("pco_team_id", pcoTeamId)
    .order("sort", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) {
    const code = String(error.code ?? "query");
    if (code !== "42P01" && code !== "PGRST205") console.error("[missio-sunday-feedback] team map lookup failed", code);
    return null;
  }
  const name = typeof data?.pco_team_name === "string" ? data.pco_team_name.trim() : "";
  return name || null;
}

function chipFor(label: string, position: string | null): string {
  const role = position?.trim() || "Lead";
  return `${label} · ${role}`;
}

export async function toInviteView(
  invite: MissioSundayFeedbackInviteRow,
  pcoTeamName: string | null,
): Promise<SundayFeedbackInviteView> {
  const kind = resolveTeamKind({ hubTeamId: invite.hub_team_id, pcoTeamName });
  const copy = kind ? teamCopy(kind) : null;
  const teamLabel = copy?.displayName ?? genericTeamLabel({ pcoTeamName, hubTeamId: invite.hub_team_id });
  const thanksName = copy?.thanksName ?? (teamLabel === "team" ? "the team" : `the ${teamLabel} team`);
  return {
    serviceDate: invite.service_date,
    serviceDateLabel: formatServiceDate(invite.service_date),
    hubTeamId: invite.hub_team_id,
    pcoTeamId: invite.pco_team_id,
    pcoTeamName,
    position: invite.position,
    teamKind: kind,
    teamLabel,
    thanksName,
    chip: chipFor(teamLabel, invite.position),
    status: invite.status,
    expiresAt: invite.expires_at,
  };
}

/**
 * Whether a looked-up invite may be opened or submitted right now: status
 * sent or reminded (not pending, submitted, expired or cancelled), the stored
 * hash equals the presented one, and expires_at is still in the future.
 * Checked on every open and every submit.
 */
export function inviteIsOpen(
  invite: Pick<MissioSundayFeedbackInviteRow, "status" | "expires_at" | "token_hash">,
  tokenHash: string,
  now = new Date(),
): boolean {
  if (invite.status !== "sent" && invite.status !== "reminded") return false;
  if (!invite.expires_at || isInviteExpired(invite, now)) return false;
  return Boolean(invite.token_hash) && tokenHashesMatch(tokenHash, String(invite.token_hash));
}

/**
 * The public form for a raw token. Links are single-use: unknown, malformed,
 * pending, submitted (used), expired and cancelled tokens all get the same
 * `{ status: "invalid" }`, so the page can't tell anyone which one it was.
 * (The "expired" and "submitted" view variants stay in the type for Hub UI
 * but aren't returned.) Reads through the service role (472 is FORCE RLS).
 */
export async function loadSundayFeedbackForm(
  rawToken: string,
  options: { db?: Client; now?: Date; flags?: SundayFeedbackFlags } = {},
): Promise<SundayFeedbackFormView> {
  if (!missioSundayFeedbackEnabled(undefined, options.flags)) return { status: "invalid" };
  const raw = rawToken?.trim() ?? "";
  if (!tokenLooksValid(raw)) return { status: "invalid" };
  const tokenHash = hashSundayFeedbackToken(raw);

  const db = options.db ?? createAdminClient();
  const now = options.now ?? new Date();

  const { data, error } = await db
    .from("missio_sunday_feedback_invites")
    .select(INVITE_COLUMNS)
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error) {
    console.error("[missio-sunday-feedback] invite lookup failed", error.code ?? "query");
    return { status: "invalid" };
  }
  if (!data) return { status: "invalid" };

  const invite = data as MissioSundayFeedbackInviteRow;
  if (!inviteIsOpen(invite, tokenHash, now)) return { status: "invalid" };

  // invites.team_name (472), stored at send time; no 460 team-map read.
  return { status: "ok", invite: await toInviteView(invite, storedTeamName(invite.team_name)), existing: null };
}

/**
 * Hub-mapped teams keep their Hub label (teamCopy displayName); PCO-only
 * teams (no hub_team_id: Worship Team, Service Leaders, Host, …) show their
 * real PCO name from team_name. Generic label only when neither exists.
 */
export function debriefTeamLabel(
  hubTeamId: string | null,
  kind: ReturnType<typeof resolveTeamKind>,
  teamName: string | null,
): string {
  if (hubTeamId && kind) return teamCopy(kind).displayName;
  if (teamName) return teamName;
  if (kind) return teamCopy(kind).displayName;
  return genericTeamLabel({ pcoTeamName: null, hubTeamId });
}

function noteState(inviteStatus: string, hasFeedback: boolean): DebriefInviteState {
  if (hasFeedback || inviteStatus === "submitted") return "submitted";
  if (inviteStatus === "sent" || inviteStatus === "reminded") return "sent";
  return "missing";
}

function teamKey(invite: MissioSundayFeedbackInviteRow): string {
  return invite.hub_team_id || `pco:${invite.pco_team_id}`;
}

/**
 * The Last Sunday debrief, read through the SIGNED-IN USER's client
 * (`db: access.supabase`). 472 RLS gives Missio pastors and org admins
 * SELECT, so the database stays the gate on top of the page's
 * canSeeSundayFeedbackDebrief check. There is deliberately no service-role
 * default: a missing client is a refusal (empty view), not an RLS bypass.
 */
export async function loadLastSundayDebrief(
  orgId: string,
  options: { db: Client; now?: Date; serviceDate?: string },
): Promise<SundayDebriefView> {
  const db = options?.db;
  const serviceDate = options?.serviceDate ?? lastSundayOnOrBefore(options?.now ?? new Date());
  if (!db) {
    console.error("[missio-sunday-feedback] debrief needs the user client");
    return { serviceDate, serviceDateLabel: formatServiceDate(serviceDate), teams: [] };
  }

  const { data: invites, error } = await db
    .from("missio_sunday_feedback_invites")
    .select(INVITE_COLUMNS)
    .eq("org_id", orgId)
    .eq("service_date", serviceDate)
    .order("hub_team_id", { ascending: true });

  if (error) {
    console.error("[missio-sunday-feedback] debrief invites failed", error.code ?? "query");
    return { serviceDate, serviceDateLabel: formatServiceDate(serviceDate), teams: [] };
  }

  const rows = (invites ?? []) as MissioSundayFeedbackInviteRow[];
  const ids = rows.map((row) => row.id);
  let feedbackByInvite = new Map<string, FeedbackRow>();
  if (ids.length > 0) {
    const { data: notes, error: notesError } = await db
      .from("missio_sunday_feedback")
      .select(FEEDBACK_COLUMNS)
      .eq("org_id", orgId)
      .eq("service_date", serviceDate);
    if (notesError) {
      console.error("[missio-sunday-feedback] debrief notes failed", notesError.code ?? "query");
    } else {
      feedbackByInvite = new Map(((notes ?? []) as FeedbackRow[]).map((row) => [row.invite_id, row]));
    }
  }

  const teams = new Map<string, DebriefTeam>();

  for (const invite of rows) {
    // invites.team_name (472), read through the user's client with the rest
    // of the invite: no 460 team-map read (pastors can't read 460).
    const pcoName = storedTeamName(invite.team_name);
    const kind = resolveTeamKind({ hubTeamId: invite.hub_team_id, pcoTeamName: pcoName });
    const label = debriefTeamLabel(invite.hub_team_id, kind, pcoName);
    const key = teamKey(invite);
    const group = teams.get(key) ?? { key, label, kind, notes: [] as DebriefNote[] };
    const feedback = feedbackByInvite.get(invite.id);
    const state = noteState(invite.status, Boolean(feedback));
    const note: DebriefNote = {
      inviteId: invite.id,
      position: invite.position,
      state,
      rating: feedback ? asRating(feedback.rating) : null,
      wentWell: feedback?.went_well ?? null,
      improve: feedback?.improve ?? null,
      issues: feedback?.issues ?? null,
      celebrateFollowup: feedback?.celebrate_followup ?? null,
      teamAnswers: feedback?.team_answers && typeof feedback.team_answers === "object" ? feedback.team_answers : {},
    };
    group.notes.push(note);
    teams.set(key, group);
  }

  return {
    serviceDate,
    serviceDateLabel: formatServiceDate(serviceDate),
    teams: Array.from(teams.values()),
  };
}
