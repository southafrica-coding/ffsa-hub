/**
 * Local stand-ins for the Missio org tables.
 *
 * TODO: switch to generated types once draft PR 599 merges
 * (branch cursor/missio-org-phase0-data, migration 329_missio_org_phase0.sql,
 * head 36285f3e). That file does not yet define org_people_directory.
 * The view below follows the post-review requirement: safe name columns
 * only, filtered by has_org_role_id(org_id), SELECT for authenticated.
 * INSERT on org_people stays service-role only.
 *
 *   has_org_role(p_org_slug text, p_roles text[] default null) → boolean
 *   has_org_role_id(p_org_id uuid, p_roles text[] default null) → boolean
 *   NULL p_roles means any org_staff_roles row. Neither function consults
 *   is_admin() or super_admin.
 *
 * Do not import src/types/database.ts for these tables — they are not on
 * main yet, and a hand-edit of the generated file would be overwritten.
 */

export type OrgSlug = "ffsa" | "missio";

export type OrgCampus = "potch" | "jhb";

export type OrgPersonStatus = "visitor" | "active" | "inactive";

export type OrgStaffRoleName =
  | "pastor"
  | "admin"
  | "house_church_leader"
  | "coach"
  | "team_leader"
  | "finance";

export type OrganisationRow = {
  id: string;
  slug: string;
  name: string;
  contact_label_id: string | null;
  created_at: string;
};

export type OrgStaffRoleRow = {
  id: string;
  user_id: string;
  org_id: string;
  role: OrgStaffRoleName;
  /**
   * potch, jhb, or null (every campus). Informational in Phase 0.
   * Routes do not filter people or grants by this value.
   */
  campus: OrgCampus | null;
  granted_by: string | null;
  created_at: string;
};

export type OrgPersonRow = {
  id: string;
  org_id: string;
  contact_id: string;
  campus: OrgCampus;
  status: OrgPersonStatus;
  joined_at: string | null;
  current_stage: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * public.org_people_directory. Owner-rights view of org_people plus the
 * contact's name only. No notes, date of birth, address, email, or phone.
 * Filtered by has_org_role_id(org_id). Read with the user client.
 */
export type OrgPeopleDirectoryRow = {
  id: string;
  org_id: string;
  contact_id: string;
  campus: OrgCampus;
  status: OrgPersonStatus;
  joined_at: string | null;
  current_stage: string | null;
  created_at: string;
  updated_at: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
};

/**
 * House churches, membership, and the import-review queue.
 *
 * Shapes follow migration 331 (PR 612, head c587e497a356c920bef862866735db3a81c7ee6a).
 * That migration is not on main and is not applied here. Do not add these
 * tables to src/types/database.ts by hand.
 *
 * RLS on house_churches, house_church_members, and missio_import_review is
 * has_org_role('missio', ARRAY['pastor']) plus the missio org id. is_admin(),
 * has_role(), and has_any_role() are not consulted. Pastors may select,
 * insert, and update houses. They may select and insert members, and update
 * only role and ended_at. They cannot delete a house or a membership.
 * On missio_import_review they
 * may SELECT and UPDATE only status, resolved_contact_id, notes,
 * resolved_by, and resolved_at. There is no note column. INSERT and DELETE
 * on that table are service-role only. updated_at is maintained by handle_updated_at().
 *
 * An open membership is ended_at IS NULL (partial unique index
 * house_church_members_active_house_contact_uidx). A current membership,
 * which is what missio_member_status and is_missio_member count, is an
 * open row with started_at <= today and an org_people row in that org.
 * ended_at after today raises 23514 missio_ended_at_in_future from
 * guard_house_church_member. started_at after today raises 23514
 * missio_started_at_in_future for every role, including the service role.
 * A contact who is not in org_people for the house org raises 23503
 * missio_member_not_in_org, including for the service role. Ending a current
 * row sets ended_at to the UTC database date,
 * which is never after current_date. An already-ended row is
 * membership_not_current. Ending a membership or changing its role does
 * not re-check org_people. member_left_missio remains a defensive mapping
 * if 23503 missio_member_not_in_org still arrives. org_people is not written
 * by the database. There is no member-status column on org_people.
 * Authenticated inserts pin created_by to auth.uid(). An authenticated
 * review resolve may only point resolved_contact_id at a candidate or at
 * someone in org_people for that org, and resolved_by is pinned to auth.uid().
 */

export type HouseChurchMemberRole = "leader" | "co_leader" | "member";

export type HouseMeetingDay =
  | "monday"
  | "tuesday"
  | "wednesday"
  | "thursday"
  | "friday"
  | "saturday"
  | "sunday";

export type HouseChurchRow = {
  id: string;
  org_id: string;
  /** CHECK (number > 0). UNIQUE (org_id, number). Seeded 1..20, campus potch. */
  number: number;
  name: string | null;
  /** NOT NULL. DEFAULT 'potch'. CHECK (campus IN ('potch', 'jhb')). */
  campus: OrgCampus;
  /** CHECK (meeting_day IS NULL OR meeting_day IN the seven weekday names). */
  meeting_day: HouseMeetingDay | null;
  location: string | null;
  leader_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type HouseChurchMemberRow = {
  id: string;
  house_church_id: string;
  contact_id: string;
  /** CHECK (role IN ('leader', 'co_leader', 'member')). */
  role: HouseChurchMemberRole;
  /** NOT NULL. DEFAULT current_date. */
  started_at: string;
  /**
   * CHECK (ended_at IS NULL OR ended_at >= started_at).
   * Null is the open, current row. A date on or before today has ended.
   * A date after today raises 23514 missio_ended_at_in_future.
   */
  ended_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type MissioImportReviewStatus = "pending" | "matched" | "new" | "skipped";

export type MissioImportReviewRow = {
  id: string;
  org_id: string;
  /** NOT NULL. 1-based sheet line. Not unique by itself. */
  source_line: number;
  raw_name: string;
  /** NOT NULL. No check that the number exists; the importer looks the house up. */
  house_number: number;
  role: HouseChurchMemberRole;
  /** Free text. No check constraint. */
  kind: string | null;
  /** Free text. No check constraint. The importer uses none, multiple, family_label, first_only, partial, non_missio_contact. */
  match_type: string | null;
  /** NOT NULL. DEFAULT '{}'. */
  candidate_contact_ids: string[];
  /**
   * NOT NULL. DEFAULT 'pending'.
   * CHECK (status IN ('pending', 'matched', 'new', 'skipped')).
   * CONSTRAINT missio_import_review_matched_contact_check:
   * status <> 'matched' OR resolved_contact_id IS NOT NULL.
   * CONSTRAINT missio_import_review_source_name_key:
   * UNIQUE (org_id, source_line, raw_name).
   */
  status: MissioImportReviewStatus;
  resolved_contact_id: string | null;
  notes: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * public.missio_member_status. security_invoker view. No name columns.
 * is_member is always true. One row per contact with a current membership.
 */
export type MissioMemberStatusRow = {
  org_id: string;
  contact_id: string;
  active_house_count: number;
  house_numbers: number[];
  roles: string[];
  is_member: true;
};

/**
 * Connect card and follow-up funnel.
 *
 * Shapes follow migration 332 (PR 614, head 252a067d4a0a0fd923c2ef4cb106ca5d307dda19),
 * stacked on 331 at c587e497, plus the 471 join-form columns and source
 * value whatsapp. 471 is not applied here. Do not add these tables to
 * src/types/database.ts by hand (Missio 331–332 types live in this file;
 * supabase gen types is not used for them).
 *
 * RLS is has_org_role('missio', ARRAY['pastor']) plus the missio org id.
 * is_admin(), has_role(), and has_any_role() are not consulted. An FFSA admin
 * does not pass. Public QR rows are service-role inserts (source qr). Pastors
 * may insert only source manual. There is no anon policy.
 *
 * AFTER INSERT, attach_missio_connect_response takes an advisory lock.
 * An explicit matched_contact_id attaches or creates the follow-up and
 * writes kind connect_card. A phone that already points at a contact is
 * pending_confirm (suggested_contact_id) and writes no follow-up. No match
 * creates a new follow-up. The app does not insert the follow-up itself.
 * link_missio_connect_match() is an AFTER UPDATE OF matched_contact_id
 * trigger with no arguments. Joining a house does not create a follow-up.
 * record_missio_followup_stage() writes kind stage_change
 * (including on insert). The attach trigger writes kind connect_card.
 * Pastors insert kind note only. A service-role note sets changed_by to
 * the pastor. The pin trigger overwrites it when auth.uid() is set.
 * The app must not insert stage_change rows.
 * phone_e164 is trigger-owned and copies normalizePhoneE164 (default ZA).
 * matched_at is trigger-owned. matched_contact_id, contact_id, and
 * assigned_leader_contact_id must be null or already in org_people, or
 * the guard raises 23503 missio_contact_not_in_org. assigned_user_id
 * must be null or a user with an org_staff_roles row in Missio, or the
 * guard raises 23503 missio_user_not_in_org.
 * Pastor UPDATE grants: connect_responses (matched_contact_id, notes,
 * wants_house_church, wants_prayer, prayer_request, service_date) and
 * missio_followups (stage, assigned_leader_contact_id, assigned_user_id).
 * These routes do not update any other column, including as service role.
 * The views have no email column.
 *
 * Partial uniques: one open follow-up per (org_id, contact_id) where
 * contact_id IS NOT NULL AND stage <> 'joined', and one row per
 * connect_response_id WHERE connect_response_id IS NOT NULL.
 * A row needs contact_id or connect_response_id (or both).
 *
 * missio_followup_effective is security_invoker. effective_stage is joined
 * while the contact has a current Missio house membership, otherwise stage.
 * missio_not_in_house is owner-rights with a security barrier, pastor-gated.
 */

export type ConnectVisitType = "first_time" | "been_a_while" | "regular";

export type ConnectSource = "qr" | "manual" | "pco" | "whatsapp";

export type ConnectAgeRange =
  | "under_18"
  | "18_24"
  | "25_34"
  | "35_44"
  | "45_54"
  | "55_64"
  | "65_plus";

export type ConnectLifeStage =
  | "high_school"
  | "university"
  | "working"
  | "retired"
  | "other";

export type ConnectHeardAbout =
  | "friend_family"
  | "social"
  | "google"
  | "walked_past"
  | "other";

export type ConnectBaptismInterest = "yes" | "maybe" | "no";

export type FollowupStage = "new" | "contacted" | "visited_house" | "joined";

export type FollowupHistoryKind = "stage_change" | "note" | "connect_card";

export type ConnectResponseRow = {
  id: string;
  org_id: string;
  submitted_at: string;
  name: string;
  /** As typed. The trigger fills phone_e164. */
  phone: string;
  /** Set by trigger. Null when phone cannot be parsed. Do not write it. */
  phone_e164: string | null;
  email: string | null;
  visit_type: ConnectVisitType;
  wants_house_church: boolean;
  wants_prayer: boolean;
  prayer_request: string | null;
  notes: string | null;
  service_date: string | null;
  /** DEFAULT 'potch'. CHECK (campus IN ('potch', 'jhb')). */
  campus: OrgCampus;
  matched_contact_id: string | null;
  /** unmatched | pending_confirm | confirmed. Default unmatched. */
  match_status: "unmatched" | "pending_confirm" | "confirmed";
  /** Set only while match_status is pending_confirm. Not the link. */
  suggested_contact_id: string | null;
  matched_by: string | null;
  matched_at: string | null;
  source: ConnectSource;
  /** HMAC of an IP or device id. Never a raw IP. */
  rate_key_hash: string | null;
  /** Free-text area or city. Required on new public submits (app). */
  area: string | null;
  /** Null if skipped. */
  knows_someone: boolean | null;
  /** Only when knows_someone is true. */
  knows_someone_names: string | null;
  age_range: ConnectAgeRange | null;
  life_stage: ConnectLifeStage | null;
  /** Only when life_stage is other. */
  life_stage_other: string | null;
  heard_about: ConnectHeardAbout | null;
  /** Only when heard_about is other. */
  heard_about_other: string | null;
  /** Column spelling is American; UI copy uses baptised. */
  baptized: boolean | null;
  /** Only when baptized is false. */
  baptism_interest: ConnectBaptismInterest | null;
  data_consent_at: string | null;
  /** First version: missio-connect-2026-12. */
  consent_version: string | null;
  whatsapp_opt_in: boolean | null;
  created_at: string;
  updated_at: string;
};

export type MissioFollowupRow = {
  id: string;
  org_id: string;
  contact_id: string | null;
  connect_response_id: string | null;
  stage: FollowupStage;
  assigned_leader_contact_id: string | null;
  assigned_user_id: string | null;
  created_at: string;
  updated_at: string;
};

export type MissioFollowupStageHistoryRow = {
  id: string;
  followup_id: string;
  from_stage: FollowupStage | null;
  to_stage: FollowupStage | null;
  /** DEFAULT auth.uid(). */
  changed_by: string | null;
  changed_at: string;
  notes: string | null;
  kind: FollowupHistoryKind;
};

export type MissioFollowupEffectiveRow = MissioFollowupRow & {
  effective_stage: FollowupStage;
};

/**
 * Pastor-gated owner-rights view. Contact rows expose names only.
 * Card rows expose the typed phone and phone_e164. No email column.
 */
export type MissioNotInHouseRow = {
  source: "contact" | "connect_response";
  contact_id: string | null;
  connect_response_id: string | null;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  phone: string | null;
  phone_e164: string | null;
  wants_house_church: boolean | null;
  followup_stage: FollowupStage | null;
  submitted_at: string | null;
};

/**
 * Missio Sunday team-lead feedback (472, not applied).
 * public.missio_sunday_feedback and
 * public.missio_sunday_feedback_invites.
 * Pastors and org admins SELECT; the service role writes after
 * the token hash is checked. No phone, email or person-name
 * columns. team_name on the invite is the PCO team display name.
 * 472 is not applied here. Do not add these tables to a live
 * `supabase gen types` run against prod.
 */

export type MissioSundayFeedbackChannel = "whatsapp";

export type MissioSundayFeedbackInviteStatus =
  | "pending"
  | "sent"
  | "reminded"
  | "submitted"
  | "expired"
  | "cancelled";

/**
 * Team-specific answers. CHECK jsonb_typeof = 'object', default {}.
 * Also CHECK octet_length(team_answers::text) <= 16384.
 * The tech-team mockup uses av_quality (1–5) and equipment; other
 * teams may use other keys.
 */
export type MissioSundayFeedbackTeamAnswers = Record<string, unknown>;

export type MissioSundayFeedbackInviteRow = {
  id: string;
  org_id: string;
  service_date: string;
  pco_plan_id: string;
  pco_team_id: string;
  pco_person_id: string;
  /** Serve-form slug, or null for a PCO-only / unmapped team. */
  hub_team_id: string | null;
  /**
   * PCO team display name, so the debrief can show it without
   * reading missio_pco_team_map. CHECK char_length(btrim(team_name))
   * BETWEEN 1 AND 120.
   */
  team_name: string;
  position: string | null;
  /** DEFAULT 'whatsapp'. CHECK (channel IN ('whatsapp')). */
  channel: MissioSundayFeedbackChannel;
  status: MissioSundayFeedbackInviteStatus;
  /** SHA-256 hex. Unique when set. Never the raw token. */
  token_hash: string | null;
  expires_at: string | null;
  sent_at: string | null;
  reminded_at: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
};

/** Insert of missio_sunday_feedback_invites. team_name is required. */
export type MissioSundayFeedbackInviteInsert = {
  id?: string;
  org_id: string;
  service_date: string;
  pco_plan_id: string;
  pco_team_id: string;
  pco_person_id: string;
  hub_team_id?: string | null;
  team_name: string;
  position?: string | null;
  channel?: MissioSundayFeedbackChannel;
  status?: MissioSundayFeedbackInviteStatus;
  token_hash?: string | null;
  expires_at?: string | null;
  sent_at?: string | null;
  reminded_at?: string | null;
  submitted_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

/** Update of missio_sunday_feedback_invites. team_name is optional. */
export type MissioSundayFeedbackInviteUpdate = {
  id?: string;
  org_id?: string;
  service_date?: string;
  pco_plan_id?: string;
  pco_team_id?: string;
  pco_person_id?: string;
  hub_team_id?: string | null;
  team_name?: string;
  position?: string | null;
  channel?: MissioSundayFeedbackChannel;
  status?: MissioSundayFeedbackInviteStatus;
  token_hash?: string | null;
  expires_at?: string | null;
  sent_at?: string | null;
  reminded_at?: string | null;
  submitted_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type MissioSundayFeedbackRow = {
  id: string;
  org_id: string;
  invite_id: string;
  service_date: string;
  pco_plan_id: string;
  pco_team_id: string;
  pco_person_id: string;
  hub_team_id: string | null;
  position: string | null;
  /** Overall 1 (Tough) to 5 (Great). */
  rating: number;
  went_well: string;
  improve: string;
  issues: string | null;
  /**
   * Optional “anyone to celebrate or follow up”. The mockup has
   * person_name + person_note; the app may format both into this
   * one text column. Not a contact record.
   */
  celebrate_followup: string | null;
  team_answers: MissioSundayFeedbackTeamAnswers;
  submitted_at: string;
  created_at: string;
  updated_at: string;
};
