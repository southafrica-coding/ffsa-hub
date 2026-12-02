/**
 * Hand-written row types for the HULC phase 1 tables and RPCs
 * (migrations 479–484, NOT APPLIED). Same stance as
 * src/lib/missio/db-types.ts: do not edit src/types/database.ts for
 * these tables and do not wait for `supabase gen types`.
 *
 * Owned by Hub Data. The human-readable contract (RLS, RPC rules,
 * error codes) is docs/contracts/hulc-phase1.md. Hub Backend's
 * src/lib/hulc/contract.ts builds on these types.
 *
 * Timestamps are ISO strings, uuids are strings, as PostgREST returns them.
 */

// ── Enums (CHECK constraints) ───────────────────────────────

export const HULC_ROLES = [
  "national_admin",
  "captain",
  "core_team",
  "host",
  "follow_up_helper",
  "member",
] as const;
export type HulcRole = (typeof HULC_ROLES)[number];

export const HULC_SCOPE_TYPES = ["national", "region", "campus"] as const;
export type HulcScopeType = (typeof HULC_SCOPE_TYPES)[number];

export const HULC_CAMPUS_KINDS = ["university", "community", "high_school"] as const;
export type HulcCampusKind = (typeof HULC_CAMPUS_KINDS)[number];

export const HULC_CAMPUS_STATUSES = [
  "scouting",
  "catalysts_found",
  "planted",
  "established",
  "paused",
] as const;
export type HulcCampusStatus = (typeof HULC_CAMPUS_STATUSES)[number];

export const HULC_STAGES = ["new", "assigned", "contacted", "met_up", "connected", "rooted"] as const;
export type HulcStage = (typeof HULC_STAGES)[number];

export const HULC_SIDE_STATES = [
  "meetup_needed",
  "unreachable",
  "not_now",
  "moved",
  "already_rooted",
  "opted_out",
] as const;
export type HulcSideState = (typeof HULC_SIDE_STATES)[number];

export const HULC_INBOX_SCOPES = ["campus", "region", "national"] as const;
export type HulcInboxScope = (typeof HULC_INBOX_SCOPES)[number];

export const HULC_CAPTURE_SOURCES = ["connect_card", "host_added", "after_the_night"] as const;
export type HulcCaptureSource = (typeof HULC_CAPTURE_SOURCES)[number];

export const HULC_RESPONSES = [
  "gave_life",
  "recommitted",
  "healed",
  "wants_to_join",
  "need_prayer",
  "just_visiting",
] as const;
export type HulcResponse = (typeof HULC_RESPONSES)[number];

export const HULC_NIGHT_STATUSES = ["scheduled", "open", "ended", "closed"] as const;
export type HulcNightStatus = (typeof HULC_NIGHT_STATUSES)[number];

/** Live counters on the host screen. in_room is not part of the gap check. */
export const HULC_COUNT_KINDS = ["in_room", "gave_life", "recommitted", "healed", "need_prayer"] as const;
export type HulcCountKind = (typeof HULC_COUNT_KINDS)[number];

/** Kinds compared at close-night (counted vs added). */
export const HULC_GAP_KINDS = ["gave_life", "recommitted", "healed", "need_prayer"] as const;
export type HulcGapKind = (typeof HULC_GAP_KINDS)[number];

export const HULC_GAP_REASONS = ["left_before_details", "declined_number", "counted_by_mistake"] as const;
export type HulcGapReason = (typeof HULC_GAP_REASONS)[number];

export const HULC_CONTACT_CHANNELS = ["whatsapp", "call", "sms", "in_person", "other"] as const;
export type HulcContactChannel = (typeof HULC_CONTACT_CHANNELS)[number];

export const HULC_ACCESS_ACTIONS = ["view_person", "view_private", "view_contact", "export"] as const;
export type HulcAccessAction = (typeof HULC_ACCESS_ACTIONS)[number];

export const HULC_TIMELINE_KINDS = [
  "captured",
  "stage_changed",
  "side_state_changed",
  "owner_changed",
  "next_step_changed",
  "contact_logged",
  "opt_out_reversed",
  "out_of_scope_capture",
  "reconnect_requested",
  "reconnect_confirmed",
  "held_answers_attached",
] as const;
export type HulcTimelineKind = (typeof HULC_TIMELINE_KINDS)[number];

export const HULC_GUARDIAN_RELATIONSHIPS = ["parent", "guardian", "other"] as const;
export type HulcGuardianRelationship = (typeof HULC_GUARDIAN_RELATIONSHIPS)[number];

/**
 * hulc_person_access() result. null = no access.
 * 'host' is NOT a table-read level: it only unlocks hulc_host_night_people()
 * and hulc_night_capture_counts() (host-level fields, decision D2).
 */
export type HulcPersonAccess = "full" | "inbox" | "host" | null;

/** public.hulc_core_team_cap(). Captains, national admins and FFSA admins have no cap. */
export const HULC_CORE_TEAM_CAP = 5;

/** Department slug the HULC service lives under (do not rename). */
export const HULC_DEPARTMENT_SLUG = "hulk";

// ── Error codes raised by triggers and RPCs ─────────────────

export const HULC_DB_ERROR_CODES = {
  HU001: "owner_at_cap",
  HU002: "owner_not_eligible",
  HU003: "night_has_gaps",
  HU004: "night_closed",
  HU005: "minor_field_not_allowed",
  HU006: "guardian_only_for_minor",
  HU008: "append_only",
  HU009: "person_not_contactable",
  "42501": "forbidden",
  P0002: "not_found",
  "22023": "invalid_input",
  "23505": "duplicate",
  "23514": "check_violation",
} as const;
export type HulcDbErrorSqlstate = keyof typeof HULC_DB_ERROR_CODES;
export type HulcDbErrorCode = (typeof HULC_DB_ERROR_CODES)[HulcDbErrorSqlstate];

// ── Rows (479) ──────────────────────────────────────────────

export type HulcRegionRow = {
  id: string;
  slug: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type HulcCampusRow = {
  id: string;
  region_id: string;
  slug: string;
  name: string;
  kind: HulcCampusKind;
  status: HulcCampusStatus;
  city: string | null;
  colour: string | null;
  logo_url: string | null;
  first_owner_hours: number;
  first_message_hours: number;
  stuck_days: number;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type HulcRoleRow = {
  id: string;
  user_id: string;
  role: HulcRole;
  scope_type: HulcScopeType;
  /** Set only when scope_type = 'region'. */
  region_id: string | null;
  /** Set only when scope_type = 'campus'. */
  campus_id: string | null;
  granted_by: string | null;
  granted_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
};

/** hulc_invite_grant result: the grant row plus whether this call created it. */
export type HulcInviteGrantRow = HulcRoleRow & { created: boolean };

// ── Rows (480) ──────────────────────────────────────────────

export type HulcNightTypeRow = {
  id: string;
  slug: string;
  name: string;
  counts_responses: boolean;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type HulcNightRow = {
  id: string;
  campus_id: string;
  night_type_id: string;
  title: string | null;
  location: string | null;
  starts_at: string;
  status: HulcNightStatus;
  ended_at: string | null;
  closed_at: string | null;
  closed_by: string | null;
  event_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type HulcNightHostRow = {
  night_id: string;
  user_id: string;
  added_by: string | null;
  created_at: string;
};

export type HulcNightCountRow = {
  night_id: string;
  kind: HulcCountKind;
  value: number;
  updated_by: string | null;
  updated_at: string;
};

export type HulcNightGapRow = {
  id: string;
  night_id: string;
  kind: HulcGapKind;
  reason: HulcGapReason;
  quantity: number;
  note: string | null;
  explained_by: string | null;
  created_at: string;
};

/** Service role only. Never select this with a user session. */
export type HulcCountChangesRow = {
  night_id: string;
  kind: HulcCountKind;
  idempotency_key: string;
  delta: number;
  result: number;
  created_at: string;
};

export type HulcConfidentialityAcceptanceRow = {
  user_id: string;
  version: string;
  accepted_at: string;
};

export type HulcDisplayName = {
  user_id: string;
  display_name: string | null;
};

export type HulcConnectLinkRow = {
  id: string;
  token: string;
  campus_id: string;
  night_id: string | null;
  created_by: string | null;
  created_at: string;
  revoked_at: string | null;
};

// ── Rows (481) ──────────────────────────────────────────────

export type HulcConsentTextRow = {
  id: string;
  version: number;
  locale: "en" | "af";
  body: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
};

/** No phone, email, faith response or prayer need on this row. */
export type HulcPersonRow = {
  id: string;
  campus_id: string | null;
  /** Follows campus_id (trigger) when a campus is set. */
  region_id: string | null;
  inbox_scope: HulcInboxScope;
  first_name: string;
  last_name: string | null;
  is_minor: boolean;
  school_name: string | null;
  year_of_study: number | null;
  residence: string | null;
  home_church: string | null;
  new_place: string | null;
  stage: HulcStage;
  side_state: HulcSideState | null;
  owner_user_id: string | null;
  /** Trigger-maintained. */
  owner_assigned_at: string | null;
  no_contact: boolean;
  next_step: string | null;
  next_step_at: string | null;
  /** Trigger-maintained from side_state = 'opted_out'. */
  opted_out_at: string | null;
  merged_into: string | null;
  /** FFSA CRM contacts.id created at capture. Always null for minors. */
  contact_id: string | null;
  first_source: HulcCaptureSource;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Readable with 'full' access only. */
export type HulcPersonContactRow = {
  person_id: string;
  /** E.164 (+27...). Unique unless shared_phone. Always null for minors. */
  whatsapp_e164: string | null;
  /** Lower-case. Always null for minors. */
  email: string | null;
  shared_phone: boolean;
  /** Under-18s only. */
  guardian_name: string | null;
  guardian_whatsapp_e164: string | null;
  guardian_relationship: HulcGuardianRelationship | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

export type HulcCaptureRow = {
  id: string;
  /** Null on an out-of-scope match (D4). */
  person_id: string | null;
  night_id: string | null;
  campus_id: string | null;
  source: HulcCaptureSource;
  idempotency_key: string | null;
  consent_given: boolean;
  consent_text_id: string | null;
  consent_wording: string | null;
  captured_by: string | null;
  /** Name the host typed. Required when person_id is null. */
  submitted_first_name: string | null;
  /** Typed last name on a match; does not overwrite the person. */
  submitted_last_name: string | null;
  /** Typed email on a match; does not overwrite the person. */
  submitted_email: string | null;
  /** Host-attested consent (provisional). True only for host_added. Never implies consent_given. */
  consent_attested_by_host: boolean;
  /** FK to users. Required when consent_attested_by_host is true. */
  attested_by: string | null;
  /** Internal link to the matched person on an out-of-scope capture. Never returned to a host. */
  matched_person_id: string | null;
  created_at: string;
};

/** Internal (483, R9). Private side table hulc_capture_number_keys holds md5(typed number) for host-level counts. No RPC returns it; client roles have no access. TODO: switch to HMAC with a server-side secret later. Not part of HulcCaptureRow. */

/** Held "wants to reconnect" row. Captains / national admins in scope, or FFSA admin, only. Provisional, pending Jack. */
export type HulcReconnectRequestRow = {
  id: string;
  person_id: string;
  capture_id: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
};

/** Answers held off the person's record (out-of-scope matches, or an opted-out consented card). Full access only (D4, provisional). */
export type HulcHeldAnswersRow = {
  id: string;
  capture_id: string;
  person_id: string;
  responses: HulcResponse[];
  prayer_need: string | null;
  submitted_first_name: string;
  created_at: string;
  applied_at: string | null;
  applied_by: string | null;
  /** Open reconnect request this held row is linked to (nit 2). Null until a request is filed, or after the request is dropped. */
  request_id: string | null;
};

export type HulcPersonResponseRow = {
  id: string;
  capture_id: string;
  /** Trigger copies person_id and night_id from the capture. On an out-of-scope capture (person_id NULL), person_id is the followed matched person so held answers can be attached without revealing the person on the capture. */
  person_id: string;
  night_id: string | null;
  response: HulcResponse;
  created_at: string;
};

/** Prayer needs. Readable with 'full' access only. */
export type HulcPersonPrivateRow = {
  id: string;
  person_id: string;
  capture_id: string | null;
  kind: "prayer_need";
  body: string;
  created_by: string | null;
  created_at: string;
};

export type HulcTimelineRow = {
  id: number;
  person_id: string;
  kind: HulcTimelineKind;
  from_value: string | null;
  to_value: string | null;
  night_id: string | null;
  actor_user_id: string | null;
  created_at: string;
};

export type HulcContactLogRow = {
  id: string;
  person_id: string;
  channel: HulcContactChannel;
  note: string | null;
  actor_user_id: string | null;
  created_at: string;
};

export type HulcAccessLogRow = {
  id: number;
  person_id: string | null;
  actor_user_id: string | null;
  action: HulcAccessAction;
  created_at: string;
};

// ── RPCs (479–484) ──────────────────────────────────────────

export type HulcRpcs = {
  hulc_caller_has_role: { args: { p_roles?: HulcRole[] | null }; returns: boolean };
  hulc_role_covers: {
    args: { p_campus_id: string | null; p_region_id?: string | null; p_roles?: HulcRole[] | null };
    returns: boolean;
  };
  hulc_core_team_cap: { args: Record<string, never>; returns: number };
  hulc_caller_hosts_night: { args: { p_night_id: string }; returns: boolean };
  hulc_can_see_night: { args: { p_night_id: string }; returns: boolean };
  hulc_can_run_night: { args: { p_night_id: string }; returns: boolean };
  hulc_person_access: { args: { p_person_id: string }; returns: HulcPersonAccess };
  hulc_can_see_person: { args: { p_person_id: string }; returns: boolean };
  hulc_can_see_private: { args: { p_person_id: string }; returns: boolean };
  hulc_can_see_capture: { args: { p_person_id: string; p_night_id: string | null }; returns: boolean };
  hulc_assign_owner: { args: { p_person_id: string; p_owner_user_id: string | null }; returns: HulcPersonRow };
  hulc_set_stage: {
    /**
     * p_side_state: omitted / null = keep the current side state;
     * 'clear' = clear it. An opted-out person is locked (22023
     * opt_out_locked): use hulc_reverse_opt_out.
     */
    args: { p_person_id: string; p_stage: HulcStage; p_side_state?: HulcSideState | "clear" | null };
    returns: HulcPersonRow;
  };
  hulc_set_next_step: {
    args: { p_person_id: string; p_next_step: string | null; p_next_step_at?: string | null };
    returns: HulcPersonRow;
  };
  hulc_log_contact: {
    args: { p_person_id: string; p_channel: HulcContactChannel; p_note?: string | null; p_mark_contacted?: boolean };
    returns: string;
  };
  hulc_log_access: { args: { p_person_id: string | null; p_action: HulcAccessAction }; returns: null };
  hulc_owner_load: {
    args: { p_campus_id: string };
    returns: { user_id: string; roles: HulcRole[]; active_count: number; cap: number | null; at_cap: boolean }[];
  };
  hulc_set_count: { args: { p_night_id: string; p_kind: HulcCountKind; p_value: number }; returns: number };
  hulc_night_gap_status: {
    args: { p_night_id: string };
    returns: { kind: HulcGapKind; counted: number; added: number; explained: number; missing: number }[];
  };
  hulc_explain_gap: {
    args: { p_night_id: string; p_kind: HulcGapKind; p_reason: HulcGapReason; p_quantity?: number; p_note?: string | null };
    returns: string;
  };
  hulc_bump_count: {
    /** Atomic add, floor 0, ceiling 100000. 1 <= |delta| <= 1000. Not idempotent (use hulc_set_count to replay). */
    args: { p_night_id: string; p_kind: HulcCountKind; p_delta: number };
    returns: number;
  };
  hulc_capture: { args: { p: HulcCaptureInput }; returns: HulcCaptureResult[] };
  hulc_lookup_whatsapp: {
    args: { p_whatsapp_e164: string; p_night_id?: string | null; p_campus_id?: string | null };
    returns: HulcLookupWhatsappResult[];
  };
  hulc_night_capture_counts: {
    args: { p_night_id: string };
    returns: { people_added: number; connect_card: number; host_added: number; after_the_night: number }[];
  };
  hulc_host_night_people: { args: { p_night_id: string }; returns: HulcHostPerson[] };
  /** PROVISIONAL, pending Jack (D1). */
  hulc_reverse_opt_out: { args: { p_person_id: string; p_reason: string }; returns: HulcPersonRow };
  /**
   * PROVISIONAL, pending Jack. Confirm one reconnect request by request id
   * (not person id): one open request per person; later consented cards
   * link their held answers to it. Captains, national admins and FFSA
   * admins only; unauthorised callers get P0002.
   */
  hulc_confirm_reconnect: { args: { p_request_id: string; p_reason: string }; returns: HulcPersonRow };
  /**
   * PROVISIONAL, pending Jack. Attach held answers from an out-of-scope
   * capture that is not an open reconnect. Captains, national admins
   * and FFSA admins only (not core-team owners). Does not set
   * capture.person_id. Unauthorised callers get P0002.
   */
  hulc_attach_held_capture: { args: { p_capture_id: string; p_reason: string }; returns: HulcPersonRow };
  /**
   * PROVISIONAL, pending Jack (D4b). Night-campus captain / national admin
   * in scope / FFSA admin. Typed name + held answers; no person link.
   */
  hulc_night_held_captures: {
    args: { p_night_id: string };
    returns: HulcNightHeldCapture[];
  };
  /**
   * people_added matches hulc_night_capture_counts: distinct people
   * including the matched person on an out-of-scope capture. Host-level
   * callers see with_owner = 0 and waiting_for_owner = people_added;
   * captains and admins see the real split.
   */
  hulc_close_night: {
    args: { p_night_id: string };
    returns: {
      night_id: string;
      closed_at: string;
      people_added: number;
      with_owner: number;
      waiting_for_owner: number;
    }[];
  };
  /** PROVISIONAL, pending Jack (484). Repeat key returns the stored result. */
  hulc_add_count: {
    args: { p_night_id: string; p_kind: HulcCountKind; p_delta: number; p_idempotency_key: string };
    returns: number;
  };
  /**
   * PROVISIONAL, pending Jack (484). Idempotent; keeps the original
   * accepted_at. Only hulc_current_agreement_version() is accepted
   * (22023 for anything else).
   */
  hulc_accept_agreement: { args: { p_version: string }; returns: HulcConfidentialityAcceptanceRow };
  /**
   * PROVISIONAL, pending Jack (484). display_name only, and only for
   * requested ids the caller has a HULC reason to see. Null input → 0 rows.
   */
  hulc_display_names: { args: { p_user_ids: string[] | null }; returns: HulcDisplayName[] };
  /**
   * PROVISIONAL, pending Jack (484). Create the live night link, or rotate
   * it. rotate = true needs a captain / national admin covering the night's
   * campus or an FFSA admin (42501). A closed night is HU004. The night row
   * is locked, so concurrent first calls return one link (no 23505).
   */
  hulc_ensure_night_link: {
    args: { p_night_id: string; p_rotate?: boolean };
    returns: HulcConnectLinkRow;
  };
  /**
   * PROVISIONAL, pending Jack (484). Service role only. One transaction,
   * serialised per lower-cased email. Inserts the public.users row (id,
   * email) if missing, returns an existing LIVE grant with created=false,
   * else inserts the hulc_roles row (and hulc_night_hosts for host + night).
   * 22023 on bad input, including when a public.users row already
   * exists for p_user_id with a non-NULL email that is not
   * lower(trim(p_email)). Replaces hulc_lock_invite (dropped).
   */
  hulc_invite_grant: {
    args: {
      p_email: string;
      p_user_id: string;
      p_role: HulcRole;
      p_campus_id: string | null;
      p_region_id: string | null;
      p_night_id: string | null;
      p_expires_at: string | null;
      p_granted_by: string | null;
      p_note: string | null;
    };
    returns: HulcInviteGrantRow[];
  };
  /**
   * PROVISIONAL, pending Jack (484 / R9). Service role only. Deletes the
   * public.users row only if an invite created it and the user has NO
   * hulc_roles row at all. Never touches auth.users. Delete the auth user
   * yourself only when status is "deleted" or "none". If status is
   * "kept_referenced", "kept_not_invite" or "has_roles", keep the auth user.
   */
  hulc_invite_rollback: {
    args: { p_user_id: string; p_email: string };
    returns: {
      users_row_deleted: boolean;
      has_roles: boolean;
      status:
        | "deleted"
        | "none"
        | "kept_not_invite"
        | "kept_referenced"
        | "has_roles";
    }[];
  };
  /**
   * PROVISIONAL, pending Jack (484). The one place the current agreement
   * version lives. hulc_accept_agreement accepts only this value (22023
   * otherwise). Bump by a new migration that CREATE OR REPLACEs it.
   */
  hulc_current_agreement_version: { args: Record<string, never>; returns: string };
  /**
   * PROVISIONAL, pending Jack (484). Service role only. Exact
   * case-insensitive match on auth.users. Returns id and the
   * app_metadata.hulc_invite marker (#845) only.
   */
  hulc_find_auth_user_by_email: {
    args: { p_email: string };
    returns: { id: string; hulc_invite: boolean }[];
  };
};

// ── 483: capture, host-level reads ─────────────────────────

/**
 * hulc_capture(p jsonb) input. SERVICE ROLE ONLY. Unknown keys are ignored.
 * campus comes from the night when night_id is set (a different campus_id
 * is 22023). A closed night refuses connect_card / host_added (HU004);
 * after_the_night is still accepted. Minors: guardian_* only, no
 * whatsapp_e164 / email / responses / prayer_need (HU005); adults: no
 * guardian_* (HU006). Consent is optional for everyone (consent_given
 * true needs consent_wording or a known consent_text_id). idempotency_key
 * is required. Host attestation (consent_attested_by_host) is host_added
 * only and never counts as consent_given. National admins covering the
 * campus and FFSA admin / super_admin may attest without being a live
 * host or captain; attested_by must still be the caller or captured_by.
 * Under-18s cannot be attested (HU005, D7).
 * Out-of-scope matches (D4, provisional): person_id and owner_user_id
 * come back null, the capture stays on the night, answers are held.
 */
export type HulcCaptureInput = {
  /** Required. [A-Za-z0-9_-]{16,100}. Missing or bad format → 22023. */
  idempotency_key: string;
  source: HulcCaptureSource;
  night_id?: string;
  campus_id?: string;
  region_id?: string;
  inbox_scope?: HulcInboxScope;
  first_name: string;
  last_name?: string;
  is_minor?: boolean;
  school_name?: string;
  year_of_study?: number;
  residence?: string;
  home_church?: string;
  new_place?: string;
  no_contact?: boolean;
  whatsapp_e164?: string;
  email?: string;
  shared_phone?: boolean;
  guardian_name?: string;
  guardian_whatsapp_e164?: string;
  guardian_relationship?: HulcGuardianRelationship;
  /** True only when the person ticks consent themselves. Host attestation never sets this. */
  consent_given?: boolean;
  consent_text_id?: string;
  consent_wording?: string;
  /**
   * Host-attested consent (provisional, pending Jack). Allowed only for
   * source=host_added with a night_id — not after_the_night or connect_card.
   * attested_by must be the caller or captured_by, and a live host,
   * a captain, a national admin covering the campus, or an FFSA
   * admin / super_admin (22023 / 42501 otherwise). Under-18s are
   * refused (HU005, D7). Provisional, pending Jack.
   */
  consent_attested_by_host?: boolean;
  attested_by?: string;
  captured_by?: string;
  /** CRM contacts.id Backend already created (adults only; filled on a matched person only if empty). */
  contact_id?: string;
  responses?: HulcResponse[];
  prayer_need?: string;
  /**
   * Accepted and ignored. Lead's D4 superseded the 'no_night' placement:
   * an out-of-scope match always stays on the night with person_id null.
   */
  match_other_campus?: "no_night" | string;
  /**
   * Accepted and ignored (a no-op). Lead withdrew automatic reopen: a
   * public resubmit does not prove ownership. Kept so Backend may still
   * send it without error. A consented connect_card on an opted-out
   * person files a reconnect request instead (reconnect_requested).
   * PROVISIONAL, pending Jack.
   */
  self_consent_reopen?: boolean;
};

export type HulcCaptureOutcome = "created" | "matched" | "already_saved";

/**
 * Service-role return from hulc_capture. Do not relay outcome, person_id,
 * owner_user_id, contact_id, out_of_scope_match or reconnect_requested
 * on any host path (D6, provisional, pending Jack) — the public card,
 * host-added, and after-the-night included. Those fields would reveal
 * whether the number was new, matched, opted-out or out-of-scope. When
 * a host jwt is set, the database already redacts them to created/nulls.
 * Backend may use the full row on captain / follow-up paths only.
 */
export type HulcCaptureResult = {
  /** Null when out_of_scope_match is true (D4). */
  person_id: string | null;
  outcome: HulcCaptureOutcome;
  owner_user_id: string | null;
  /** Additive to the agreed (person_id, outcome, owner_user_id). */
  capture_id: string;
  contact_id: string | null;
  out_of_scope_match: boolean;
  reconnect_requested: boolean;
};

/** D4b (provisional). Typed fields + held answers; no person link. */
export type HulcNightHeldCapture = {
  capture_id: string;
  night_id: string;
  source: HulcCaptureSource;
  captured_at: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  responses: HulcResponse[];
  prayer_need: string | null;
  applied_at: string | null;
};

/**
 * Host-level fields (D2 / D5 / MF1 addendum, provisional; Data's call,
 * for Review and Jack): one row per capture, the only newcomer data a
 * host sees. capture_id is the key. person_id and stage are always null.
 * first_name is "Card guest" for every self-submitted connect_card /
 * after_the_night card (whatever the age); a host_added row shows the
 * typed name. Opted-out, minor, merged and out-of-scope captures are
 * included so the list length equals the counts RPC. No last name,
 * next_step, contact_id, school, residence, home church, phone,
 * responses, held answers, match outcome or owner.
 */
export type HulcHostPerson = {
  /** Always null (MF1 addendum). Key the row by capture_id. */
  person_id: string | null;
  capture_id: string;
  /** "Card guest" for a self-submitted card; the typed name for host_added. */
  first_name: string;
  campus_id: string | null;
  night_id: string;
  stage: HulcStage | null;
  source: HulcCaptureSource;
  captured_at: string;
};

export type HulcLookupWhatsappResult = {
  person_id: string | null;
  owner_user_id: string | null;
  campus_id: string | null;
  out_of_scope_match: boolean;
};

