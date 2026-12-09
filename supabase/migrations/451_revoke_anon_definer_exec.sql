-- ============================================================
-- FFSA Hub — Migration 451: Revoke leftover EXECUTE on two
-- public functions
-- ============================================================
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Run it by hand in
-- the SQL Editor. It only changes function privileges; it does
-- not replace either function body.
--
-- Numbered 451 because 444 is the latest on main, 438–443 are
-- reserved for the Operations stack, and 445–450 are reserved
-- for Gideon's Legal documents (370–375 renumber). 500–501 are
-- on open visa drafts. Checked origin/main, origin and gideon
-- remotes, open PRs, and box worktrees on 30 Nov 2026.
--
-- Why
--   Supabase's default privileges in public grant EXECUTE on
--   new functions to anon, authenticated and service_role
--   directly (pg_default_acl), not only to PUBLIC. A REVOKE
--   FROM PUBLIC therefore leaves those three roles able to
--   call the function. That is the state of org_match_user
--   after migration 250.
--
--   org_match_user(p_label text) is STABLE SECURITY INVOKER
--   (not DEFINER) on prod. It reads public.users to match a
--   chart label to user ids. Nothing in the app calls it via
--   .rpc(); the only callers were the one-shot backfill in
--   250. org_import_apply and the other import helpers do not
--   call it. GRANT EXECUTE only to service_role (and the
--   owner, implicitly). authenticated is not kept.
--
--   missio_calendar_feed(p_token_hash text) IS a SECURITY
--   DEFINER function, and anon really does need EXECUTE.
--   The public .ics feed (src/app/api/serve/missio/calendar/
--   [feed]/route.ts) and the public web view (src/app/(public)/
--   serve/missio/calendar/[token]/page.tsx) call it through
--   publicFeedClient(), which uses the anon key and no
--   session. Migration 395 granted anon, authenticated and
--   service_role on purpose after REVOKE FROM PUBLIC.
--   This migration keeps that grant set: anon (the public
--   feed client), authenticated (in case a signed-in visit
--   uses a session client), and service_role. Revoking anon
--   would break every public calendar link.
--
-- Idempotent. Missing functions are skipped (to_regprocedure).
-- Safe to run twice. One transaction.
-- ============================================================

BEGIN;

DO $migrate$
BEGIN
  IF to_regprocedure('public.org_match_user(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.org_match_user(text) FROM PUBLIC, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.org_match_user(text) TO service_role';
  END IF;

  IF to_regprocedure('public.missio_calendar_feed(text)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.missio_calendar_feed(text) FROM PUBLIC, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.missio_calendar_feed(text) TO anon, authenticated, service_role';
  END IF;
END
$migrate$;

COMMIT;

-- ============================================================
-- Validation (run after applying)
-- ------------------------------------------------------------
--   SELECT has_function_privilege('anon',          'public.org_match_user(text)', 'EXECUTE');          -- false
--   SELECT has_function_privilege('authenticated', 'public.org_match_user(text)', 'EXECUTE');          -- false
--   SELECT has_function_privilege('service_role',  'public.org_match_user(text)', 'EXECUTE');          -- true
--   SELECT has_function_privilege('anon',          'public.missio_calendar_feed(text)', 'EXECUTE');    -- true
--   SELECT has_function_privilege('authenticated', 'public.missio_calendar_feed(text)', 'EXECUTE');    -- true
--   SELECT has_function_privilege('service_role',  'public.missio_calendar_feed(text)', 'EXECUTE');    -- true
-- ============================================================
