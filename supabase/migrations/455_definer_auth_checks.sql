-- ============================================================
-- FFSA Hub — Migration 455: Auth checks on five high-risk
-- SECURITY DEFINER writers
-- ============================================================
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor, after 451–454. It replaces five function
-- bodies and re-asserts their post-452 EXECUTE grants; it
-- does not change other grants or default privileges.
--
-- Numbered 455, stacked on fix/definer-hardening-followups-v2
-- (hotfix 454 at c0f03a1d, plus 453 cherry-picked from
-- 543e08ad). 454 is the outreach budget-line sync DEFINER
-- hotfix and is frozen. 438–443 are reserved for Operations;
-- 445–450 are reserved for Gideon's Legal 370–375 renumber.
-- 451 and 452 are on main (#782) and were applied to prod at
-- 14:42 SAST on 30 Nov 2026. 453 is not on main. No 455 file
-- on origin/main or the frozen hotfix, checked 30 Nov 2026.
--
-- For each function: if auth.uid() is null, allow only the
-- service_role or the owner (SQL editor), using the same
-- role check as venue_bookings_clash_guard in 403 (JWT
-- claims alone never qualify). Otherwise require the same
-- permission helper the table RLS or route already uses.
--
--   delete_outreach_team          is_outreach_staff_editor()
--                                 (already in the body; teams
--                                 delete route uses the same
--                                 canManageOutreachTeams gate)
--   set_outreach_team_size        can_edit_outreach_budget()
--                                 (already in the body; same
--                                 helper as budget-line RLS)
--   transfer_outreach_ownership   is_outreach_owner() OR
--                                 is_outreach_staff_editor()
--                                 (already in the body)
--   seed_default_reference_questions
--                                 has_schools_access(program_id)
--                                 (reference_questions insert
--                                 RLS; has_permission_for also
--                                 honours unscoped schools.manage,
--                                 which is the create-program
--                                 route's canCreateProgram path)
--   ensure_household              p_user_id = auth.uid(), or
--                                 is_admin() (households RLS
--                                 "Admins manage households").
--                                 App routes always pass the
--                                 session user's id.
--
-- public.sync_outreach_team_budget is not changed here. The
-- 454 hotfix already made outreach_budget_lines_changed()
-- SECURITY DEFINER and revoked session EXECUTE on sync, so
-- an auth check in the sync body is not needed.
--
-- The four service_role-only writers from 452 need no body
-- change: _library_cascade_link, auto_link_library_records_for_user,
-- link_household_on_signup, org_end_due_ministries.
--
-- CREATE OR REPLACE keeps the existing ACL; each function is
-- then re-granted EXECUTE to service_role, authenticated
-- (the post-452 prod ACL order) and revoked from PUBLIC/anon.
--
-- Idempotent. Safe to run twice. One transaction.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.delete_outreach_team(p_team uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_blockers jsonb;
BEGIN
  -- Service-role and owner (SQL editor) may call with no signed-in user.
  -- JWT claims alone never qualify: an anon/authenticated session that
  -- spoofs them still runs as anon/authenticated.
  -- Same pattern as public.venue_bookings_clash_guard() in migration 403.
  IF auth.uid() IS NULL THEN
    IF NOT (
      auth.role() IS DISTINCT FROM 'anon'
      AND auth.role() IS DISTINCT FROM 'authenticated'
      AND (
        NULLIF(pg_catalog.current_setting('role', true), '') = 'service_role'
        OR (
          session_user IN ('postgres', 'supabase_admin')
          AND COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none')
            IN ('none', 'postgres', 'supabase_admin')
        )
      )
    ) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT public.is_outreach_staff_editor() THEN
    RAISE EXCEPTION 'Only admins and finance staff can delete an outreach team'
      USING ERRCODE = '42501';
  END IF;
  -- Lock the row so nothing is added between the check and the delete.
  PERFORM 1 FROM public.outreach_teams WHERE id = p_team FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Outreach team not found' USING ERRCODE = 'P0002';
  END IF;

  v_blockers := public.outreach_team_delete_blockers(p_team);
  IF v_blockers <> '{}'::jsonb THEN
    RAISE EXCEPTION 'This team has linked records, so it can only be archived: %', v_blockers
      USING ERRCODE = '23503';
  END IF;

  DELETE FROM public.outreach_teams WHERE id = p_team;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_outreach_team_size(p_team uuid, p_size integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Service-role and owner (SQL editor) may call with no signed-in user.
  -- JWT claims alone never qualify. Same pattern as venue_bookings_clash_guard (403).
  IF auth.uid() IS NULL THEN
    IF NOT (
      auth.role() IS DISTINCT FROM 'anon'
      AND auth.role() IS DISTINCT FROM 'authenticated'
      AND (
        NULLIF(pg_catalog.current_setting('role', true), '') = 'service_role'
        OR (
          session_user IN ('postgres', 'supabase_admin')
          AND COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none')
            IN ('none', 'postgres', 'supabase_admin')
        )
      )
    ) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT public.can_edit_outreach_budget(p_team) THEN
    RAISE EXCEPTION 'Not allowed to edit this team''s budget' USING ERRCODE = '42501';
  END IF;
  IF p_size IS NULL OR p_size < 0 OR p_size > 1000 THEN
    RAISE EXCEPTION 'Team size must be between 0 and 1000' USING ERRCODE = '22023';
  END IF;
  UPDATE public.outreach_teams SET people_count = p_size, updated_at = now() WHERE id = p_team;
END;
$function$;

CREATE OR REPLACE FUNCTION public.transfer_outreach_ownership(p_team uuid, p_member_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Service-role and owner (SQL editor) may call with no signed-in user.
  -- JWT claims alone never qualify. Same pattern as venue_bookings_clash_guard (403).
  IF auth.uid() IS NULL THEN
    IF NOT (
      auth.role() IS DISTINCT FROM 'anon'
      AND auth.role() IS DISTINCT FROM 'authenticated'
      AND (
        NULLIF(pg_catalog.current_setting('role', true), '') = 'service_role'
        OR (
          session_user IN ('postgres', 'supabase_admin')
          AND COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none')
            IN ('none', 'postgres', 'supabase_admin')
        )
      )
    ) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT (public.is_outreach_owner(p_team) OR public.is_outreach_staff_editor()) THEN
    RAISE EXCEPTION 'Only the owner or finance staff can hand over this outreach' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.outreach_team_members WHERE id = p_member_id AND team_id = p_team
  ) THEN
    RAISE EXCEPTION 'That person is not on this team' USING ERRCODE = '22023';
  END IF;

  UPDATE public.outreach_team_members
  SET role = 'co_leader'
  WHERE team_id = p_team AND role = 'owner' AND id <> p_member_id;

  UPDATE public.outreach_team_members SET role = 'owner' WHERE id = p_member_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.seed_default_reference_questions(p_program_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_existing integer;
  v_rating_opts jsonb := '["Excellent","Good","Fair","Poor"]'::jsonb;
  v_traits text[] := ARRAY[
    'Teachability',
    'Accountability',
    'Adaptability / Flexibility',
    'Concern for others',
    'Initiative',
    'Servanthood',
    'Self-discipline',
    'Personal Devotions',
    'Desire for Growth',
    'Emotional Stability',
    'Self-Image',
    'Response to Pressure',
    'Reliability & Faithfulness',
    'Financial Responsibility',
    'Vulnerability',
    'Integrity',
    'Purity',
    'Personal Appearance',
    'Physical Health',
    'Mental Health',
    'Organizational Abilities'
  ];
  v_trait text;
  v_sort integer := 0;
BEGIN
  -- Service-role and owner (SQL editor) may call with no signed-in user.
  -- JWT claims alone never qualify. Same pattern as venue_bookings_clash_guard (403).
  -- Session callers must have schools access to this program (reference_questions
  -- insert RLS: has_schools_access(program_id); the create-program route uses
  -- unscoped schools access, which has_permission_for honours).
  IF auth.uid() IS NULL THEN
    IF NOT (
      auth.role() IS DISTINCT FROM 'anon'
      AND auth.role() IS DISTINCT FROM 'authenticated'
      AND (
        NULLIF(pg_catalog.current_setting('role', true), '') = 'service_role'
        OR (
          session_user IN ('postgres', 'supabase_admin')
          AND COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none')
            IN ('none', 'postgres', 'supabase_admin')
        )
      )
    ) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT public.has_schools_access(p_program_id) THEN
    RAISE EXCEPTION 'Not allowed to manage reference questions for this program' USING ERRCODE = '42501';
  END IF;
  SELECT COUNT(*) INTO v_existing
    FROM public.reference_questions
    WHERE program_id = p_program_id;

  IF v_existing > 0 THEN
    RETURN;
  END IF;

  -- ── Section 1: Basic Information ──
  INSERT INTO public.reference_questions
    (program_id, sort_order, label, description, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Basic Information',
    'Tell us about your relationship with the applicant.',
    'section_header', false, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort, 'WhatsApp number', 'phone', false, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort, 'What is your relationship to the applicant?', 'short_answer', true, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort, 'How long have you known the applicant?', 'short_answer', true, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'In what context have you been part of their growth or discipleship?',
    'long_answer', true, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  -- ── Section 2: Character Assessment ──
  INSERT INTO public.reference_questions
    (program_id, sort_order, label, description, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Character Assessment',
    'Rate the applicant on each of the following traits.',
    'section_header', false, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  FOREACH v_trait IN ARRAY v_traits LOOP
    INSERT INTO public.reference_questions
      (program_id, sort_order, label, type, is_required, options)
    VALUES (
      p_program_id, v_sort, v_trait, 'multiple_choice', true, v_rating_opts
    );
    v_sort := v_sort + 1;
  END LOOP;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Additional comments on the applicant''s character',
    'long_answer', false, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  -- ── Section 3: Christian Life & Recommendation ──
  INSERT INTO public.reference_questions
    (program_id, sort_order, label, description, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Christian Life & Recommendation',
    NULL,
    'section_header', false, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'How would you describe the applicant''s Christian walk?',
    'multiple_choice', true,
    '["Mature","Contagious","Genuine and Growing","Over-emotional","Superficial"]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Please share why you described their walk this way.',
    'long_answer', true, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'What are the applicant''s strengths and weaknesses?',
    'long_answer', true, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Is the applicant actively seeking growth?',
    'long_answer', true, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'In which areas of ministry or missions do you see them thriving?',
    'long_answer', true, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Would you recommend the applicant for this school?',
    'multiple_choice', true,
    '["Yes","Yes, with reservations","No"]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Please explain your recommendation.',
    'long_answer', false, '[]'::jsonb
  );
  v_sort := v_sort + 1;

  INSERT INTO public.reference_questions
    (program_id, sort_order, label, type, is_required, options)
  VALUES (
    p_program_id, v_sort,
    'Any other comments?',
    'long_answer', false, '[]'::jsonb
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_household(p_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_household_id uuid;
BEGIN
  -- Service-role and owner (SQL editor) may call with no signed-in user.
  -- JWT claims alone never qualify. Same pattern as venue_bookings_clash_guard (403).
  -- A signed-in user may only create a household for themselves, unless they
  -- are an admin (households RLS: "Admins manage households" uses is_admin()).
  IF auth.uid() IS NULL THEN
    IF NOT (
      auth.role() IS DISTINCT FROM 'anon'
      AND auth.role() IS DISTINCT FROM 'authenticated'
      AND (
        NULLIF(pg_catalog.current_setting('role', true), '') = 'service_role'
        OR (
          session_user IN ('postgres', 'supabase_admin')
          AND COALESCE(NULLIF(pg_catalog.current_setting('role', true), ''), 'none')
            IN ('none', 'postgres', 'supabase_admin')
        )
      )
    ) THEN
      RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF auth.uid() IS DISTINCT FROM p_user_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'You can only create a household for yourself' USING ERRCODE = '42501';
  END IF;

  SELECT household_id INTO v_household_id
  FROM public.users WHERE id = p_user_id FOR UPDATE;

  IF v_household_id IS NOT NULL THEN
    RETURN v_household_id;
  END IF;

  INSERT INTO public.households (created_by) VALUES (p_user_id)
  RETURNING id INTO v_household_id;

  UPDATE public.users SET household_id = v_household_id WHERE id = p_user_id;
  RETURN v_household_id;
END;
$function$;


-- Re-assert post-452 grants (CREATE OR REPLACE keeps ACLs; this
-- makes the intended grant set explicit and idempotent).
REVOKE ALL ON FUNCTION public.delete_outreach_team(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_outreach_team(uuid) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.set_outreach_team_size(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_outreach_team_size(uuid, integer) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.transfer_outreach_ownership(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_outreach_ownership(uuid, uuid) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.seed_default_reference_questions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seed_default_reference_questions(uuid) TO service_role, authenticated;

REVOKE ALL ON FUNCTION public.ensure_household(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_household(uuid) TO service_role, authenticated;

COMMIT;
