-- ============================================================
-- FFSA Hub — Migration 452: Lock down SECURITY DEFINER EXECUTE
-- ============================================================
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor, after 451. It only changes function
-- privileges and default privileges; it does not replace any
-- function body.
--
-- Numbered 452, stacked on 451. 444 is the latest on main;
-- 438–443 are reserved for Operations; 445–450 are reserved
-- for Gideon's Legal 370–375 renumber; 500–501 are on open
-- visa drafts. 451 is on this branch. Checked 30 Nov 2026.
--
-- Covers every SECURITY DEFINER function in public that anon
-- can currently EXECUTE (150 on prod: 35 triggers, 115
-- others). For each one: REVOKE EXECUTE FROM PUBLIC, anon
-- and authenticated, then GRANT EXECUTE back only to the
-- roles that need it. service_role always gets it. Trigger
-- functions get service_role only.
--
-- Grant-back was computed from a read-only prod scan of
-- pg_proc, pg_policy (including storage.objects), pg_depend
-- (views, defaults, constraints, triggers), invoker
-- function prosrc, and an app grep of .rpc() callers.
-- When a path was ambiguous, authenticated was kept.
-- Anon is kept only where a public/anon path or a PUBLIC
-- or anon RLS policy needs it.
--
-- Also tightens default privileges for new functions
-- created by postgres in public: REVOKE EXECUTE FROM
-- PUBLIC, anon and authenticated; keep service_role.
-- supabase_admin's defaults are attempted and skipped with
-- a NOTICE if this role is not allowed to change them.
--
-- Idempotent. Missing functions are skipped with NOTICE
-- (looked up by exact identity arguments). Safe to run
-- twice. One transaction.
-- ============================================================

BEGIN;

DO $migrate$
DECLARE
  r_name text;
  r_args text;
  fn oid;
BEGIN
  -- ── Trigger functions (service_role only) ──
  r_name := 'archive_staff_ministry_membership';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'auto_create_student_fee';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'block_generating_held_charge';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'block_schedule_for_external_program';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'contact_label_removal_records_unsubscribe';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'guard_super_admin_account';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'hub_feedback_log';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'log_okr_key_result_change';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'log_okr_objective_change';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'log_org_edit';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'outreach_cash_batch_changed';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'outreach_expense_cash_changed';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'outreach_team_add_owner';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'outreach_team_guard_archive';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'outreach_team_size_changed';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'prayer_room_block_cross_set_overlap';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'prayer_room_normalise_evaluation';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'prayer_room_refresh_slot_ranges';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'prayer_room_set_slot_range';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'prayer_room_sync_slot_role';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'record_insurance_policy_history';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'refresh_okr_key_result_state';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'seed_system_application_questions';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'sync_leadership_team_role';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'sync_legacy_category_point_leader';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'sync_ministry_rosters_on_active_change';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'sync_no_ministry_membership';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'sync_no_ministry_on_staff_role';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'sync_staff_department_ministry';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'unsubscribe_remove_labels';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'update_contact_last_interaction';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'update_student_fee_balance';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'visiting_team_private_log';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'visiting_team_steps_log';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'visiting_teams_log';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- trigger function: no anon/authenticated grants
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  -- ── service_role only ──
  r_name := '_library_cascade_link';
  r_args := 'p_person_id uuid, p_user_id uuid, p_link_method text, p_linked_by uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- high-risk writer: strict grant (service_role)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'auto_link_library_records_for_user';
  r_args := 'p_user_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- high-risk writer: strict grant (service_role)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'link_household_on_signup';
  r_args := 'p_user_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- high-risk writer: strict grant (service_role)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'org_end_due_ministries';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- high-risk writer: strict grant (service_role)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  r_name := 'users_with_permission';
  r_args := 'required_permission text';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app calls it only with the service-role admin client (prayer-room listEvaluators)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn::regprocedure);
  END IF;

  -- ── authenticated + service_role ──
  r_name := 'approve_library_match';
  r_args := 'p_queue_id uuid, p_notes text';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_access_expired_applications';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_create_okr';
  r_args := 'p_scope okr_scope, p_ministry_id uuid, p_owner_user_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_edit_okr_key_result';
  r_args := 'target_kr_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_edit_okr_objective';
  r_args := 'target_objective_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_evaluate_seat';
  r_args := 'target_seat text';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_manage_equipment';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_operate_equipment';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_triage_hub_feedback';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_view_hub_feedback';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_view_okr_key_result';
  r_args := 'target_kr_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_view_okr_objective';
  r_args := 'target_objective_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'confirm_household_link';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client (profile household link route)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'decline_household_link';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client (profile household link route)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'delete_outreach_team';
  r_args := 'p_team uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client; high-risk writer: strict grant (authenticated)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'drives_vehicle_booking';
  r_args := 'p_booking_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'ensure_household';
  r_args := 'p_user_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client; high-risk writer: strict grant (authenticated)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'ensure_prayer_room_week';
  r_args := 'p_week_start date';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'equipment_hireable_stock';
  r_args := 'p_product uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'find_library_matches_for_user';
  r_args := 'p_user_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_bookings_access';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_family_manage';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_family_read';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_org_chart_manage';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_vehicles_access';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_in_prayer_catalogue';
  r_args := 'p_user uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_finance_admin';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_limited_to_own_teams';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_manager';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_prayer_room_member';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_prayer_room_staff';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_program_leader';
  r_args := 'target_program_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_training_team_member';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'leads_booking_ministry';
  r_args := 'target_ministry_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'leads_prayer_set';
  r_args := 'target_set uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'manages_vehicles';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'manual_link_library_person';
  r_args := 'p_person_id uuid, p_user_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'my_outreach_teams';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_edit_field';
  r_args := 'p_table text, p_id uuid, p_field text, p_value jsonb';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_history';
  r_args := 'p_ministry uuid, p_limit integer';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_import_apply';
  r_args := 'p_queue_id uuid, p_user_id uuid, p_proposal text, p_ministry_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_import_apply_exact';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_import_dismiss';
  r_args := 'p_queue_id uuid, p_note text';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_import_reopen';
  r_args := 'p_queue_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_set_layout';
  r_args := 'p_ministry uuid, p_x numeric, p_y numeric';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_set_shepherd';
  r_args := 'p_ministry uuid, p_user uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'org_undo';
  r_args := 'p_log_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'outreach_group_team_directory';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'outreach_team_delete_blockers';
  r_args := 'p_team uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'outreach_team_overview';
  r_args := 'p_team uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'owns_vehicle_booking';
  r_args := 'p_booking_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'practice_assert_members';
  r_args := 'ids uuid[]';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'practice_can_book';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'prayer_set_is_curated';
  r_args := 'target_set uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'program_applications_expired';
  r_args := 'pid uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'program_end_date';
  r_args := 'pid uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'program_is_hub_billed';
  r_args := 'target_program uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- ambiguous (no policy, rpc, or invoker caller found): keep authenticated
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'reject_library_match';
  r_args := 'p_queue_id uuid, p_notes text';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'seed_default_reference_questions';
  r_args := 'p_program_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client; high-risk writer: strict grant (authenticated)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'set_current_okr_cycle';
  r_args := 'target_cycle_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'set_outreach_team_archived';
  r_args := 'p_team uuid, p_archived boolean';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'set_outreach_team_size';
  r_args := 'p_team uuid, p_size integer';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client; high-risk writer: strict grant (authenticated)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'store_buyer_email';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'store_can_manage';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in authenticated RLS policy
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'sync_outreach_team_budget';
  r_args := 'p_team uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- called by a SECURITY INVOKER function/trigger as the session user; high-risk writer: strict grant (authenticated)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'transfer_outreach_ownership';
  r_args := 'p_team uuid, p_member_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client; high-risk writer: strict grant (authenticated)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'unlink_household';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'unlink_library_person';
  r_args := 'p_person_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn::regprocedure);
  END IF;

  -- ── anon + authenticated + service_role ──
  r_name := 'application_gate';
  r_args := 'pid uuid, normal_access boolean';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_access_records_library';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_add_outreach_category';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_edit_outreach_budget';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; called by a SECURITY INVOKER function/trigger as the session user
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_edit_outreach_team';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_manage_application_templates';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_manage_donor_statements';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_manage_outreach_group';
  r_args := 'p_group uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'can_view_outreach_team';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'current_household_id';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'equipment_free_by_day';
  r_args := 'p_product uuid, p_from date, p_to date';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app public path calls it via createClient()/publicFeedClient (anon when logged out)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'equipment_free_count';
  r_args := 'p_product uuid, p_from date, p_to date, p_ignore_order uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app public path calls it via createClient()/publicFeedClient (anon when logged out)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'equipment_free_from';
  r_args := 'p_product uuid, p_from date, p_qty integer, p_horizon integer';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app public path calls it via createClient()/publicFeedClient (anon when logged out)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'equipment_listed_availability';
  r_args := 'p_from date, p_to date';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app public path calls it via createClient()/publicFeedClient (anon when logged out)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'event_id_of_feedback_form';
  r_args := 'p_form_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'event_id_of_form';
  r_args := 'p_form_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'event_id_of_order';
  r_args := 'p_order_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'event_id_of_outcome';
  r_args := 'p_outcome_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'get_my_contact_id';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_any_role';
  r_args := 'required_roles text[]';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client; called by a SECURITY INVOKER function/trigger as the session user
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_equipment_access';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app public path calls it via createClient()/publicFeedClient (anon when logged out)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_event_permission';
  r_args := 'required_permission text, target_event_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_permission';
  r_args := 'required_permission text';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client; called by a SECURITY INVOKER function/trigger as the session user
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_permission_for';
  r_args := 'required_permission text, target_program_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_role';
  r_args := 'required_role text, check_scope_type text, check_scope_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_schools_access';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'has_schools_access';
  r_args := 'target_program_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_admin';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client; called by a SECURITY INVOKER function/trigger as the session user
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_group_manager';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_group_peer_leader';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_leader';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_owner';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_staff_editor';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_staff_viewer';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon; app .rpc() with a user-session client
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'is_outreach_team_member';
  r_args := 'check_team_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'leads_staff_ministry';
  r_args := 'target_ministry_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'leads_team_in_outreach_group';
  r_args := 'p_group uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'manages_outreach_group';
  r_args := 'p_group uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'missio_calendar_feed';
  r_args := 'p_token_hash text';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- app public path calls it via createClient()/publicFeedClient (anon when logged out)
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'permitted_event_ids';
  r_args := 'required_permission text';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'reference_request_access';
  r_args := 'app_id uuid';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  r_name := 'store_can_view';
  r_args := '';
  SELECT p.oid INTO fn
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = r_name
    AND pg_get_function_identity_arguments(p.oid) = r_args;
  IF fn IS NULL THEN
    RAISE NOTICE '452 skipped missing function public.%(%)', r_name, r_args;
  ELSE
    -- referenced in RLS policy that applies to PUBLIC or anon
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', fn::regprocedure);
  END IF;

  -- Default privileges for new functions created by postgres.
  -- The IN SCHEMA revoke removes the Supabase-added anon/authenticated
  -- grants. A separate REVOKE FROM PUBLIC (no schema) is required to
  -- turn off Postgres's built-in GRANT EXECUTE TO PUBLIC on new
  -- functions; an IN SCHEMA revoke alone does not override that.
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role';

  -- supabase_admin owns a matching default ACL on prod. postgres
  -- often cannot change another role's defaults; skip with NOTICE.
  BEGIN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role';
  EXCEPTION
    WHEN OTHERS THEN
      RAISE NOTICE '452 could not alter default privileges for supabase_admin: %', SQLERRM;
  END;
END
$migrate$;

COMMIT;

-- ============================================================
-- Validation (run after applying; also see
-- supabase/scripts/ops/list_anon_secdef_exec.sql)
-- ------------------------------------------------------------
-- Anon should only be able to execute the intended public
-- helpers (calendar feed, public hire availability, and
-- can_*/has_*/is_* predicates used in PUBLIC or anon RLS).
-- Authenticated should still execute RLS helpers such as
-- is_admin(), has_permission(), store_can_view().
-- ============================================================
