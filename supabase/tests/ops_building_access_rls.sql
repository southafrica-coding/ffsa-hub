-- Disposable RLS/trigger check for migrations 486 + 487 (OPS Building Access).
-- Not a migration. Encodes Hub Review's PR #852 attack (r1 BLOCK, incl. the
-- B1 relink) as assertions. Stubs what 486/487 call (auth.uid, users,
-- permissions, has_unscoped_permission as 438, is_admin, is_ops_team, staff
-- ministries), applies 486 + 487 twice, then acts as each kind of user.
-- Never point this at a shared or remote database.
--
--   dropdb --if-exists ops_building_access_rls && createdb ops_building_access_rls
--   psql -v ON_ERROR_STOP=1 -d ops_building_access_rls -f supabase/tests/ops_building_access_rls.sql
--
-- People:
--   a1 aaaa… access admin (operations.access.admin)
--   a2 abab… second access admin
--   he eeee… face enroller (operations.access.face_enrol only, not an admin)
--   a2 also holds face_enrol (an admin who is a face enroller: same-person test)
--   gi 9d9d… Gideon: face enroller, in OPS, self-enrols (r3)
--   ha 4a4a… / id 1d1d… face enrollers for the self-walkthrough ordering cases
--   de dede… a plain person onboarded entirely by one other person
--   ld 1111… ministry leader (sponsor)
--   u1 3333… a person being sponsored
--   x  9999… a plain signed-in user (the attacker)
--
-- A FAIL case that does not fail raises, so ON_ERROR_STOP aborts the run.

\set ON_ERROR_STOP 1
SET client_min_messages = warning;

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
-- Prod's default ACLs for postgres in public.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated, service_role;

CREATE TABLE public.users (id uuid PRIMARY KEY, email text, first_name text, last_name text,
  preferred_name text, is_active boolean DEFAULT true, slack_user_id text);
CREATE TABLE public.permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), module text,
  key text UNIQUE, display_name text, sort_order int);
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
CREATE TABLE public.role_permissions (role_id uuid, permission_id uuid REFERENCES public.permissions (id));
CREATE TABLE public.user_permissions (user_id uuid, permission_id uuid REFERENCES public.permissions (id),
  scope_type text, scope_id uuid);
CREATE TABLE public.user_roles (user_id uuid, role_id uuid, scope_type text, scope_id uuid);
CREATE TABLE public.staff_ministries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text, name text,
  is_active boolean DEFAULT true);
CREATE TABLE public.staff_ministry_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_ministry_id uuid NOT NULL REFERENCES public.staff_ministries (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  member_role text NOT NULL DEFAULT 'member',
  status text NOT NULL DEFAULT 'active');
CREATE TABLE public.fake_ffsa_admins (user_id uuid PRIMARY KEY);
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
  AS $$ SELECT EXISTS (SELECT 1 FROM public.fake_ffsa_admins WHERE user_id = auth.uid()) $$;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
-- As 438.
CREATE OR REPLACE FUNCTION public.has_unscoped_permission(required_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
  AND (
    EXISTS (SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
             WHERE up.user_id = auth.uid() AND p.key = required_permission AND up.scope_type IS NULL)
    OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.role_permissions rp ON rp.role_id = ur.role_id
                JOIN public.permissions p ON p.id = rp.permission_id
               WHERE ur.user_id = auth.uid() AND p.key = required_permission AND ur.scope_type IS NULL));
$$;
REVOKE ALL ON FUNCTION public.has_unscoped_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_unscoped_permission(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.is_ops_team() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = '' AS $$ SELECT public.is_admin() OR public.has_unscoped_permission('operations.team') $$;
REVOKE ALL ON FUNCTION public.is_ops_team() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_ops_team() TO authenticated;

\ir ../migrations/486_ops_building_access.sql
\ir ../migrations/487_ops_building_access_rls.sql
-- Re-running must not fail or duplicate anything.
\ir ../migrations/486_ops_building_access.sql
\ir ../migrations/487_ops_building_access_rls.sql

-- Helpers (as lms_assignments_rls.sql, plus expect_true).
CREATE OR REPLACE FUNCTION public.expect_error(stmt text, want_state text, label text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN got := SQLSTATE; END;
  IF got IS NULL THEN RAISE EXCEPTION 'FAIL (no error): %', label; END IF;
  IF want_state IS NOT NULL AND got <> want_state THEN
    RAISE EXCEPTION 'FAIL (% instead of %): %', got, want_state, label;
  END IF;
END;
$$;
CREATE OR REPLACE FUNCTION public.expect_rows(stmt text, want bigint, label text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE stmt; GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> want THEN RAISE EXCEPTION 'FAIL (% rows, wanted %): %', n, want, label; END IF;
END;
$$;
CREATE OR REPLACE FUNCTION public.expect_count(q text, want bigint, label text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE 'SELECT count(*) FROM (' || q || ') x' INTO n;
  IF n <> want THEN RAISE EXCEPTION 'FAIL (count %, wanted %): %', n, want, label; END IF;
END;
$$;
CREATE OR REPLACE FUNCTION public.expect_true(q text, label text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE ok boolean;
BEGIN
  EXECUTE q INTO ok;
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL (not true): %', label; END IF;
END;
$$;
GRANT EXECUTE ON FUNCTION public.expect_error(text, text, text), public.expect_rows(text, bigint, text),
  public.expect_count(text, bigint, text), public.expect_true(text, text) TO authenticated, anon, service_role;

-- ── Seed (as the owner, so RLS does not apply) ────────────
INSERT INTO public.users (id, first_name, last_name) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ada', 'AdminOne'),
  ('abababab-abab-abab-abab-abababababab', 'Abe', 'AdminTwo'),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'Eve', 'Enroller'),
  ('11111111-1111-1111-1111-111111111111', 'Lea', 'Leader'),
  ('33333333-3333-3333-3333-333333333333', 'Uma', 'Person'),
  ('99999999-9999-9999-9999-999999999999', 'Xan', 'Attacker'),
  ('9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', 'Gid', 'Enroller'),
  ('4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a', 'Hal', 'Enroller'),
  ('1d1d1d1d-1d1d-1d1d-1d1d-1d1d1d1d1d1d', 'Ida', 'Enroller'),
  ('dededede-dede-dede-dede-dededededede', 'Dee', 'Person');
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, id FROM public.permissions WHERE key = 'operations.access.admin'
  UNION ALL
  SELECT 'abababab-abab-abab-abab-abababababab'::uuid, id FROM public.permissions WHERE key = 'operations.access.admin'
  UNION ALL
  SELECT u::uuid, id FROM public.permissions, unnest(ARRAY[
    'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'abababab-abab-abab-abab-abababababab',
    '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', '4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a',
    '1d1d1d1d-1d1d-1d1d-1d1d-1d1d1d1d1d1d']) AS u
   WHERE key = 'operations.access.face_enrol'
  UNION ALL
  -- r6: walkthrough sign-off holders (a1, a2, he, gid, hal, ida). Dee, Uma, Lea, Xan are not.
  SELECT u::uuid, id FROM public.permissions, unnest(ARRAY[
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'abababab-abab-abab-abab-abababababab',
    'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d',
    '4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a', '1d1d1d1d-1d1d-1d1d-1d1d-1d1d1d1d1d1d']) AS u
   WHERE key = 'operations.access.walkthrough_signoff';
INSERT INTO public.staff_ministries (id, slug, name) VALUES ('5e5e5e5e-5e5e-5e5e-5e5e-5e5e5e5e5e5e', 'missio-men', 'Missio Men');
INSERT INTO public.staff_ministry_members (staff_ministry_id, user_id, member_role)
  VALUES ('5e5e5e5e-5e5e-5e5e-5e5e-5e5e5e5e5e5e', '11111111-1111-1111-1111-111111111111', 'leader');

SELECT id AS g_men FROM public.ops_access_groups WHERE name = 'Missio Men' \gset
SELECT id AS g_women FROM public.ops_access_groups WHERE name = 'Missio Women' \gset
SELECT id AS g_ops FROM public.ops_access_groups WHERE name = 'OPS' \gset
SELECT id AS g_lt  FROM public.ops_access_groups WHERE name = 'LT' \gset
SELECT id AS g_sch FROM public.ops_access_groups WHERE name = 'Schools (seasonal)' \gset

SELECT public.expect_count('SELECT 1 FROM public.ops_access_groups', 7, 'seeded 7 groups once (re-run safe)');
SELECT public.expect_count($q$SELECT 1 FROM public.permissions WHERE key LIKE 'operations.access.%'$q$, 3, 'three permission keys (r6: + walkthrough_signoff)');
SELECT public.expect_count('SELECT 1 FROM public.ops_access_groups WHERE cap IS NULL', 7, 'r3: every predetermined group is cap-exempt');
SELECT public.expect_count('SELECT 1 FROM public.ops_access_groups WHERE self_request_allowed', 1, 'r3: only the schools group takes self-requests');
SELECT public.expect_count('SELECT 1 FROM public.ops_access_members', 0, 'r3: no people seeded');
SELECT public.expect_error($s$UPDATE public.ops_access_groups SET self_request_allowed = true WHERE kind = 'core'$s$, '23514', 'r3: a core group can never take self-requests');

SET ROLE authenticated;

-- ── 1. Plain user x: nothing ──────────────────────────────
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (%L, %L, 'Xan')$s$,
  :'g_men', '99999999-9999-9999-9999-999999999999'), '42501', 'plain user cannot add themselves (r1 attack 1)');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, full_name) VALUES (%L, 'Someone')$s$,
  :'g_men'), '42501', 'plain user cannot sponsor anyone');
SELECT public.expect_rows($s$UPDATE public.ops_access_groups SET cap = 99 WHERE kind = 'sponsored'$s$, 0, 'plain user changes no caps');
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$, 'plain user has no alarm');

-- ── 2. Leader: sponsored groups only, never themselves (S1) ──
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (%L, %L, 'Lea')$s$,
  :'g_men', '11111111-1111-1111-1111-111111111111'), '42501', 'S1: leader cannot nominate themselves (r1 attack 2)');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (%L, %L, 'Lea')$s$,
  :'g_lt', '11111111-1111-1111-1111-111111111111'), '42501', 'S1: leader cannot self-add to core LT (r1 attack 2)');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (%L, %L, 'Uma')$s$,
  :'g_lt', '33333333-3333-3333-3333-333333333333'), '42501', 'S1: leader cannot add anyone to a core group');
INSERT INTO public.ops_access_members (group_id, user_id, full_name, status, signed_at, walkthrough_at)
  VALUES (:'g_men', '33333333-3333-3333-3333-333333333333', 'Uma Person', 'active', now(), now())
  RETURNING id AS m_uma \gset
SELECT public.expect_true(format($s$SELECT status = 'pending' AND signed_at IS NULL AND walkthrough_at IS NULL
  AND sponsor_id = auth.uid() FROM public.ops_access_members WHERE id = %L$s$, :'m_uma'),
  'leader insert is forced to pending, stamps stripped, sponsor = caller');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_uma'),
  0, 'sponsor cannot approve (update is admin-only)');

-- ── 3. The person: cannot decide or stamp their own row ──
SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_uma'),
  0, 'person cannot approve themselves');
SELECT public.expect_error(format($s$SELECT public.ops_access_sign(%L, 'Uma', 'Uma', 'v1', NULL)$s$, :'m_uma'),
  'P0002', 'cannot sign while pending');

-- ── 4. Admins decide, never their own sponsored request ──
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (%L, %L, 'Ada')$s$,
  :'g_ops', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), '42501', 'S1: admin cannot nominate themselves into core');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_uma'),
  1, 'admin approves the request');
SELECT public.expect_true(format($s$SELECT status = 'approved' AND decided_by = auth.uid() FROM public.ops_access_members WHERE id = %L$s$, :'m_uma'),
  'decided_by is the admin');
INSERT INTO public.ops_access_members (group_id, user_id, full_name)
  VALUES (:'g_women', '33333333-3333-3333-3333-333333333333', 'Uma Person')
  RETURNING id AS m_uma_women \gset
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_uma_women'),
  '42501', 'sponsor-admin cannot decide their own sponsored request (r1 attack 5)');

-- ── 5. B1: Review's relink attack ─────────────────────────
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_ops', 'Nobody Yet')
  RETURNING id AS m_unlinked \gset
SELECT public.expect_true(format($s$SELECT status = 'approved' FROM public.ops_access_members WHERE id = %L$s$, :'m_unlinked'),
  'admin core insert is auto-approved');
SELECT public.expect_error(format($s$SELECT public.ops_access_sign(%L, 'N', 'N', 'v1', NULL)$s$, :'m_unlinked'),
  '42501', 'B1: an unlinked row cannot be signed');
SELECT public.expect_error(format($s$SELECT public.ops_access_tick_walkthrough(%L)$s$, :'m_unlinked'),
  '42501', 'B1: an unlinked row cannot have its walkthrough ticked');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'m_unlinked'), '42501', 'B1: an admin cannot link a row to themselves');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);  -- the owner, no JWT
-- A stamped, unlinked row (as a hand-made or older row would be), stamped
-- by a1 and he. Made by the owner, so it skips RLS and the RPCs.
INSERT INTO public.ops_access_members (group_id, full_name, status, signed_at, signed_name, walkthrough_at, walkthrough_by,
  face_enrolled_at, face_enrolled_by, sponsor_id)
  VALUES (:'g_ops', 'Stamped Unlinked', 'approved', now(), 'S', now(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          now(), 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'abababab-abab-abab-abab-abababababab')
  RETURNING id AS m_stamped \gset
SELECT public.expect_true(format($s$SELECT status = 'approved' FROM public.ops_access_members WHERE id = %L$s$, :'m_stamped'),
  'B1: three stamps but no user_id is NOT active');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  'abababab-abab-abab-abab-abababababab', :'m_stamped'), '42501', 'B1 (r1 attack 4): admin relinks a stamped row to self');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'m_stamped'), '42501', 'B1: admin relinks a stamped row to the walkthrough giver');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  '33333333-3333-3333-3333-333333333333', :'m_stamped'), '42501', 'B1: a stamped row cannot be linked to anyone');
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'m_stamped'), '42501', 'B1: the service role cannot relink a stamped row');
RESET ROLE;
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'m_stamped'), '42501', 'B1: not even the owner can relink a stamped row');
-- RLS rejects it on its own, with the guard trigger switched off.
ALTER TABLE public.ops_access_members DISABLE TRIGGER ops_access_members_guard;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  '33333333-3333-3333-3333-333333333333', :'m_stamped'), '42501', 'B1: the RLS update policy alone rejects the relink');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  'abababab-abab-abab-abab-abababababab', :'m_unlinked'), '42501', 'B1: the RLS update policy alone rejects a self-link');
RESET ROLE;
ALTER TABLE public.ops_access_members ENABLE TRIGGER ops_access_members_guard;
SELECT set_config('request.jwt.claim.sub', '', false);
-- Self-made walkthrough or face stamps never make a row active.
-- r6: a walkthrough stamp by a non-holder is refused outright, even for the owner.
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, user_id, full_name, status, signed_at, walkthrough_at, walkthrough_by,
  face_enrolled_at, face_enrolled_by, sponsor_id)
  VALUES (%L, '99999999-9999-9999-9999-999999999999', 'Self Walk', 'approved', now(), now(),
          '99999999-9999-9999-9999-999999999999', now(), 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
          'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$s$, :'g_ops'), '42501', 'r6: owner cannot stamp a walkthrough by a non-holder');
ALTER TABLE public.ops_access_members DISABLE TRIGGER ops_access_members_guard;
INSERT INTO public.ops_access_members (group_id, user_id, full_name, status, signed_at, walkthrough_at, walkthrough_by,
  face_enrolled_at, face_enrolled_by, sponsor_id)
  VALUES (:'g_ops', '99999999-9999-9999-9999-999999999999', 'Self Walk', 'approved', now(), now(),
          '99999999-9999-9999-9999-999999999999', now(), 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
          'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
  RETURNING id AS m_selfwalk \gset
ALTER TABLE public.ops_access_members ENABLE TRIGGER ops_access_members_guard;
INSERT INTO public.ops_access_members (group_id, user_id, full_name, status, signed_at, walkthrough_at, walkthrough_by,
  face_enrolled_at, face_enrolled_by, sponsor_id)
  VALUES (:'g_lt', '99999999-9999-9999-9999-999999999999', 'Self Face', 'approved', now(), now(),
          'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now(), '99999999-9999-9999-9999-999999999999',
          'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
  RETURNING id AS m_selfface \gset
SELECT public.expect_count(format($s$SELECT 1 FROM public.ops_access_members WHERE id IN (%L, %L) AND status = 'approved'$s$,
  :'m_selfwalk', :'m_selfface'), 2, 'B1: own walkthrough or own face stamp = not active');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$,
  'B1: alarm_allowed is false with self-made stamps');
RESET ROLE;
-- Even a row forced to 'active' by the owner with the guard off does not pass
-- ops_access_alarm_allowed when the walkthrough is the person's own.
ALTER TABLE public.ops_access_members DISABLE TRIGGER ops_access_members_guard;
UPDATE public.ops_access_members SET status = 'active' WHERE id = :'m_selfwalk';
ALTER TABLE public.ops_access_members ENABLE TRIGGER ops_access_members_guard;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$,
  'B1: alarm_allowed rechecks walkthrough_by <> user_id itself');
RESET ROLE;
DELETE FROM public.ops_access_members WHERE id IN (:'m_selfwalk', :'m_selfface');

-- ── 6. Proper onboarding of u1; face by the enroller only (S2) ──
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
SELECT public.ops_access_sign(:'m_uma', 'Uma Person', 'Uma Person', 'draft-2026-12-07', NULL);
SELECT public.expect_error(format($s$SELECT public.ops_access_tick_walkthrough(%L)$s$, :'m_uma'), '42501', 'person cannot tick own walkthrough');
SELECT public.expect_error(format($s$SELECT public.ops_access_mark_face(%L)$s$, :'m_uma'), '42501', 'person cannot mark own face');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_error(format($s$SELECT public.ops_access_mark_face(%L)$s$, :'m_uma'), '42501', 'S2: an access admin who is not the enroller cannot mark face');
SELECT public.expect_true($s$SELECT NOT public.can_enrol_ops_access_face()$s$, 'S2: admin is not a face enroller');
SELECT public.ops_access_tick_walkthrough(:'m_uma');
SELECT set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', false);
SELECT public.expect_true($s$SELECT public.can_enrol_ops_access_face()$s$, 'S2: the enroller can enrol faces');
SELECT public.ops_access_mark_face(:'m_uma');
SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
SELECT public.expect_true(format($s$SELECT status = 'active' FROM public.ops_access_members WHERE id = %L$s$, :'m_uma'),
  'all three gates by other people = active');
SELECT public.expect_true($s$SELECT public.ops_access_alarm_allowed(auth.uid())$s$, 'onboarded person may use the alarm');
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed('99999999-9999-9999-9999-999999999999')$s$,
  'alarm_allowed is only ever about the caller');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  '99999999-9999-9999-9999-999999999999', :'m_uma'), 0, 'person cannot move their row');
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$,
  '99999999-9999-9999-9999-999999999999', :'m_uma'), '42501', 'B1: an active row cannot be handed to someone else');
RESET ROLE;


-- ── 6b. r3: face enrollers enrol their OWN face; same person may do both steps ──
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
-- a1 adds Gideon, Hal, Ida and Dee to OPS (core: admin only, auto-approved).
INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (:'g_ops', '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', 'Gid Enroller') RETURNING id AS m_gid \gset
INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (:'g_ops', '4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a', 'Hal Enroller') RETURNING id AS m_hal \gset
INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (:'g_ops', '1d1d1d1d-1d1d-1d1d-1d1d-1d1d1d1d1d1d', 'Ida Enroller') RETURNING id AS m_ida \gset
INSERT INTO public.ops_access_members (group_id, user_id, full_name) VALUES (:'g_ops', 'dededede-dede-dede-dede-dededededede', 'Dee Person') RETURNING id AS m_dee \gset
SELECT public.expect_count(format($s$SELECT 1 FROM public.ops_access_members WHERE id IN (%L,%L,%L,%L) AND status = 'approved'$s$, :'m_gid', :'m_hal', :'m_ida', :'m_dee'), 4, 'core inserts by an admin are auto-approved');

-- Gideon: signs, ticks his OWN walkthrough, enrols his OWN face → active.
SELECT set_config('request.jwt.claim.sub', '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', false);
SELECT public.ops_access_sign(:'m_gid', 'Gid Enroller', 'Gid Enroller', 'v1', NULL);
SELECT public.ops_access_tick_walkthrough(:'m_gid');
SELECT public.expect_true(format($s$SELECT status = 'approved' FROM public.ops_access_members WHERE id = %L$s$, :'m_gid'), 'own walkthrough alone is not enough');
SELECT public.ops_access_mark_face(:'m_gid');
SELECT public.expect_true(format($s$SELECT status = 'active' FROM public.ops_access_members WHERE id = %L$s$, :'m_gid'),
  'r3: a face enroller who self-enrols (walkthrough + face) is active');
SELECT public.expect_true($s$SELECT public.ops_access_alarm_allowed(auth.uid())$s$, 'r3: and ops_access_alarm_allowed agrees');
-- …but a plain person still cannot enrol their own face or tick their own walkthrough.
SELECT set_config('request.jwt.claim.sub', 'dededede-dede-dede-dede-dededededede', false);
SELECT public.ops_access_sign(:'m_dee', 'Dee Person', 'Dee Person', 'v1', NULL);
SELECT public.expect_error(format($s$SELECT public.ops_access_mark_face(%L)$s$, :'m_dee'), '42501', 'a plain person cannot enrol their own face');
SELECT public.expect_error(format($s$SELECT public.ops_access_tick_walkthrough(%L)$s$, :'m_dee'), '42501', 'a plain person cannot tick their own walkthrough');
-- Same other person does BOTH steps for Dee (a2: admin + face enroller) → active.
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.ops_access_tick_walkthrough(:'m_dee');
SELECT public.ops_access_mark_face(:'m_dee');
SELECT public.expect_true(format($s$SELECT status = 'active' AND walkthrough_by = face_enrolled_by FROM public.ops_access_members WHERE id = %L$s$, :'m_dee'),
  'r3: the same person may do the walkthrough and the face step');
-- r6: the walkthrough no longer depends on who enrolled the face. Hal (a
-- sign-off holder): face by someone else first, then his own walkthrough → fine.
SELECT set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', false);
SELECT public.ops_access_mark_face(:'m_hal');
SELECT set_config('request.jwt.claim.sub', '4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a', false);
SELECT public.ops_access_sign(:'m_hal', 'Hal Enroller', 'Hal Enroller', 'v1', NULL);
SELECT public.ops_access_tick_walkthrough(:'m_hal');
SELECT public.expect_true(format($s$SELECT status = 'active' FROM public.ops_access_members WHERE id = %L$s$, :'m_hal'), 'r6: a holder may sign off their own walkthrough after someone else enrolled the face');
-- Ida ticks her own walkthrough first, then someone else enrols her face → fine.
SELECT set_config('request.jwt.claim.sub', '1d1d1d1d-1d1d-1d1d-1d1d-1d1d1d1d1d1d', false);
SELECT public.ops_access_tick_walkthrough(:'m_ida');
SELECT public.ops_access_sign(:'m_ida', 'Ida Enroller', 'Ida Enroller', 'v1', NULL);
SELECT set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', false);
SELECT public.ops_access_mark_face(:'m_ida');
SELECT public.expect_true(format($s$SELECT status = 'active' FROM public.ops_access_members WHERE id = %L$s$, :'m_ida'), 'r6: someone else may enrol the face after a self walkthrough');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
-- Owner-forced rows: a self face stamp counts ONLY for someone who holds face_enrol.
INSERT INTO public.ops_access_members (group_id, user_id, full_name, status, signed_at, walkthrough_at, walkthrough_by,
  face_enrolled_at, face_enrolled_by, sponsor_id)
  VALUES (:'g_lt', 'dededede-dede-dede-dede-dededededede', 'Dee Forced', 'approved', now(), now(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          now(), 'dededede-dede-dede-dede-dededededede', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
  RETURNING id AS m_deeforced \gset
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, user_id, full_name, status, signed_at, walkthrough_at, walkthrough_by,
  face_enrolled_at, face_enrolled_by, sponsor_id)
  VALUES (%L, '99999999-9999-9999-9999-999999999999', 'Xan Forced', 'approved', now(), now(), '99999999-9999-9999-9999-999999999999',
          now(), '99999999-9999-9999-9999-999999999999', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$s$, :'g_lt'), '42501',
  'r6: a self walkthrough stamp by a non-holder is refused even for the owner');
SELECT public.expect_count(format($s$SELECT 1 FROM public.ops_access_members WHERE id = %L AND status = 'approved'$s$, :'m_deeforced'), 1,
  'self face by someone who does NOT hold face_enrol never counts');
DELETE FROM public.ops_access_members WHERE id = :'m_deeforced';
-- Losing face_enrol switches a self-enrolled row off (fail safe).
DELETE FROM public.user_permissions WHERE user_id = '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', false);
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$, 'r3: a self-enrolled row stops counting once face_enrol (and sign-off) is revoked');
RESET ROLE;
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', id FROM public.permissions WHERE key IN ('operations.access.face_enrol', 'operations.access.walkthrough_signoff');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', false);
SELECT public.expect_true($s$SELECT public.ops_access_alarm_allowed(auth.uid())$s$, 'and back on when it is granted again');
SELECT public.expect_true($s$SELECT '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d'::uuid = ANY (public.ops_access_face_enroller_ids())$s$, 'face enroller ids list includes Gideon');
RESET ROLE;

-- ── 6c. r3: the school-leader funnel (self-request, never auto-approved) ──
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
INSERT INTO public.ops_access_members (group_id, full_name, request_type, status, sponsor_id, signed_at, decided_by_name)
  VALUES (:'g_sch', 'Xan Attacker', 'school_leader_self', 'active', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now(), 'Auto-approved (core group)')
  RETURNING id AS m_xs \gset
SELECT public.expect_true(format($s$SELECT status = 'pending' AND sponsor_id IS NULL AND user_id = auth.uid() AND signed_at IS NULL
  AND decided_by_name IS NULL AND request_type = 'school_leader_self' FROM public.ops_access_members WHERE id = %L$s$, :'m_xs'),
  'r3: a self-request is forced to pending, no sponsor, linked to the requester, never auto-approved');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, full_name, request_type) VALUES (%L, 'Again', 'school_leader_self')$s$, :'g_sch'),
  '23505', 'r3: one live row per person per group (no flooding)');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, full_name, request_type) VALUES (%L, 'Xan', 'school_leader_self')$s$, :'g_ops'),
  '42501', 'r3: a self-request cannot target a core group');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, full_name, request_type) VALUES (%L, 'Xan', 'school_leader_self')$s$, :'g_men'),
  '42501', 'r3: a self-request cannot target a group that does not allow it');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, user_id, full_name, request_type) VALUES (%L, %L, 'Lea', 'school_leader_self')$s$,
  :'g_sch', '11111111-1111-1111-1111-111111111111'), '42501', 'r3: a self-request is only ever for yourself');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, full_name, request_type) VALUES (%L, 'Xan', 'sponsored')$s$, :'g_sch'),
  '42501', 'r3: the sponsored type still needs a sponsor right');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_xs'), 0, 'r3: the requester cannot approve themselves');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET request_type = 'sponsored' WHERE id = %L$s$, :'m_xs'), 0, 'r3: the requester cannot change the type');
-- An admin who requests for themselves cannot decide it; another admin can.
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
INSERT INTO public.ops_access_members (group_id, full_name, request_type) VALUES (:'g_sch', 'Ada AdminOne', 'school_leader_self') RETURNING id AS m_as \gset
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_as'), '42501', 'r3: an admin cannot approve their own self-request');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET request_type = 'sponsored' WHERE id = %L$s$, :'m_xs'), '42501', 'r3: the type is frozen (guard)');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET user_id = %L WHERE id = %L$s$, 'abababab-abab-abab-abab-abababababab', :'m_xs'), '42501', 'r3: a self-request row cannot be handed to someone else');
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_as'), 1, 'another admin approves it');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_xs'), 1, 'an admin decides the school leader');
SELECT public.expect_true(format($s$SELECT status = 'approved' AND decided_by = auth.uid() FROM public.ops_access_members WHERE id = %L$s$, :'m_xs'), 'decided by the admin, not auto');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
-- Slack path (service role): the requester cannot be recorded as the decider.
INSERT INTO public.ops_access_members (group_id, user_id, full_name, request_type, status)
  VALUES (:'g_sch', '33333333-3333-3333-3333-333333333333', 'Uma Person', 'school_leader_self', 'pending') RETURNING id AS m_us \gset
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$,
  '33333333-3333-3333-3333-333333333333', :'m_us'), '42501', 'r3: service role cannot record the self-requester deciding');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'declined', decided_by = %L WHERE id = %L$s$,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'m_us'), 1, 'service role records an admin declining it');
RESET ROLE;
DELETE FROM public.ops_access_members WHERE id IN (:'m_xs', :'m_as', :'m_us');

-- ── 6d. r4: EVERY route into a decision is a decision (r3 B1) ──
-- r3's guard only watched pending -> approved/declined. pending -> active,
-- declined -> approved and revoked -> approved skipped it, as admin and as
-- service role. Here a1 (an access admin) is the PERSON on school-leader
-- requests, and a2 is the other admin.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
INSERT INTO public.ops_access_members (group_id, full_name, request_type) VALUES (:'g_sch', 'Ada R4 one', 'school_leader_self') RETURNING id AS m_r1 \gset
-- (a) pending -> active (the r3 hole: lands approved with no decider)
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active' WHERE id = %L$s$, :'m_r1'), '42501', 'r4 a: requester cannot decide pending -> active');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$, 'abababab-abab-abab-abab-abababababab', :'m_r1'), '42501',
  'r4: a forged decided_by does not help the requester (it is set from the session)');
SELECT public.expect_true(format($s$SELECT status = 'pending' AND decided_by IS NULL FROM public.ops_access_members WHERE id = %L$s$, :'m_r1'), 'r4 a: still pending, no decider');
-- another admin declines; (b) the requester flips declined -> approved / active
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'declined' WHERE id = %L$s$, :'m_r1'), 1, 'r4: another admin declines');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_r1'), '42501', 'r4 b: requester cannot flip declined -> approved');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active' WHERE id = %L$s$, :'m_r1'), '42501', 'r4 b: requester cannot flip declined -> active');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'pending' WHERE id = %L$s$, :'m_r1'), '42501', 'r4: nothing moves back to pending');
-- (c) a removed admin reinstating themselves: revoked -> approved / active
INSERT INTO public.ops_access_members (group_id, full_name, request_type) VALUES (:'g_sch', 'Ada R4 two', 'school_leader_self') RETURNING id AS m_r2 \gset
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_r2'), 1, 'r4: another admin approves');
-- stamps the old way, as the fixture: walkthrough by a2, face by a2 (a2 holds face_enrol) so the row is fully onboarded
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
UPDATE public.ops_access_members SET signed_at = now(), signed_name = 'Ada', conditions_version = 'v'
 WHERE id = :'m_r2';
SELECT public.expect_true(format($s$SELECT status = 'approved' FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r4: setup row is approved');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.ops_access_tick_walkthrough(:'m_r2'::uuid);
SELECT public.ops_access_mark_face(:'m_r2'::uuid);
SELECT public.expect_true(format($s$SELECT status = 'active' FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r4: the row is fully onboarded and active');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_true($s$SELECT public.ops_access_alarm_allowed(auth.uid())$s$, 'r4: the person has the alarm');
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'revoked', revoked_reason = 'failed_lockup' WHERE id = %L$s$, :'m_r2'), 1, 'r4: another admin removes the person');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$, 'r4: alarm is off once removed');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_r2'), '42501', 'r4 c: removed person cannot reinstate themselves (revoked -> approved)');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active' WHERE id = %L$s$, :'m_r2'), '42501', 'r4 c: removed person cannot reinstate themselves (revoked -> active)');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'declined' WHERE id = %L$s$, :'m_r2'), '42501', 'r4: nor revoked -> declined');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'pending' WHERE id = %L$s$, :'m_r2'), '42501', 'r4: nor revoked -> pending');
SELECT public.expect_true(format($s$SELECT status = 'revoked' AND NOT public.ops_access_alarm_allowed(auth.uid()) FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r4 c: still removed, alarm still off');
-- A decision record cannot be rewritten by hand outside a decision.
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET reason = 'x', decided_by = %L, decided_by_name = 'Forged' WHERE id = %L$s$, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'m_r2'), 1, 'r4: a plain edit is allowed');
SELECT public.expect_true(format($s$SELECT decided_by IS DISTINCT FROM 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid AND decided_by_name IS DISTINCT FROM 'Forged'
  FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r4: decided_by / decided_by_name cannot be rewritten by hand');
-- The other admin CAN reinstate: that is the decision, stamped from the session, revoked marks cleared.
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_r2'), 1, 'r4: another admin reinstates (revoked -> approved)');
SELECT public.expect_true(format($s$SELECT status = 'approved' AND decided_by = auth.uid() AND revoked_at IS NULL AND revoked_reason IS NULL
  AND decided_by_name IS NOT NULL FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r4: reinstated by the other admin, stamped, revoked marks cleared');
-- r6/r8: reinstating means redoing ALL of onboarding. Signature (r8), walkthrough and face are cleared, reinstated_at is set, the row is approved (not active).
SELECT public.expect_true(format($s$SELECT status = 'approved' AND walkthrough_at IS NULL AND walkthrough_by IS NULL AND walkthrough_by_name IS NULL
  AND face_enrolled_at IS NULL AND face_enrolled_by IS NULL AND face_enrolled_by_name IS NULL
  AND signed_at IS NULL AND signed_name IS NULL AND conditions_version IS NULL AND reinstated_at IS NOT NULL
  FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r6/r8: admin reinstate clears signature + walkthrough + face, sets reinstated_at, lands on approved');
SELECT public.expect_count(format($s$SELECT 1 FROM public.ops_access_acks WHERE member_id = %L$s$, :'m_r2'), 0, 'r8 note: this fixture signed by hand, so no ack history');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$, 'r6: no alarm after reinstatement until both steps are redone');
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
-- Redo both steps (a2 holds sign-off and face_enrol) → still approved: the signature is missing (r8).
SELECT public.ops_access_tick_walkthrough(:'m_r2'::uuid);
SELECT public.expect_true(format($s$SELECT status = 'approved' FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r6: walkthrough alone is not enough after reinstatement');
SELECT public.ops_access_mark_face(:'m_r2'::uuid);
SELECT public.expect_true(format($s$SELECT status = 'approved' FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r8: walkthrough + face without a new signature is not enough');
-- The person re-signs (the RPC no longer says already_signed) → active again.
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.ops_access_sign(:'m_r2'::uuid, 'Ada', 'Ada', 'v2', NULL);
SELECT public.expect_true(format($s$SELECT status = 'active' AND conditions_version = 'v2' FROM public.ops_access_members WHERE id = %L$s$, :'m_r2'), 'r8: active again once re-signed and both steps are redone');
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'revoked', revoked_reason = 'sponsor_request' WHERE id = %L$s$, :'m_r2'), 1, 'r4: removed again');
-- Trigger-level, with RLS out of the way (table owner, session = a non-admin): only access admins decide or reinstate.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_r2'), '42501', 'r4: not an access admin: no reinstating, even with RLS out of the way');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_r1'), '42501', 'r4: not an access admin: no decision either');
-- ...and no RPC can carry a decision (a real ctx marker, written by the owner as the RPCs do).
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_error(format($s$DO $x$ BEGIN
  INSERT INTO public.ops_access_rpc_ctx (xid, member_id) VALUES (txid_current(), %L);
  UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L;
END $x$$s$, :'m_r2', :'m_r2'), '42501', 'r4: a decision cannot ride the RPC marker');
-- The marker is per member: a marker for one row does not open another row's stamps.
SELECT public.expect_error(format($s$DO $x$ BEGIN
  INSERT INTO public.ops_access_rpc_ctx (xid, member_id) VALUES (txid_current(), %L);
  UPDATE public.ops_access_members SET walkthrough_at = now() WHERE id = %L;
END $x$$s$, :'m_r2', :'m_r1'), '42501', 'r5: the RPC marker is scoped to its own member');
SELECT set_config('request.jwt.claim.sub', '', false);

-- (d) Service role (Slack path), every route: needs decided_by, never the person or sponsor.
INSERT INTO public.ops_access_members (group_id, user_id, full_name, sponsor_id, status)
  VALUES (:'g_lt', '99999999-9999-9999-9999-999999999999', 'Xan R4 pending', '11111111-1111-1111-1111-111111111111', 'pending') RETURNING id AS m_sp \gset
INSERT INTO public.ops_access_members (group_id, user_id, full_name, sponsor_id, status)
  VALUES (:'g_lt', '99999999-9999-9999-9999-999999999999', 'Xan R4 declined', '11111111-1111-1111-1111-111111111111', 'declined') RETURNING id AS m_sd \gset
INSERT INTO public.ops_access_members (group_id, user_id, full_name, sponsor_id, status, revoked_at, revoked_reason)
  VALUES (:'g_lt', '1d1d1d1d-1d1d-1d1d-1d1d-1d1d1d1d1d1d', 'Ida R4 revoked', '11111111-1111-1111-1111-111111111111', 'revoked', now(), 'failed_lockup') RETURNING id AS m_sr \gset
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active' WHERE id = %L$s$, :'m_sp'), '42501', 'r4 e: service pending -> active needs decided_by');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active', decided_by = %L WHERE id = %L$s$, '99999999-9999-9999-9999-999999999999', :'m_sp'), '42501', 'r4 e: service pending -> active, decided_by = the person');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active', decided_by = %L WHERE id = %L$s$, '11111111-1111-1111-1111-111111111111', :'m_sp'), '42501', 'r4 e: service pending -> active, decided_by = the sponsor');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_sd'), '42501', 'r4 e: service declined -> approved needs decided_by');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$, '99999999-9999-9999-9999-999999999999', :'m_sd'), '42501', 'r4 e: service declined -> approved, decided_by = the person');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_sr'), '42501', 'r4 e: service revoked -> approved needs decided_by');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active', decided_by = %L WHERE id = %L$s$, '1d1d1d1d-1d1d-1d1d-1d1d-1d1d1d1d1d1d', :'m_sr'), '42501', 'r4 e: service revoked -> active, decided_by = the person');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$, '11111111-1111-1111-1111-111111111111', :'m_sr'), '42501', 'r4 e: service revoked -> approved, decided_by = the sponsor');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'pending' WHERE id = %L$s$, :'m_sd'), '42501', 'r4 e: service cannot send a row back to pending');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$, 'abababab-abab-abab-abab-abababababab', :'m_sp'), 1, 'r4: service records another admin approving');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$, 'abababab-abab-abab-abab-abababababab', :'m_sr'), 1, 'r4: service records another admin reinstating');
SELECT public.expect_true(format($s$SELECT revoked_at IS NULL AND revoked_reason IS NULL AND decided_by = 'abababab-abab-abab-abab-abababababab'::uuid
  FROM public.ops_access_members WHERE id = %L$s$, :'m_sr'), 'r4: reinstatement clears the revoked marks');
RESET ROLE;
-- Not every status change is a decision: removing someone is not, and the cap floor below must not trip on it.
DELETE FROM public.ops_access_members WHERE id IN (:'m_r1', :'m_r2', :'m_sp', :'m_sd', :'m_sr');

-- ── 6e. r4: face_enroller_ids() is for access admins and the service role ──
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_true($s$SELECT cardinality(public.ops_access_face_enroller_ids()) = 0$s$, 'r4: a plain signed-in user learns nobody''s id');
SELECT set_config('request.jwt.claim.sub', '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', false);
SELECT public.expect_true($s$SELECT public.ops_access_face_enroller_ids() = ARRAY['9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d'::uuid]$s$, 'r4: a face enroller who is not an admin sees only their own id');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_true($s$SELECT '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d'::uuid = ANY (public.ops_access_face_enroller_ids())
  AND cardinality(public.ops_access_face_enroller_ids()) >= 2$s$, 'r4: an access admin sees every face enroller');
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_true($s$SELECT cardinality(public.ops_access_face_enroller_ids()) >= 2$s$, 'r4: the service role sees every face enroller');
RESET ROLE;
SET ROLE anon;
SELECT public.expect_error($s$SELECT public.ops_access_face_enroller_ids()$s$, '42501', 'r4: anon cannot call it');
RESET ROLE;

-- ── 6f. r4: a cap can't go below the places held (DB-enforced) ──
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
INSERT INTO public.ops_access_groups (name, kind) VALUES ('Floor group', 'sponsored') RETURNING id AS g_fl \gset
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_fl', 'F1');
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_fl', 'F2');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_groups SET cap = 1 WHERE id = %L$s$, :'g_fl'), 'P0001', 'r4: cap 1 below 2 held places is refused by the DB');
SELECT public.expect_true(format($s$SELECT cap = 3 FROM public.ops_access_groups WHERE id = %L$s$, :'g_fl'), 'r4: the cap is unchanged');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_groups SET cap = 2 WHERE id = %L$s$, :'g_fl'), 1, 'r4: cap equal to the held places is fine');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_groups SET cap = NULL WHERE id = %L$s$, :'g_fl'), 1, 'r4: exempt (NULL) is always fine');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_groups SET cap = 5 WHERE id = %L$s$, :'g_fl'), 1, 'r4: raising is fine');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_groups SET name = 'Floor group 2' WHERE id = %L$s$, :'g_fl'), 1, 'r4: editing something else is not blocked');
-- A revoked place is not held.
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'revoked' WHERE group_id = %L AND full_name = 'F2'$s$, :'g_fl'), 1, 'r4: remove one');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_groups SET cap = 1 WHERE id = %L$s$, :'g_fl'), 1, 'r4: cap 1 is fine once only one place is held');
-- And the insert side still holds: cap 1, 1 held.
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, full_name) VALUES (%L, 'F3')$s$, :'g_fl'), 'P0001', 'r4: insert side still refuses at the cap');
RESET ROLE;
-- Locking: the cap trigger takes the group row lock, like the insert-side trigger (checked in the function body).
SELECT public.expect_true($q$SELECT prosrc ILIKE '%FOR UPDATE%' FROM pg_proc WHERE proname = 'ops_access_groups_cap_floor'$q$, 'r4: the cap floor locks the group row');
DELETE FROM public.ops_access_members WHERE group_id = :'g_fl';
DELETE FROM public.ops_access_groups WHERE id = :'g_fl';
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);

-- ── 6g. r5: the guard's "this is one of my RPCs" marker cannot be forged ──
-- Up to r4 the guard read a GUC (app.ops_access_rpc) that any session can set
-- with set_config. A signed-in user with a direct SQL session could set it,
-- insert a forged active row with stamps, and get the alarm.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);   -- a ministry leader
SELECT set_config('app.ops_access_rpc', 'on', false);                                          -- the old forge
INSERT INTO public.ops_access_members (group_id, user_id, full_name, status, signed_at, signed_name, conditions_version,
    walkthrough_at, walkthrough_by, walkthrough_by_name, face_enrolled_at, face_enrolled_by, face_enrolled_by_name)
  VALUES (:'g_men', '99999999-9999-9999-9999-999999999999', 'Forge Fiona', 'active', now(), 'Forge', 'v',
    now(), 'abababab-abab-abab-abab-abababababab', 'Other', now(), 'abababab-abab-abab-abab-abababababab', 'Other')
  RETURNING id AS m_forge \gset
SELECT public.expect_true(format($s$SELECT status = 'pending' AND signed_at IS NULL AND walkthrough_at IS NULL AND walkthrough_by IS NULL
  AND face_enrolled_at IS NULL AND face_enrolled_by IS NULL FROM public.ops_access_members WHERE id = %L$s$, :'m_forge'),
  'r5: a forged "active, stamped" insert (GUC set) lands pending with no stamps');
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$, 'r5: the forged row gives no alarm');
-- An admin with the same forge cannot write stamps onto an existing row either.
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT set_config('app.ops_access_rpc', 'on', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET walkthrough_at = now(), walkthrough_by = 'abababab-abab-abab-abab-abababababab' WHERE id = %L$s$, :'m_forge'),
  '42501', 'r5: forged GUC + stamp update is refused (walkthrough)');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET signed_at = now(), face_enrolled_at = now(), face_enrolled_by = 'abababab-abab-abab-abab-abababababab' WHERE id = %L$s$, :'m_forge'),
  '42501', 'r5: forged GUC + stamp update is refused (signed/face)');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active', walkthrough_at = now(), walkthrough_by = 'abababab-abab-abab-abab-abababababab' WHERE id = %L$s$, :'m_forge'),
  '42501', 'r5: forged GUC + status active + stamps is refused');
SELECT public.expect_true(format($s$SELECT status = 'pending' AND walkthrough_at IS NULL FROM public.ops_access_members WHERE id = %L$s$, :'m_forge'), 'r5: nothing changed');
-- The marker table itself is closed to the app roles.
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_rpc_ctx (xid, member_id) VALUES (txid_current(), %L)$s$, :'m_forge'), '42501', 'r5: authenticated cannot write the marker table');
SELECT public.expect_error($s$SELECT 1 FROM public.ops_access_rpc_ctx$s$, '42501', 'r5: authenticated cannot read the marker table');
SELECT public.expect_error($s$DELETE FROM public.ops_access_rpc_ctx$s$, '42501', 'r5: authenticated cannot clear the marker table');
RESET ROLE;
SET ROLE anon;
SELECT public.expect_error($s$SELECT 1 FROM public.ops_access_rpc_ctx$s$, '42501', 'r5: anon cannot read the marker table');
RESET ROLE;
SET ROLE service_role;
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_rpc_ctx (xid, member_id) VALUES (txid_current(), %L)$s$, :'m_forge'), '42501', 'r5: nor the service role');
RESET ROLE;
-- The real RPCs still work end to end, and leave no marker behind.
SET ROLE authenticated;
SELECT set_config('app.ops_access_rpc', 'off', false);
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_forge'), 1, 'r5: another admin approves the (pending) row');
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.ops_access_sign(:'m_forge'::uuid, 'Fiona', 'Fiona', 'v', '10.0.0.1');
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.ops_access_tick_walkthrough(:'m_forge'::uuid);
SELECT public.ops_access_mark_face(:'m_forge'::uuid);
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_true(format($s$SELECT status = 'active' AND public.ops_access_alarm_allowed(auth.uid()) FROM public.ops_access_members WHERE id = %L$s$, :'m_forge'),
  'r5: the real RPCs (sign, walkthrough, face) still onboard a person');
RESET ROLE;
SELECT public.expect_count('SELECT 1 FROM public.ops_access_rpc_ctx', 0, 'r5: the RPCs leave no marker behind');
SELECT set_config('app.ops_access_rpc', 'off', false);
SELECT set_config('request.jwt.claim.sub', '', false);
DELETE FROM public.ops_access_members WHERE id = :'m_forge';

-- ── 6h. r6: walkthrough sign-off permission, and reinstating redoes onboarding ──
-- Holders (seeded above): a1, a2, he, gid, hal, ida. Not: Dee, Uma, Lea, Xan.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
INSERT INTO public.ops_access_members (group_id, user_id, full_name, sponsor_id, status)
  VALUES (:'g_lt', '11111111-1111-1111-1111-111111111111', 'Lea R6', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'pending') RETURNING id AS m_lea \gset
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$, 'abababab-abab-abab-abab-abababababab', :'m_lea'), 1, 'r6 setup: Lea approved');
RESET ROLE;
SET ROLE authenticated;
-- A non-holder can't sign off their own walkthrough …
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.expect_true($s$SELECT NOT public.can_signoff_ops_access_walkthrough()$s$, 'r6: Lea does not hold walkthrough_signoff');
SELECT public.expect_error(format($s$SELECT public.ops_access_tick_walkthrough(%L)$s$, :'m_lea'), '42501', 'r6: a non-holder self-tick is refused');
-- … nor anyone else's, even when fully onboarded with the alarm (Uma).
SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
SELECT public.expect_true($s$SELECT public.ops_access_alarm_allowed(auth.uid()) AND NOT public.can_signoff_ops_access_walkthrough()$s$, 'r6: Uma is onboarded but not a holder');
SELECT public.expect_error(format($s$SELECT public.ops_access_tick_walkthrough(%L)$s$, :'m_lea'), '42501', 'r6: a non-holder (onboarded member) ticking someone else is refused');
-- An access admin without the key can't either.
RESET ROLE;
DELETE FROM public.user_permissions WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
   AND permission_id = (SELECT id FROM public.permissions WHERE key = 'operations.access.walkthrough_signoff');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_error(format($s$SELECT public.ops_access_tick_walkthrough(%L)$s$, :'m_lea'), '42501', 'r6: an admin without walkthrough_signoff cannot sign off');
RESET ROLE;
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id FROM public.permissions WHERE key = 'operations.access.walkthrough_signoff';
-- A holder signs off someone else.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', false);
SELECT public.ops_access_tick_walkthrough(:'m_lea'::uuid);
SELECT public.expect_true(format($s$SELECT walkthrough_by = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r6: a holder ticks someone else');
RESET ROLE;
-- 487: a holder sees every row (to sign off), a non-holder leader only theirs.
SELECT count(*) AS total_members FROM public.ops_access_members \gset
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.expect_true(format($s$SELECT count(*) < %s FROM public.ops_access_members$s$, :'total_members'), 'r6: a non-holder leader does not see every row');
RESET ROLE;
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT '11111111-1111-1111-1111-111111111111', id FROM public.permissions WHERE key = 'operations.access.walkthrough_signoff';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.expect_true(format($s$SELECT count(*) = %s FROM public.ops_access_members$s$, :'total_members'), 'r6: a walkthrough_signoff holder sees every row (487)');
RESET ROLE;
DELETE FROM public.user_permissions WHERE user_id = '11111111-1111-1111-1111-111111111111'
   AND permission_id = (SELECT id FROM public.permissions WHERE key = 'operations.access.walkthrough_signoff');
-- The guard refuses a walkthrough stamp by a non-holder on the service path too.
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET walkthrough_at = now(), walkthrough_by = %L WHERE id = %L$s$,
  '33333333-3333-3333-3333-333333333333', :'m_lea'), '42501', 'r6: service role cannot stamp a walkthrough by a non-holder');
RESET ROLE;
-- A holder self-tick is allowed (Gideon, Hal above); losing the key switches a self-signed row off.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a', false);
SELECT public.expect_true($s$SELECT public.ops_access_alarm_allowed(auth.uid())$s$, 'r6: Hal (self-signed walkthrough) has the alarm');
SELECT public.expect_true($s$SELECT public.ops_access_walkthrough_signoff_ids() = ARRAY['4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a'::uuid]$s$, 'r6: a non-admin holder sees only their own id');
RESET ROLE;
DELETE FROM public.user_permissions WHERE user_id = '4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a'
   AND permission_id = (SELECT id FROM public.permissions WHERE key = 'operations.access.walkthrough_signoff');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a', false);
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$, 'r6: revoking walkthrough_signoff switches a self-signed row off (face_enrol kept)');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
UPDATE public.ops_access_members SET reason = 'touch' WHERE id = :'m_hal';
SELECT public.expect_true(format($s$SELECT status = 'approved' FROM public.ops_access_members WHERE id = %L$s$, :'m_hal'), 'r6: and the stored status drops to approved on the next write');
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT '4a4a4a4a-4a4a-4a4a-4a4a-4a4a4a4a4a4a', id FROM public.permissions WHERE key = 'operations.access.walkthrough_signoff';
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_true($s$SELECT cardinality(public.ops_access_walkthrough_signoff_ids()) = 0$s$, 'r6: a plain user learns no sign-off ids');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_true($s$SELECT cardinality(public.ops_access_walkthrough_signoff_ids()) = 6$s$, 'r6: an admin sees every sign-off holder');
RESET ROLE;
SET ROLE anon;
SELECT public.expect_error($s$SELECT public.ops_access_walkthrough_signoff_ids()$s$, '42501', 'r6: anon cannot list sign-off holders');
RESET ROLE;

-- Reinstating can't skip redoing onboarding, on any path.
-- Fully onboard Lea (face by he), then remove her.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.ops_access_sign(:'m_lea'::uuid, 'Lea', 'Lea', 'v1', NULL);
SELECT set_config('request.jwt.claim.sub', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', false);
SELECT public.ops_access_mark_face(:'m_lea'::uuid);
SELECT public.expect_true(format($s$SELECT status = 'active' FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r6 setup: Lea active');
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'revoked', revoked_reason = 'failed_lockup' WHERE id = %L$s$, :'m_lea'), 1, 'r6 setup: Lea removed');
-- (1) admin: straight to active, with the stamps "kept" (unchanged in the UPDATE) → approved, stamps gone.
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'active' WHERE id = %L$s$, :'m_lea'), 1, 'r6: admin reinstate straight to active (attempt)');
SELECT public.expect_true(format($s$SELECT status = 'approved' AND walkthrough_at IS NULL AND walkthrough_by IS NULL AND face_enrolled_at IS NULL AND face_enrolled_by IS NULL
  AND signed_at IS NULL AND signed_name IS NULL AND conditions_version IS NULL AND reinstated_at IS NOT NULL
  FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r6/r8: a direct UPDATE to active lands on approved with signature + stamps cleared');
SELECT public.expect_count(format($s$SELECT 1 FROM public.ops_access_acks WHERE member_id = %L$s$, :'m_lea'), 1, 'r8: the old signature stays in the acks history');
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.expect_true($s$SELECT NOT public.ops_access_alarm_allowed(auth.uid())$s$, 'r6: no alarm control after reinstatement');
RESET ROLE;
-- (2) service role: reinstate to active AND write the old stamps (signature included) back in the same UPDATE → still cleared.
-- Lea re-signs first, so there is a signature to re-assert.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.ops_access_sign(:'m_lea'::uuid, 'Lea', 'Lea', 'v1', NULL);
RESET ROLE;
SELECT signed_at AS lea_signed_at, signed_name AS lea_signed_name, conditions_version AS lea_cv FROM public.ops_access_members WHERE id = :'m_lea' \gset
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'revoked' WHERE id = %L$s$, :'m_lea'), 1, 'r6 setup: removed again');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L,
  signed_at = %L, signed_name = %L, conditions_version = %L WHERE id = %L$s$,
  'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', :'lea_signed_at', :'lea_signed_name', :'lea_cv', :'m_lea'), 1,
  'r8: service-role reinstate that re-asserts the old signature (attempt)');
SELECT public.expect_true(format($s$SELECT status = 'approved' AND signed_at IS NULL AND signed_name IS NULL AND conditions_version IS NULL
  FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r8: the service role cannot keep the signature on a reinstatement');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'revoked' WHERE id = %L$s$, :'m_lea'), 1, 'r8 setup: removed again');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'active', decided_by = %L,
  walkthrough_at = now(), walkthrough_by = %L, walkthrough_by_name = 'He', face_enrolled_at = now(), face_enrolled_by = %L, face_enrolled_by_name = 'He'
  WHERE id = %L$s$, 'abababab-abab-abab-abab-abababababab', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', :'m_lea'), 1,
  'r6: service-role reinstate that tries to keep the stamps (attempt)');
SELECT public.expect_true(format($s$SELECT status = 'approved' AND walkthrough_at IS NULL AND walkthrough_by_name IS NULL AND face_enrolled_at IS NULL AND face_enrolled_by_name IS NULL
  FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r6: the service role cannot keep the stamps on a reinstatement either');
RESET ROLE;
-- (2b) r8: an admin SET that re-asserts the old signature values (unchanged, so the stamp check passes) → still cleared.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.ops_access_sign(:'m_lea'::uuid, 'Lea', 'Lea', 'v1', NULL);
RESET ROLE;
SELECT signed_at AS lea_signed_at, signed_name AS lea_signed_name, conditions_version AS lea_cv FROM public.ops_access_members WHERE id = :'m_lea' \gset
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'revoked' WHERE id = %L$s$, :'m_lea'), 1, 'r8 setup: removed again');
SELECT public.expect_true(format($s$SELECT signed_at IS NOT NULL FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r8 setup: revoking alone keeps the signature');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved',
  signed_at = %L, signed_name = %L, conditions_version = %L WHERE id = %L$s$,
  :'lea_signed_at', :'lea_signed_name', :'lea_cv', :'m_lea'), 1, 'r8: admin reinstate re-asserting the old signature values (attempt)');
SELECT public.expect_true(format($s$SELECT status = 'approved' AND signed_at IS NULL AND signed_name IS NULL AND conditions_version IS NULL AND reinstated_at IS NOT NULL
  FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r8: re-asserted signature values are cleared too');
-- Writing a different signature by hand outside the RPC is refused (stamps only via RPC; r8 adds signed_name / conditions_version to the check).
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET signed_name = 'Forged' WHERE id = %L$s$, :'m_lea'), '42501', 'r8: signed_name is RPC-only');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET conditions_version = 'v0' WHERE id = %L$s$, :'m_lea'), '42501', 'r8: conditions_version is RPC-only');
-- reinstated_at can't be written by hand, on any path.
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET reinstated_at = '2000-01-01' WHERE id = %L$s$, :'m_lea'), 1, 'r8: admin tries to set reinstated_at');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
UPDATE public.ops_access_members SET reinstated_at = NULL WHERE id = :'m_lea';
SELECT public.expect_true(format($s$SELECT reinstated_at > now() - interval '1 hour' FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r8: reinstated_at is the guard''s alone (admin and owner writes ignored)');
-- The person can re-sign (no already_signed) and the step shows for them.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
SELECT public.ops_access_sign(:'m_lea'::uuid, 'Lea', 'Lea', 'v1', NULL);
SELECT public.expect_true(format($s$SELECT signed_at IS NOT NULL FROM public.ops_access_members WHERE id = %L$s$, :'m_lea'), 'r8: the person re-signs after reinstatement');
RESET ROLE;
-- (3) admin passing stamps in the reinstating UPDATE is refused outright (stamps only via RPC).
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'abababab-abab-abab-abab-abababababab', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'revoked' WHERE id = %L$s$, :'m_lea'), 1, 'r6 setup: removed a third time');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active', walkthrough_at = now(), walkthrough_by = auth.uid() WHERE id = %L$s$, :'m_lea'),
  '42501', 'r6: an admin cannot reinstate with stamps written by hand');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
DELETE FROM public.ops_access_members WHERE id = :'m_lea';

-- ── 7. Service role (Slack buttons): no self-decide (S3) ──
SELECT set_config('request.jwt.claim.sub', '', false);
INSERT INTO public.ops_access_members (group_id, user_id, full_name, sponsor_id)
  VALUES (:'g_men', '99999999-9999-9999-9999-999999999999', 'Xan Attacker', '11111111-1111-1111-1111-111111111111')
  RETURNING id AS m_xan \gset
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$,
  '99999999-9999-9999-9999-999999999999', :'m_xan'), '42501', 'S3 (r1 attack 6): service role cannot record a self-approval');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$,
  '11111111-1111-1111-1111-111111111111', :'m_xan'), '42501', 'S3: service role cannot record the sponsor deciding');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_xan'),
  '42501', 'S3: service role must say who decided');
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'declined', decided_by = %L WHERE id = %L$s$,
  'abababab-abab-abab-abab-abababababab', :'m_xan'), 1, 'service role records another admin declining');
RESET ROLE;

-- ── 8. Alarm log: only through ops_access_log_alarm(), and only the server (S4, r9 S1) ──
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT public.expect_error($s$INSERT INTO public.ops_access_alarm_log (actor_id, actor_name, command, area, result, mock)
  VALUES (auth.uid(), 'Xan', 'arm', 1, 'ok', false)$s$, '42501', 'S4: no direct INSERT into the alarm log');
SELECT public.expect_error($s$INSERT INTO public.ops_access_alarm_log (actor_id, actor_name, command, area, result)
  VALUES ('33333333-3333-3333-3333-333333333333', 'Uma', 'disarm', 1, 'ok')$s$, '42501', 'S4: cannot forge another actor');
-- r9 S1.4 (Review repro): a signed-in user not on the list could insert unlimited refused rows.
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm('99999999-9999-9999-9999-999999999999'::uuid, 'arm', 1, 'refused', repeat('x', 500), 403, 'alarm', false)
  FROM generate_series(1, 50)$s$, '42501', 'r9 S1.4: an outsider cannot write refused rows through the API');
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm('arm', 1, 'refused', 'spam', 403, 'alarm', false)$s$, NULL,
  'r9 S1.4: the r8 7-argument log function is gone');
-- r9 S1.1 (Review repro): an onboarded person wrote a "real-looking" ok row for themselves.
SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
SELECT public.expect_true($s$SELECT public.ops_access_alarm_allowed(auth.uid())$s$, 'r9 setup: Uma has the alarm');
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm('arm', 1, 'ok', NULL, 200, 'armed', false)$s$, NULL,
  'r9 S1.1: the old self-log call no longer exists');
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm(auth.uid(), 'arm', 1, 'ok', NULL, 200, 'armed', false)$s$, '42501',
  'r9 S1.1: an onboarded person cannot log an ok for themselves');
SELECT public.expect_error($s$SELECT public.ops_access_alarm_allowed_for('33333333-3333-3333-3333-333333333333')$s$, '42501',
  'r9: the internal allowed-for check is not callable by users');
SELECT public.expect_error($s$SELECT public.ops_access_user_name('33333333-3333-3333-3333-333333333333')$s$, '42501',
  'r9: the internal name lookup is not callable by users');
-- r9 S1.2 (Review repro): an onboarded person spoofed the cached alarm state.
SELECT public.expect_error($s$INSERT INTO public.ops_access_alarm_state (area, label, state, updated_at)
  VALUES (1, 'Main (spoofed)', 'armed', now() + interval '1 day')
  ON CONFLICT (area) DO UPDATE SET state = 'armed', label = 'Main (spoofed)', updated_at = now() + interval '1 day'$s$, '42501',
  'r9 S1.2: no direct write to the cached alarm state');
SELECT public.expect_error($s$UPDATE public.ops_access_alarm_state SET state = 'armed'$s$, '42501', 'r9 S1.2: no direct update of the cached state');
SELECT public.expect_error($s$DELETE FROM public.ops_access_alarm_state$s$, '42501', 'r9 S1.2: no direct delete of the cached state');
SELECT public.expect_error($s$SELECT public.ops_access_set_area_state(auth.uid(), 1, 'armed', 'Main (spoofed)')$s$, '42501',
  'r9 S1.2: the state RPC is server-only');
SELECT public.expect_count($q$SELECT 1 FROM pg_policies WHERE tablename = 'ops_access_alarm_state' AND cmd <> 'SELECT'$q$, 0,
  'r9 S1.2: no write policy on the cached state');
SELECT public.expect_error($s$UPDATE public.ops_access_alarm_log SET result = 'refused'$s$, '42501', 'alarm log is append-only');
SELECT public.expect_error($s$DELETE FROM public.ops_access_alarm_log$s$, '42501', 'alarm log cannot be deleted from');
RESET ROLE;
SET ROLE anon;
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm('99999999-9999-9999-9999-999999999999'::uuid, 'arm', 1, 'refused', NULL, NULL, NULL, NULL)$s$, '42501',
  'r9: anon cannot log');
RESET ROLE;

-- The server (service role, no session) logs with the actor it verified.
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm('99999999-9999-9999-9999-999999999999'::uuid, 'arm', 1, 'ok', 'forged', 200, 'armed', false)$s$, '42501',
  'S4: someone without alarm permission cannot have an ok logged, even by the server');
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm(NULL, 'arm', 1, 'refused', NULL, NULL, NULL, false)$s$, '22023', 'r9: the actor is required');
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm('12121212-1212-1212-1212-121212121212'::uuid, 'arm', 1, 'refused', NULL, NULL, NULL, false)$s$, '22023',
  'r9: the actor must be a Hub user');
SELECT public.ops_access_log_alarm('99999999-9999-9999-9999-999999999999'::uuid, 'disarm', 1, 'refused', 'Not onboarded', NULL, NULL, true);
SELECT public.ops_access_log_alarm('99999999-9999-9999-9999-999999999999'::uuid, 'open-sesame', -5, 'refused', 'Unknown command', NULL, NULL, NULL);
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_log WHERE actor_id = '99999999-9999-9999-9999-999999999999' AND mock
  AND actor_name = 'Xan Attacker'$s$, 2, 'S4: refusals logged with the verified actor and their Hub name');
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_log WHERE command = 'unknown' AND area = 0$s$, 1,
  'unknown command logged as a refusal');
SELECT public.ops_access_log_alarm('33333333-3333-3333-3333-333333333333'::uuid, 'arm', 1, 'ok', NULL, 200, 'armed', false);
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_log WHERE actor_id = '33333333-3333-3333-3333-333333333333' AND result = 'ok'
  AND olarm_status = 200 AND state_after = 'armed' AND NOT mock AND actor_name = 'Uma Person'$s$, 1,
  'the server logs an ok for an onboarded person (Olarm status, state read back, live)');
SELECT public.ops_access_log_alarm('33333333-3333-3333-3333-333333333333'::uuid, 'sleep', 1, 'unconfirmed', 'Asked sleep; alarm shows notready', 200, 'notready', false);
SELECT public.ops_access_log_alarm('33333333-3333-3333-3333-333333333333'::uuid, 'disarm', 1, 'error', 'Olarm said 401', 99999, 'hacked', false);
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_log WHERE actor_id = '33333333-3333-3333-3333-333333333333' AND command = 'sleep' AND result = 'unconfirmed' AND state_after = 'notready'$s$, 1,
  'r8: sleep + unconfirmed logged with the state read back');
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_log WHERE actor_id = '33333333-3333-3333-3333-333333333333' AND result = 'error' AND olarm_status IS NULL AND state_after IS NULL$s$, 1,
  'r8: out-of-range HTTP status and unknown states are dropped');
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm('33333333-3333-3333-3333-333333333333'::uuid, 'arm', 1, 'maybe', NULL, NULL, NULL, false)$s$, '22023', 'r8: unknown result refused');
SELECT public.expect_error($s$SELECT public.ops_access_log_alarm('99999999-9999-9999-9999-999999999999'::uuid, 'disarm', 1, 'unconfirmed', NULL, 200, 'disarmed', false)$s$, '42501',
  'r8: someone without alarm permission cannot have an unconfirmed logged either');
-- N4: areas outside 1–8 are stored as 0 (the server maps anything outside OLARM_AREAS to 0 first).
SELECT public.ops_access_log_alarm('33333333-3333-3333-3333-333333333333'::uuid, 'arm', 99, 'refused', 'Unknown area', NULL, NULL, false);
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_log WHERE actor_id = '33333333-3333-3333-3333-333333333333' AND area > 8$s$, 0,
  'r9 N4: area 99 is never stored');
SELECT public.expect_error($s$INSERT INTO public.ops_access_alarm_log (actor_id, actor_name, command, area, result) VALUES (NULL, 'x', 'arm', 9, 'refused')$s$, '23514',
  'r9 N4: the table itself refuses area 9');
-- S1.4: refusals are capped per person (20 per 10 minutes) and detail at 200 characters.
SELECT public.ops_access_log_alarm('99999999-9999-9999-9999-999999999999'::uuid, 'arm', 1, 'refused', repeat('x', 500), 403, 'alarm', false)
  FROM generate_series(1, 50);
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_log WHERE actor_id = '99999999-9999-9999-9999-999999999999' AND result = 'refused'$s$, 20,
  'r9 S1.4: 50 refusals in a row store 20 (cap per person per 10 minutes)');
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_log WHERE length(detail) > 200$s$, 0, 'r9 S1.4: detail capped at 200 characters');
SELECT public.expect_true($s$SELECT public.ops_access_log_alarm('99999999-9999-9999-9999-999999999999'::uuid, 'arm', 1, 'refused', NULL, NULL, NULL, false) IS NULL$s$,
  'r9 S1.4: over the cap the row is dropped quietly (NULL, no error)');
-- The cached state: server-only, areas 1–8, alarm-allowed actor, label kept unless given.
SELECT public.expect_error($s$SELECT public.ops_access_set_area_state('99999999-9999-9999-9999-999999999999'::uuid, 1, 'armed', 'X')$s$, '42501',
  'r9: the state is only cached for an alarm-allowed actor');
SELECT public.expect_error($s$SELECT public.ops_access_set_area_state('33333333-3333-3333-3333-333333333333'::uuid, 9, 'armed', NULL)$s$, '22023', 'r9 N4: area 9 refused');
SELECT public.expect_error($s$SELECT public.ops_access_set_area_state('33333333-3333-3333-3333-333333333333'::uuid, 1, 'hacked', NULL)$s$, '22023', 'r9: unknown state refused');
SELECT public.ops_access_set_area_state('33333333-3333-3333-3333-333333333333'::uuid, 1, 'armed', 'Main hall');
SELECT public.ops_access_set_area_state('33333333-3333-3333-3333-333333333333'::uuid, 1, 'disarmed', NULL);
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_alarm_state WHERE area = 1 AND state = 'disarmed' AND label = 'Main hall'
  AND updated_at <= clock_timestamp()$s$, 1, 'r9: the server caches the state; the label stays when none is given');
RESET ROLE;
DELETE FROM public.ops_access_alarm_state;
DELETE FROM public.ops_access_alarm_log WHERE actor_id = '99999999-9999-9999-9999-999999999999' AND detail LIKE 'xxx%';

-- ── 8b. r8/r9: Olarm call budget (server-only; reads on their own budget) ──
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d', false);
SELECT public.expect_true($s$SELECT public.ops_access_alarm_allowed(auth.uid())$s$, 'r8 setup: Gideon has the alarm');
-- r9 S1.3 (Review repro): an onboarded person called claim('read') every 20 s and starved every press, untraced.
SELECT public.expect_error($s$SELECT public.ops_access_olarm_claim('read')$s$, NULL, 'r9 S1.3: the r8 1-argument claim is gone');
SELECT public.expect_error($s$SELECT public.ops_access_olarm_claim(auth.uid(), 'read')$s$, '42501', 'r9 S1.3: users cannot take a slot through the API');
SELECT public.expect_error($s$SELECT public.ops_access_olarm_claim(auth.uid(), 'action')$s$, '42501', 'r9 S1.3: nor an action slot');
SELECT public.expect_error($s$SELECT * FROM public.ops_access_olarm_throttle$s$, '42501', 'r8: the throttle table is not readable');
SELECT public.expect_error($s$UPDATE public.ops_access_olarm_throttle SET last_call_at = NULL$s$, '42501', 'r8: the throttle cannot be reset by a user');
RESET ROLE;
SET ROLE anon;
SELECT public.expect_error($s$SELECT public.ops_access_olarm_claim('9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d'::uuid, 'read')$s$, '42501', 'r8: anon has no Olarm slot');
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT public.expect_error($s$SELECT * FROM public.ops_access_olarm_throttle$s$, '42501', 'r8: not even the service role reads the throttle directly');
SELECT public.expect_error($s$SELECT public.ops_access_olarm_claim('99999999-9999-9999-9999-999999999999'::uuid, 'action')$s$, '42501', 'r8: no Olarm slot without alarm permission');
SELECT public.expect_error($s$SELECT public.ops_access_olarm_claim('99999999-9999-9999-9999-999999999999'::uuid, 'read')$s$, '42501', 'r8: no read slot without alarm permission either');
SELECT public.expect_error($s$SELECT public.ops_access_olarm_claim(NULL, 'read')$s$, '42501', 'r9: no actor, no slot');
SELECT public.expect_error($s$SELECT public.ops_access_olarm_claim('9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d'::uuid, 'reboot')$s$, '22023', 'r8: unknown slot kind refused');
-- r9 S2 (Review repro O3): read, then a press 1 s later. r8 said busy; now the press goes straight through.
SELECT public.expect_true($s$SELECT (public.ops_access_olarm_claim('9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d'::uuid, 'read') ->> 'ok')::boolean$s$, 'r9 S2: page-open read gets a read slot');
SELECT pg_sleep(1);
SELECT public.expect_true($s$SELECT (public.ops_access_olarm_claim('9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d'::uuid, 'action') ->> 'ok')::boolean$s$,
  'r9 S2: a press right after the same person''s page-open read is NOT blocked');
SELECT public.expect_true($s$SELECT public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'read') @> '{"ok": false, "reason": "busy"}'$s$,
  'r9 S2: a second read inside 20 s is refused (shared read budget)');
SELECT public.expect_true($s$SELECT public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'action') @> '{"ok": false, "reason": "busy"}'$s$,
  'r8: a second press inside 20 s is refused (global action slot)');
SELECT public.expect_true($s$SELECT (public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'action') ->> 'retry_after')::int BETWEEN 1 AND 20$s$, 'r8: busy says how long to wait');
RESET ROLE;
-- S1.3: the throttle records who took each slot.
SELECT public.expect_count($s$SELECT 1 FROM public.ops_access_olarm_throttle WHERE last_by = '9d9d9d9d-9d9d-9d9d-9d9d-9d9d9d9d9d9d'
  AND last_call_at IS NOT NULL$s$, 2, 'r9 S1.3: both slots record Gideon as the last caller');
-- S2: a fresh cached state means no read is needed (shared cache).
UPDATE public.ops_access_olarm_throttle SET last_call_at = NULL;
SET ROLE service_role;
SELECT public.ops_access_set_area_state('dededede-dede-dede-dede-dededededede'::uuid, 1, 'armed', NULL);
SELECT public.expect_true($s$SELECT public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'read') @> '{"ok": false, "reason": "fresh"}'$s$,
  'r9 S2: the cache was refreshed under 20 s ago, so no read is made');
RESET ROLE;
UPDATE public.ops_access_alarm_state SET updated_at = clock_timestamp() - interval '25 seconds';
SET ROLE service_role;
SELECT public.expect_true($s$SELECT (public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'read') ->> 'ok')::boolean$s$,
  'r9 S2: an older cache gets refreshed');
-- Global: the action slot is shared by everyone.
RESET ROLE;
UPDATE public.ops_access_olarm_throttle SET last_call_at = clock_timestamp() - interval '5 seconds' WHERE kind = 'action';
SET ROLE service_role;
SELECT public.expect_true($s$SELECT public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'action') @> '{"ok": false, "reason": "busy"}'$s$, 'r8: the action slot is global, not per user');
RESET ROLE;
UPDATE public.ops_access_olarm_throttle SET last_call_at = clock_timestamp() - interval '21 seconds';
SET ROLE service_role;
SELECT public.expect_true($s$SELECT (public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'action') ->> 'ok')::boolean$s$, 'r8: after 20 s the slot is free again');
-- r9 S2: presses that were refused (busy, limit) don't count against the person; presses that reached Olarm do.
SELECT public.ops_access_log_alarm('dededede-dede-dede-dede-dededededede'::uuid, 'disarm', 1, 'refused', 'Rate limited', NULL, NULL, false) FROM generate_series(1, 6);
RESET ROLE;
UPDATE public.ops_access_olarm_throttle SET last_call_at = NULL;
SET ROLE service_role;
SELECT public.expect_true($s$SELECT (public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'action') ->> 'ok')::boolean$s$,
  'r9 S2: six blocked presses do not use up the person''s limit');
SELECT public.ops_access_log_alarm('dededede-dede-dede-dede-dededededede'::uuid, 'arm', 1, 'ok', NULL, 200, 'armed', false);
SELECT public.ops_access_log_alarm('dededede-dede-dede-dede-dededededede'::uuid, 'disarm', 1, 'error', 'timeout', NULL, NULL, false);
SELECT public.ops_access_log_alarm('dededede-dede-dede-dede-dededededede'::uuid, 'stay', 1, 'unconfirmed', 'notready', 200, 'notready', false);
SELECT public.ops_access_log_alarm('dededede-dede-dede-dede-dededededede'::uuid, 'arm', 1, 'ok', NULL, 200, 'armed', false);
RESET ROLE;
UPDATE public.ops_access_olarm_throttle SET last_call_at = NULL;
SET ROLE service_role;
SELECT public.expect_true($s$SELECT public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'action') @> '{"ok": false, "reason": "user_limit"}'$s$,
  'r8/r9: per-person limit: 4 presses that reached Olarm in 2 minutes');
RESET ROLE;
DELETE FROM public.ops_access_alarm_state;
SET ROLE service_role;
SELECT public.expect_true($s$SELECT (public.ops_access_olarm_claim('dededede-dede-dede-dede-dededededede'::uuid, 'read') ->> 'ok')::boolean$s$, 'r8: the per-person limit is for presses; a read still gets its slot');
RESET ROLE;
UPDATE public.ops_access_olarm_throttle SET last_call_at = NULL;

-- ── 9. Caps: predetermined groups exempt; a new group defaults to 3 ──
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_men', 'Two');
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_men', 'Three');
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_men', 'Four');
SELECT public.expect_true(format($s$SELECT count(*) >= 3 FROM public.ops_access_members WHERE group_id = %L$s$, :'g_men'), 'r3: Missio Men has no cap');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
INSERT INTO public.ops_access_groups (name, kind) VALUES ('Temp group', 'sponsored') RETURNING id AS g_tmp \gset
SELECT public.expect_true(format($s$SELECT cap = 3 FROM public.ops_access_groups WHERE id = %L$s$, :'g_tmp'), 'r3: a new (non-predetermined) group defaults to a cap of 3');
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_tmp', 'T1');
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_tmp', 'T2');
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_tmp', 'T3');
SELECT public.expect_error(format($s$INSERT INTO public.ops_access_members (group_id, full_name) VALUES (%L, 'T4')$s$,
  :'g_tmp'), 'P0001', 'cap of 3 holds on a capped group');
SELECT set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', false);
SELECT public.expect_rows(format($s$UPDATE public.ops_access_groups SET cap = NULL WHERE id = %L$s$, :'g_tmp'), 1, 'an admin makes it exempt (NULL)');
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
INSERT INTO public.ops_access_members (group_id, full_name) VALUES (:'g_tmp', 'T4');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
DELETE FROM public.users WHERE id = '33333333-3333-3333-3333-333333333333';
SELECT public.expect_true(format($s$SELECT user_id IS NULL AND status = 'approved' FROM public.ops_access_members WHERE id = %L$s$, :'m_uma'),
  'deleting the user unlinks the row and switches the alarm off');

-- ── 6i. r7 (Review S1): a service-path decision must name its own decider ──
-- A revoked row that user A decided before. A service_role SET status='approved'
-- with no decided_by must not record A (with a fresh timestamp) as the reinstater.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', false);
INSERT INTO public.ops_access_members (group_id, user_id, full_name, sponsor_id, status, decided_by, decided_by_name, decided_at, revoked_at, revoked_reason)
  VALUES (:'g_women', 'dededede-dede-dede-dede-dededededede', 'Dee R7 revoked', '11111111-1111-1111-1111-111111111111', 'revoked',
          'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ada AdminOne', now() - interval '30 days', now() - interval '1 day', 'failed_lockup') RETURNING id AS m_r7 \gset
SET ROLE service_role;
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved' WHERE id = %L$s$, :'m_r7'), '42501',
  'r7 S1: service revoked -> approved with no decided_by does not inherit the old decider');
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'active' WHERE id = %L$s$, :'m_r7'), '42501',
  'r7 S1: service revoked -> active with no decided_by is refused too');
SELECT public.expect_true(format($s$SELECT status = 'revoked' AND decided_by = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid
  AND decided_at < now() - interval '29 days' FROM public.ops_access_members WHERE id = %L$s$, :'m_r7'), 'r7 S1: the refused decision left the row as it was');
-- Explicitly repeating the old decider is not a new decision either.
SELECT public.expect_error(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L WHERE id = %L$s$,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', :'m_r7'), '42501', 'r7 S1: service passing the same (old) decider is refused');
-- A new decider passes and is recorded.
SELECT public.expect_rows(format($s$UPDATE public.ops_access_members SET status = 'approved', decided_by = %L, decided_by_name = 'Abe AdminTwo' WHERE id = %L$s$,
  'abababab-abab-abab-abab-abababababab', :'m_r7'), 1, 'r7 S1: service reinstates with a new decider');
SELECT public.expect_true(format($s$SELECT status = 'approved' AND decided_by = 'abababab-abab-abab-abab-abababababab'::uuid
  AND decided_at > now() - interval '1 minute' AND revoked_at IS NULL FROM public.ops_access_members WHERE id = %L$s$, :'m_r7'), 'r7 S1: the new decider is recorded, revoked marks cleared');
RESET ROLE;
DELETE FROM public.ops_access_members WHERE id = :'m_r7';

-- ── 10. Rollbacks run clean and leave nothing behind ──
\ir ../rollbacks/487_ops_building_access_rls.sql
\ir ../rollbacks/486_ops_building_access.sql
SELECT public.expect_count($q$SELECT 1 FROM pg_proc WHERE proname LIKE 'ops_access%' OR proname IN
  ('can_sponsor_ops_access', 'is_ops_access_admin', 'can_enrol_ops_access_face')$q$, 0, 'rollback drops every function');
SELECT public.expect_count($q$SELECT 1 FROM pg_class WHERE relname LIKE 'ops_access%' AND relkind = 'r'$q$, 0, 'rollback drops every table (incl. the r5 marker table)');
SELECT public.expect_count($q$SELECT 1 FROM public.permissions WHERE key LIKE 'operations.access.%'$q$, 0, 'rollback removes the keys');
SELECT public.expect_count($q$SELECT 1 FROM public.user_permissions$q$, 0, 'rollback removes the grants first');

\echo 'ops_building_access_rls: all checks passed'
