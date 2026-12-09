-- Undo migration 455 (auth checks on five high-risk SECURITY
-- DEFINER writers). Restores the production function bodies as
-- recorded on 30 Nov 2026 (Africa/Johannesburg) after 451 and
-- 452 were applied, from pg_get_functiondef, and re-asserts
-- the post-452 EXECUTE grants:
--
--   {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}
--
-- for each of:
--   public.delete_outreach_team(uuid)
--   public.set_outreach_team_size(uuid, integer)
--   public.transfer_outreach_ownership(uuid, uuid)
--   public.seed_default_reference_questions(uuid)
--   public.ensure_household(uuid)
--
-- Run on prod only with Jack's explicit OK.
-- Idempotent. Missing functions are skipped with NOTICE. Safe
-- to run twice.

BEGIN;

DO $rollback$
BEGIN
  IF to_regprocedure('public.delete_outreach_team(uuid)') IS NULL THEN
    RAISE NOTICE '455 rollback skipped missing function public.delete_outreach_team(uuid)';
  ELSE
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.delete_outreach_team(p_team uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_blockers jsonb;
BEGIN
  IF NOT public.is_outreach_staff_editor() THEN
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
$fn$;
    EXECUTE 'REVOKE ALL ON FUNCTION public.delete_outreach_team(uuid) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.delete_outreach_team(uuid) TO service_role, authenticated';
  END IF;
END
$rollback$;

DO $rollback$
BEGIN
  IF to_regprocedure('public.set_outreach_team_size(uuid, integer)') IS NULL THEN
    RAISE NOTICE '455 rollback skipped missing function public.set_outreach_team_size(uuid, integer)';
  ELSE
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.set_outreach_team_size(p_team uuid, p_size integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.can_edit_outreach_budget(p_team) THEN
    RAISE EXCEPTION 'Not allowed to edit this team''s budget' USING ERRCODE = '42501';
  END IF;
  IF p_size IS NULL OR p_size < 0 OR p_size > 1000 THEN
    RAISE EXCEPTION 'Team size must be between 0 and 1000' USING ERRCODE = '22023';
  END IF;
  UPDATE public.outreach_teams SET people_count = p_size, updated_at = now() WHERE id = p_team;
END;
$function$;
$fn$;
    EXECUTE 'REVOKE ALL ON FUNCTION public.set_outreach_team_size(uuid, integer) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.set_outreach_team_size(uuid, integer) TO service_role, authenticated';
  END IF;
END
$rollback$;

DO $rollback$
BEGIN
  IF to_regprocedure('public.transfer_outreach_ownership(uuid, uuid)') IS NULL THEN
    RAISE NOTICE '455 rollback skipped missing function public.transfer_outreach_ownership(uuid, uuid)';
  ELSE
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.transfer_outreach_ownership(p_team uuid, p_member_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT (public.is_outreach_owner(p_team) OR public.is_outreach_staff_editor()) THEN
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
$fn$;
    EXECUTE 'REVOKE ALL ON FUNCTION public.transfer_outreach_ownership(uuid, uuid) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.transfer_outreach_ownership(uuid, uuid) TO service_role, authenticated';
  END IF;
END
$rollback$;

DO $rollback$
BEGIN
  IF to_regprocedure('public.seed_default_reference_questions(uuid)') IS NULL THEN
    RAISE NOTICE '455 rollback skipped missing function public.seed_default_reference_questions(uuid)';
  ELSE
    EXECUTE $fn$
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
$fn$;
    EXECUTE 'REVOKE ALL ON FUNCTION public.seed_default_reference_questions(uuid) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.seed_default_reference_questions(uuid) TO service_role, authenticated';
  END IF;
END
$rollback$;

DO $rollback$
BEGIN
  IF to_regprocedure('public.ensure_household(uuid)') IS NULL THEN
    RAISE NOTICE '455 rollback skipped missing function public.ensure_household(uuid)';
  ELSE
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.ensure_household(p_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_household_id uuid;
BEGIN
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
$fn$;
    EXECUTE 'REVOKE ALL ON FUNCTION public.ensure_household(uuid) FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.ensure_household(uuid) TO service_role, authenticated';
  END IF;
END
$rollback$;

COMMIT;
