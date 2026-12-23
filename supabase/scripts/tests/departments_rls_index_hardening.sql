-- supabase/scripts/tests/departments_rls_index_hardening.sql
-- Tests for 538_departments_rls_index_hardening.sql.
-- LOCAL ONLY: never run against prod or preview (preview shares the prod DB).
--
-- One command, from the repo root, on a fresh empty PG 17 database. The
-- committed stub next to this file builds the schema and seed, then runs
-- this file for each phase (before, after, after_reapply, rolledback):
--   psql -X -d <fresh_db> -v ON_ERROR_STOP=1 -f supabase/scripts/tests/departments_rls_index_hardening_stub.sql
--   psql -X -d <fresh_db> -v ON_ERROR_STOP=1 -v ops_access=0 -f supabase/scripts/tests/departments_rls_index_hardening_stub.sql
--
-- Seed personas (uuid suffix): 01 super_admin, 02 admin, 03 events_admin,
-- 04 plain staff, 05 point leader (also staff), 06 contacts.read holder,
-- 07 contacts.view holder, 08 comms_admin, 09 ops team, 0a ops item owner,
-- 0b visiting-team host, 0c hospitality, 0d ministry leader (not point),
-- 0e plain member, 0f student linked to contact 3, 10 inactive point leader,
-- 11 point leader of an inactive ministry, 12 pending point leader,
-- 13 events.view holder (also staff), 14 event-scoped events.view holder.

\if :{?phase}
\else
\echo 'Pass -v phase=before|after|after_reapply|rolledback'
\quit
\endif

CREATE SCHEMA IF NOT EXISTS t;

CREATE OR REPLACE FUNCTION t.as_user(p_uid text, p_role text DEFAULT 'authenticated') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid, ''), true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
END $$;

-- Rows a statement touches, as the current role. DENIED = missing grant.
CREATE OR REPLACE FUNCTION t.probe(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; ids text;
BEGIN
  IF p_sql ~* '^\s*select' THEN
    BEGIN
      EXECUTE 'select coalesce(string_agg(x::text, '','' order by x::text), '''') from (' || p_sql || ') s(x)' INTO ids;
    EXCEPTION WHEN insufficient_privilege THEN RETURN 'DENIED';
    END;
    RETURN ids;
  END IF;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0999', MESSAGE = 'probe_rollback:' || n;
  EXCEPTION
    WHEN SQLSTATE 'P0999' THEN RETURN 'ROWS:' || split_part(SQLERRM, ':', 2);
    WHEN insufficient_privilege THEN
      IF SQLERRM LIKE '%row-level security%' THEN RETURN 'RLS'; ELSE RETURN 'DENIED'; END IF;
    WHEN check_violation THEN RETURN 'CHECK:' || SQLERRM;
  END;
END $$;

CREATE TABLE IF NOT EXISTS t.results (phase text, persona text, probe text, result text);
CREATE TABLE IF NOT EXISTS t.checks (phase text, name text, ok boolean, detail text);

CREATE OR REPLACE FUNCTION t.run(p_phase text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  u record;
  p record;
  v_res text;
BEGIN
  FOR u IN SELECT * FROM (VALUES
    ('super_admin','00000000-0000-0000-0000-000000000001','authenticated'),
    ('admin','00000000-0000-0000-0000-000000000002','authenticated'),
    ('events_admin','00000000-0000-0000-0000-000000000003','authenticated'),
    ('staff_plain','00000000-0000-0000-0000-000000000004','authenticated'),
    ('point_leader','00000000-0000-0000-0000-000000000005','authenticated'),
    ('contacts_read','00000000-0000-0000-0000-000000000006','authenticated'),
    ('contacts_view','00000000-0000-0000-0000-000000000007','authenticated'),
    ('comms_admin','00000000-0000-0000-0000-000000000008','authenticated'),
    ('ops_team','00000000-0000-0000-0000-000000000009','authenticated'),
    ('item_owner','00000000-0000-0000-0000-00000000000a','authenticated'),
    ('vt_host','00000000-0000-0000-0000-00000000000b','authenticated'),
    ('hospitality','00000000-0000-0000-0000-00000000000c','authenticated'),
    ('ministry_leader','00000000-0000-0000-0000-00000000000d','authenticated'),
    ('member','00000000-0000-0000-0000-00000000000e','authenticated'),
    ('student_own_contact','00000000-0000-0000-0000-00000000000f','authenticated'),
    ('inactive_point_leader','00000000-0000-0000-0000-000000000010','authenticated'),
    ('inactive_ministry_point_leader','00000000-0000-0000-0000-000000000011','authenticated'),
    ('pending_point_leader','00000000-0000-0000-0000-000000000012','authenticated'),
    ('events_view','00000000-0000-0000-0000-000000000013','authenticated'),
    ('events_view_scoped','00000000-0000-0000-0000-000000000014','authenticated'),
    ('anon',NULL,'anon')
  ) v(persona, uid, role)
  LOOP
    FOR p IN SELECT * FROM (VALUES
      ('contacts.select', 'select id from public.contacts'),
      ('contact_emails.select', 'select contact_id from public.contact_emails'),
      ('contact_phones.select', 'select contact_id from public.contact_phones'),
      ('contact_labels.select', 'select contact_id from public.contact_labels'),
      ('ops_items.select', 'select id from public.ops_items'),
      ('ops_items.update_owned_by_a', 'update public.ops_items set details = ''probe'' where id = ''40000000-0000-0000-0000-000000000001'''),
      ('ops_item_updates.select', 'select item_id from public.ops_item_updates'),
      ('ops_item_updates.insert_on_a', 'insert into public.ops_item_updates (item_id, author_user_id, kind) values (''40000000-0000-0000-0000-000000000001'', auth.uid(), ''note'')'),
      ('visiting_teams.select', 'select id from public.visiting_teams'),
      ('visiting_teams.update_hosted_by_b', 'update public.visiting_teams set notes = ''probe'' where id = ''50000000-0000-0000-0000-000000000001'''),
      ('ops_room_messages.insert_self', 'insert into public.ops_room_messages (room_id, sent_by, body) values (''60000000-0000-0000-0000-000000000001'', auth.uid(), ''probe'')'),
      ('ops_room_messages.insert_other', 'insert into public.ops_room_messages (room_id, sent_by, body) values (''60000000-0000-0000-0000-000000000001'', ''00000000-0000-0000-0000-000000000004'', ''probe'')'),
      ('ops_room_message_recipients.insert_msg_by_c', 'insert into public.ops_room_message_recipients (message_id, name, why, delivered) values (''70000000-0000-0000-0000-000000000001'', ''stub'', ''resident'', false)'),
      ('staff_ministries.select', 'select id from public.staff_ministries'),
      ('staff_ministries.update', 'update public.staff_ministries set description = ''probe'' where slug = ''stub_dept'''),
      ('staff_ministry_members.select', 'select user_id from public.staff_ministry_members'),
      ('staff_ministry_members.update', 'update public.staff_ministry_members set role_title = ''probe'' where user_id = ''00000000-0000-0000-0000-00000000000e'''),
      ('staff_ministry_subcategories.select', 'select id from public.staff_ministry_subcategories'),
      ('staff_ministry_member_subcategories.select', 'select membership_id from public.staff_ministry_member_subcategories'),
      ('staff_ministry_membership_history.select', 'select user_id from public.staff_ministry_membership_history')
    ) q(probe, sql)
    LOOP
      PERFORM t.as_user(u.uid, u.role);
      v_res := t.probe(p.sql);
      RESET ROLE;
      INSERT INTO t.results VALUES (p_phase, u.persona, p.probe, v_res);
    END LOOP;
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA t TO authenticated, anon;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO authenticated, anon;

\echo 'phase:' :phase
DELETE FROM t.results WHERE phase = :'phase';
DELETE FROM t.checks WHERE phase = :'phase';
SELECT t.run(:'phase');

CREATE TABLE IF NOT EXISTS t.phase (id boolean PRIMARY KEY DEFAULT true CHECK (id), phase text);
INSERT INTO t.phase (id, phase) VALUES (true, :'phase')
  ON CONFLICT (id) DO UPDATE SET phase = excluded.phase;

DO $assert$
DECLARE
  v_phase text;
  v_n int;
  v_bad text;
  r record;
  v_before timestamptz;
  v_after timestamptz;
  v_res text;
  c_all text := '10000000-0000-0000-0000-000000000001,10000000-0000-0000-0000-000000000002,10000000-0000-0000-0000-000000000003';
  c_reg text := '10000000-0000-0000-0000-000000000001';
BEGIN
  SELECT phase INTO v_phase FROM t.phase WHERE id;

  IF v_phase IN ('after', 'after_reapply') THEN
    -- 1. wrapped policies: no bare auth.uid() left on the touched policies
    SELECT string_agg(tablename || '.' || policyname, ', ') INTO v_bad
      FROM pg_policies
     WHERE schemaname = 'public'
       AND (tablename, policyname) IN (
         ('ops_items','ops_items_select'), ('ops_items','ops_items_update'),
         ('ops_item_updates','ops_item_updates_select'), ('ops_item_updates','ops_item_updates_insert'),
         ('visiting_teams','visiting_teams_select'), ('visiting_teams','visiting_teams_update'),
         ('ops_room_messages','ops_room_messages_insert'),
         ('ops_room_message_recipients','ops_room_message_recipients_insert'),
         ('staff_ministries','Staff ministries are readable'),
         ('staff_ministry_members','Staff ministry members are readable'),
         ('staff_ministry_member_subcategories','Member sub-categories are readable'),
         ('staff_ministry_subcategories','Staff ministry sub-categories are readable'),
         ('staff_ministry_membership_history','Membership history readable'),
         ('ops_access_acks','ops_access_acks_select'),
         ('ops_access_alarm_log','ops_access_alarm_log_select'),
         ('ops_access_alarm_state','ops_access_alarm_state_select'),
         ('ops_access_failed_lockups','ops_access_failed_lockups_insert'),
         ('ops_access_members','ops_access_members_insert'),
         ('ops_access_members','ops_access_members_select'))
       AND regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''),
                          '\(\s*SELECT auth\.uid\(\) AS uid\)', '', 'g') LIKE '%auth.uid()%';
    INSERT INTO t.checks VALUES (v_phase, 'no bare auth.uid() on wrapped policies', v_bad IS NULL, coalesce(v_bad, 'ok'));

    SELECT count(*) INTO v_n
      FROM pg_policies
     WHERE schemaname = 'public'
       AND (coalesce(qual, '') || ' ' || coalesce(with_check, '')) LIKE '%SELECT auth.uid() AS uid%'
       AND (tablename LIKE 'ops_%' OR tablename LIKE 'staff_ministr%' OR tablename = 'visiting_teams');
    INSERT INTO t.checks VALUES (v_phase, 'wrapped policies count (13 without ops_access_*, 19 with)', v_n >= 13, v_n::text);

    -- 2. staff_ministr* policies scoped to authenticated
    SELECT string_agg(tablename || '.' || policyname || '=' || roles::text, ', ') INTO v_bad
      FROM pg_policies
     WHERE schemaname = 'public' AND tablename LIKE 'staff_ministr%' AND roles::text <> '{authenticated}';
    INSERT INTO t.checks VALUES (v_phase, 'staff_ministr* policies TO authenticated', v_bad IS NULL, coalesce(v_bad, 'ok'));

    SELECT string_agg(tablename || '.' || policyname || '=' || roles::text, ', ') INTO v_bad
      FROM pg_policies
     WHERE schemaname = 'public'
       AND (tablename, policyname) IN (('contacts','Admins and staff can read all contacts'), ('contact_emails','contact_emails_select'), ('contact_phones','contact_phones_select'), ('contact_labels','Staff can read contact labels'))
       AND roles::text <> '{authenticated}';
    INSERT INTO t.checks VALUES (v_phase, 'contacts + contact_labels SELECT policies TO authenticated', v_bad IS NULL, coalesce(v_bad, 'ok'));

    SELECT count(*) INTO v_n FROM pg_policies
     WHERE schemaname = 'public' AND tablename IN ('contacts','contact_emails','contact_phones','contact_labels') AND cmd = 'SELECT'
       AND qual LIKE '%events.view%' AND qual LIKE '%event_registrations%';
    INSERT INTO t.checks VALUES (v_phase, 'events.view registration-scoped clause on all 4 contact tables', v_n = 4, v_n::text);

    -- 3. unchanged access on wrapped policies: identical to "before" for every non-contacts probe
    SELECT count(*), string_agg(b.persona || '/' || b.probe || ': ' || b.result || ' -> ' || a.result, '; ')
      INTO v_n, v_bad
      FROM t.results b JOIN t.results a ON a.persona = b.persona AND a.probe = b.probe AND a.phase = v_phase
     WHERE b.phase = 'before' AND b.probe NOT LIKE 'contact%' AND b.result IS DISTINCT FROM a.result;
    INSERT INTO t.checks VALUES (v_phase, 'wrapped-policy access identical to before', v_n = 0, coalesce(v_bad, 'ok'));

    SELECT count(*) INTO v_n FROM t.results b WHERE b.phase = 'before' AND b.probe NOT LIKE 'contact%';
    INSERT INTO t.checks VALUES (v_phase, 'non-contacts probes compared > 0', v_n > 0, v_n::text);

    -- 4. contacts: allowed personas see all 3, plain staff sees 0
    FOR r IN SELECT * FROM (VALUES
        ('super_admin', c_all), ('admin', c_all), ('events_admin', c_all),
        ('point_leader', c_all), ('contacts_read', c_all), ('contacts_view', c_all), ('comms_admin', c_all),
        ('staff_plain', ''), ('ministry_leader', ''), ('member', ''), ('ops_team', ''), ('hospitality', ''),
        ('pending_point_leader', ''), ('inactive_ministry_point_leader', ''), ('inactive_point_leader', ''),
        ('student_own_contact', '10000000-0000-0000-0000-000000000003'),
        ('events_view', c_reg), ('events_view_scoped', c_reg),
        ('anon', 'DENIED')
      ) v(persona, expected)
    LOOP
      FOR v_bad IN SELECT unnest(ARRAY['contacts.select','contact_emails.select','contact_phones.select','contact_labels.select'])
      LOOP
        SELECT result INTO v_res FROM t.results WHERE phase = v_phase AND persona = r.persona AND probe = v_bad;
        INSERT INTO t.checks VALUES (v_phase, v_bad || ' / ' || r.persona,
          (v_res IS NOT DISTINCT FROM r.expected
            AND NOT (r.persona = 'student_own_contact' AND v_bad = 'contact_labels.select'))
            OR (r.persona = 'student_own_contact' AND v_bad = 'contact_labels.select' AND v_res = ''),
          coalesce(v_res, 'missing') || ' (expected ' || r.expected || ')');
      END LOOP;
    END LOOP;

    -- 5. indexes
    FOR v_bad IN SELECT unnest(ARRAY[
        'l10_headlines_department_id_idx',
        'staff_ministry_members_added_by_idx','staff_ministry_members_approved_by_idx',
        'ops_reminder_log_user_id_idx','ops_room_people_visiting_team_id_idx','staff_ministries_parent_id_idx'])
    LOOP
      INSERT INTO t.checks VALUES (v_phase, 'index ' || v_bad, to_regclass('public.' || v_bad) IS NOT NULL, '');
    END LOOP;

    SELECT count(*) INTO v_n FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
        'l10_headlines_recap_of_meeting_id_idx','rocks_team_id_idx','rocks_staff_ministry_id_idx');
    INSERT INTO t.checks VALUES (v_phase, 'redundant indexes (S1) are not created', v_n = 0, v_n::text);
    INSERT INTO t.checks VALUES (v_phase, 'event_registrations(contact_id) index present for EXISTS lookups',
      EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
               WHERE c.oid = 'public.event_registrations'::regclass
                 AND (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = i.indkey[0]) = 'contact_id'), '');

    -- 6. updated_at triggers fire
    SELECT updated_at INTO v_before FROM public.ops_settings WHERE id;
    UPDATE public.ops_settings SET maintenance_rules_days = maintenance_rules_days WHERE id;
    SELECT updated_at INTO v_after FROM public.ops_settings WHERE id;
    INSERT INTO t.checks VALUES (v_phase, 'ops_settings updated_at trigger fires', v_after > v_before, v_before::text || ' -> ' || v_after::text);

    UPDATE public.staff_ministries SET updated_at = '2000-01-01', description = 'trigger probe' WHERE slug = 'stub_dept';
    SELECT updated_at INTO v_after FROM public.staff_ministries WHERE slug = 'stub_dept';
    INSERT INTO t.checks VALUES (v_phase, 'staff_ministries updated_at trigger fires', v_after > '2000-01-02'::timestamptz, v_after::text);

    -- existing triggers still present
    SELECT count(*) INTO v_n FROM pg_trigger WHERE NOT tgisinternal AND tgrelid = 'public.ops_settings'::regclass;
    INSERT INTO t.checks VALUES (v_phase, 'ops_settings keeps its 2 existing triggers + set_updated_at', v_n = 3, v_n::text);

    -- 7. NPC guard
    v_res := t.probe($q$INSERT INTO public.department_budget_links (staff_ministry_id, finance_project_id, currency) VALUES ('20000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000002', 'ZAR')$q$);
    INSERT INTO t.checks VALUES (v_phase, 'NPC + ZAR insert succeeds', v_res = 'ROWS:1', v_res);
    v_res := t.probe($q$INSERT INTO public.department_budget_links (staff_ministry_id, finance_project_id, currency) VALUES ('20000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000003', 'ZAR')$q$);
    INSERT INTO t.checks VALUES (v_phase, 'non-NPC (USA) insert rejected', v_res LIKE 'CHECK:%NPC%', v_res);
    v_res := t.probe($q$UPDATE public.department_budget_links SET finance_project_id = 'a0000000-0000-0000-0000-000000000003'$q$);
    INSERT INTO t.checks VALUES (v_phase, 'update to non-NPC project rejected', v_res LIKE 'CHECK:%NPC%', v_res);
    v_res := t.probe($q$UPDATE public.department_budget_links SET finance_project_id = 'a0000000-0000-0000-0000-000000000002'$q$);
    INSERT INTO t.checks VALUES (v_phase, 'update to another NPC project succeeds', v_res = 'ROWS:1', v_res);
    v_res := t.probe($q$INSERT INTO public.department_budget_links (staff_ministry_id, finance_project_id, currency) VALUES ('20000000-0000-0000-0000-000000000004', NULL, 'ZAR')$q$);
    INSERT INTO t.checks VALUES (v_phase, 'NULL finance_project_id allowed (FK ON DELETE SET NULL)', v_res = 'ROWS:1', v_res);
    SELECT prosecdef AND proconfig::text LIKE '%search_path=%' INTO v_res FROM pg_proc WHERE proname = 'department_budget_links_npc_guard';
    INSERT INTO t.checks VALUES (v_phase, 'NPC guard is SECURITY DEFINER with fixed search_path', v_res = 'true', coalesce(v_res, 'missing'));
  END IF;

  IF v_phase = 'rolledback' THEN
    SELECT count(*), string_agg(b.persona || '/' || b.probe, '; ') INTO v_n, v_bad
      FROM t.results b JOIN t.results a ON a.persona = b.persona AND a.probe = b.probe AND a.phase = 'rolledback'
     WHERE b.phase = 'before' AND b.result IS DISTINCT FROM a.result;
    INSERT INTO t.checks VALUES (v_phase, 'rollback restores every probe result', v_n = 0, coalesce(v_bad, 'ok'));

    SELECT count(*) INTO v_n FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
        'l10_headlines_department_id_idx',
        'staff_ministry_members_added_by_idx','staff_ministry_members_approved_by_idx',
        'ops_reminder_log_user_id_idx','ops_room_people_visiting_team_id_idx','staff_ministries_parent_id_idx');
    INSERT INTO t.checks VALUES (v_phase, 'rollback drops the 6 new indexes', v_n = 0, v_n::text);

    SELECT count(*) INTO v_n FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'set_updated_at'
       AND tgrelid IN ('public.ops_settings'::regclass, 'public.staff_ministries'::regclass);
    INSERT INTO t.checks VALUES (v_phase, 'rollback drops set_updated_at on ops_settings and staff_ministries', v_n = 0, v_n::text);

    INSERT INTO t.checks VALUES (v_phase, 'rollback drops dept_is_any_point_leader and NPC guard',
      to_regprocedure('public.dept_is_any_point_leader()') IS NULL
      AND to_regprocedure('public.department_budget_links_npc_guard()') IS NULL
      AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'department_budget_links_npc_guard'), '');
  END IF;
END
$assert$;

\echo '=== checks for phase' :phase
SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS status, name, detail FROM t.checks WHERE phase = :'phase' ORDER BY ok, name;
SELECT count(*) FILTER (WHERE ok) AS passed, count(*) FILTER (WHERE NOT ok) AS failed, count(*) AS total FROM t.checks WHERE phase = :'phase';

DO $fail$
DECLARE v_phase text; v_failed int;
BEGIN
  SELECT phase INTO v_phase FROM t.phase WHERE id;
  SELECT count(*) INTO v_failed FROM t.checks WHERE phase = v_phase AND NOT ok;
  IF v_failed > 0 THEN
    RAISE EXCEPTION '% check(s) failed in phase %', v_failed, v_phase;
  END IF;
END
$fail$;
