-- Local PG 17 verification suite for migrations 534-537
-- Uses ONLY committed files: the parent stub next to this file, the four
-- migrations, and the four rollbacks. Never run against a Supabase project.
--
-- One-command reproduction from the repo root (fresh private PG 17 cluster):
--
--   D=$(mktemp -d) && PGBIN=/usr/lib/postgresql/17/bin && \
--   $PGBIN/initdb -D $D/data -U postgres --auth=trust >/dev/null && \
--   $PGBIN/pg_ctl -D $D/data -o "-p 55442 -k $D -c listen_addresses=''" -l $D/log -w start && \
--   P="psql -h $D -p 55442 -U postgres -d postgres -v ON_ERROR_STOP=1" && \
--   $P -q -f supabase/scripts/tests/departments_534_537_stub.sql && \
--   for pass in 1 2; do for f in 534_department_requests 535_l10_v2_milestones_cascading 536_prayer_burn 537_department_receipts; do $P -q -f supabase/migrations/$f.sql || echo "FAIL $f"; done; done && \
--   $P -f supabase/scripts/tests/departments_534_537.sql && \
--   for f in 537_department_receipts 536_prayer_burn 535_l10_v2_milestones_cascading 534_department_requests; do $P -q -f supabase/rollbacks/$f.sql || echo "FAIL rollback $f"; done && \
--   for f in 534_department_requests 535_l10_v2_milestones_cascading 536_prayer_burn 537_department_receipts; do $P -q -f supabase/migrations/$f.sql || echo "FAIL reapply $f"; done && \
--   $P -f supabase/scripts/tests/departments_534_537.sql; \
--   $PGBIN/pg_ctl -D $D/data -m immediate stop; rm -rf $D
--
--   (Adjust PGBIN to your PG 17 bin directory.)
--
-- Expected: both suite runs print
--   NOTICE:  ALL 57 CHECKS PASSED
--   NOTICE:  ALL 49 REVIEW-FIX CHECKS PASSED
-- (106 checks: the original 57 plus 49 for Hub Review #887 M1, M2, S1-S4 and guard privileges).
-- The suite runs as superuser and switches to authenticated/anon with request.jwt.claim.sub.

DO $$
DECLARE
  -- Test users
  u_admin         uuid := '00000000-0000-4000-8000-000000000001';
  u_dept_leader   uuid := '00000000-0000-4000-8000-000000000002';
  u_dept_member   uuid := '00000000-0000-4000-8000-000000000003';
  u_other_user    uuid := '00000000-0000-4000-8000-000000000004';
  u_inactive      uuid := '00000000-0000-4000-8000-000000000005';
  u_leadership    uuid := '00000000-0000-4000-8000-000000000006';
  u_finance       uuid := '00000000-0000-4000-8000-000000000007';
  u_pr_staff      uuid := '00000000-0000-4000-8000-000000000008';
  u_l10_member    uuid := '00000000-0000-4000-8000-000000000009';
  u_target_member uuid := '00000000-0000-4000-8000-000000000010';
  u_target_leader uuid := '00000000-0000-4000-8000-000000000011';

  -- Test entities
  d_ops           uuid := '10000000-0000-4000-8000-000000000001';
  d_pw            uuid := '10000000-0000-4000-8000-000000000002';
  d_leadership    uuid := '10000000-0000-4000-8000-000000000003';
  d_finance       uuid := '10000000-0000-4000-8000-000000000004';
  t_l10_ops       uuid := '20000000-0000-4000-8000-000000000001';
  m_l10_1         uuid := '30000000-0000-4000-8000-000000000001';
  r_ministry      uuid := '40000000-0000-4000-8000-000000000001';
  r_team          uuid := '40000000-0000-4000-8000-000000000002';
  bl_ops          uuid := '50000000-0000-4000-8000-000000000001';

  v_id            uuid;
  v_id2           uuid;
  v_burn_draft    uuid;
  v_burn_open     uuid;
  v_slot_id       uuid;
  v_rcpt_id       uuid;
  v_cnt           integer;
  v_ts1           timestamptz;
  v_ts2           timestamptz;
  v_caught        boolean;
  v_checks        integer := 0;
BEGIN
  -- =========================================================================
  -- 0. Privilege checks (anon must have zero access)
  -- =========================================================================
  ASSERT NOT has_table_privilege('anon', 'public.department_requests', 'SELECT'), 'anon must not SELECT department_requests';
  ASSERT NOT has_table_privilege('anon', 'public.l10_rock_milestones', 'SELECT'), 'anon must not SELECT l10_rock_milestones';
  ASSERT NOT has_table_privilege('anon', 'public.l10_cascading_messages', 'SELECT'), 'anon must not SELECT l10_cascading_messages';
  ASSERT NOT has_table_privilege('anon', 'public.prayer_burns', 'SELECT'), 'anon must not SELECT prayer_burns';
  ASSERT NOT has_table_privilege('anon', 'public.prayer_burn_slots', 'SELECT'), 'anon must not SELECT prayer_burn_slots';
  ASSERT NOT has_table_privilege('anon', 'public.department_receipts', 'SELECT'), 'anon must not SELECT department_receipts';
  ASSERT NOT has_function_privilege('anon', 'public.l10_can_read_rock(uuid)', 'EXECUTE'), 'anon must not EXECUTE l10_can_read_rock';
  ASSERT NOT has_function_privilege('anon', 'public.l10_can_write_rock(uuid)', 'EXECUTE'), 'anon must not EXECUTE l10_can_write_rock';
  ASSERT NOT has_function_privilege('anon', 'public.dept_can_review_receipt(uuid)', 'EXECUTE'), 'anon must not EXECUTE dept_can_review_receipt';
  v_checks := v_checks + 9;

  -- =========================================================================
  -- 1. 534 department_requests: constraints, updated_at, RLS
  -- =========================================================================
  -- Active user submits own request in triage
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.department_requests (department_id, requester_id, kind, title, details, tech_needs_json, source_ref)
  VALUES (d_ops, u_other_user, 'tech_production', 'Need sound & slides for Friday', 'Main auditorium', '{"sound": true, "slides": true}'::jsonb, 'booking:abc-123')
  RETURNING id, updated_at INTO v_id, v_ts1;
  ASSERT v_id IS NOT NULL, 'Active user should insert own triage request';
  v_checks := v_checks + 1;

  -- Regular user cannot insert with status = done (self-approve blocked)
  v_caught := false;
  BEGIN
    INSERT INTO public.department_requests (department_id, requester_id, title, status)
    VALUES (d_ops, u_other_user, 'Self approved', 'done');
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Requester must not self-approve on insert';
  v_checks := v_checks + 1;

  -- Regular user cannot spoof requester_id
  v_caught := false;
  BEGIN
    INSERT INTO public.department_requests (department_id, requester_id, title)
    VALUES (d_ops, u_dept_member, 'Spoofed requester');
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Requester must not spoof requester_id';
  v_checks := v_checks + 1;

  -- Regular user cannot insert non-object tech_needs_json
  v_caught := false;
  BEGIN
    INSERT INTO public.department_requests (department_id, requester_id, title, tech_needs_json)
    VALUES (d_ops, u_other_user, 'Bad JSON', '["sound"]'::jsonb);
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'tech_needs_json must be a JSON object';
  v_checks := v_checks + 1;

  -- Requester sees own request
  SELECT count(*) INTO v_cnt FROM public.department_requests WHERE id = v_id;
  ASSERT v_cnt = 1, 'Requester must see own request';
  v_checks := v_checks + 1;

  -- Requester cannot UPDATE (triage) own request if not in dept
  UPDATE public.department_requests SET status = 'done' WHERE id = v_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 0, 'Non-member requester must not triage request';
  v_checks := v_checks + 1;

  -- Unrelated active user cannot see someone else's request
  PERFORM set_config('request.jwt.claim.sub', u_target_member::text, true);
  SELECT count(*) INTO v_cnt FROM public.department_requests WHERE id = v_id;
  ASSERT v_cnt = 0, 'Unrelated user must not see request';
  v_checks := v_checks + 1;

  -- Inactive user cannot see or insert
  PERFORM set_config('request.jwt.claim.sub', u_inactive::text, true);
  SELECT count(*) INTO v_cnt FROM public.department_requests WHERE id = v_id;
  ASSERT v_cnt = 0, 'Inactive user must not see request';
  v_checks := v_checks + 1;

  -- Leadership reader can read
  PERFORM set_config('request.jwt.claim.sub', u_leadership::text, true);
  SELECT count(*) INTO v_cnt FROM public.department_requests WHERE id = v_id;
  ASSERT v_cnt = 1, 'Leadership reader must see department request';
  v_checks := v_checks + 1;

  -- Dept member can read and triage (UPDATE), updated_at advances
  PERFORM set_config('request.jwt.claim.sub', u_dept_member::text, true);
  SELECT count(*) INTO v_cnt FROM public.department_requests WHERE id = v_id;
  ASSERT v_cnt = 1, 'Dept member must see department request';

    UPDATE public.department_requests
     SET status = 'in_progress', assignee_id = u_dept_member, updated_at = '2020-01-01 00:00:00+00'::timestamptz
   WHERE id = v_id
  RETURNING updated_at INTO v_ts2;
  ASSERT v_ts2 >= v_ts1 AND v_ts2 > '2020-01-01 00:00:00+00'::timestamptz, 'department_requests updated_at trigger must fire';
  v_checks := v_checks + 2;

  -- Once assigned / in_progress, requester cannot DELETE it
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  DELETE FROM public.department_requests WHERE id = v_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 0, 'Requester must not delete assigned/in_progress request';
  v_checks := v_checks + 1;

  -- Requester CAN delete their own untriaged request
  INSERT INTO public.department_requests (department_id, requester_id, title)
  VALUES (d_ops, u_other_user, 'Withdraw me')
  RETURNING id INTO v_id2;
  DELETE FROM public.department_requests WHERE id = v_id2;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'Requester must be able to delete own untriaged request';
  v_checks := v_checks + 1;

  -- Dept leader can delete any dept request
  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);
  DELETE FROM public.department_requests WHERE id = v_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'Dept leader must be able to delete dept request';
  v_checks := v_checks + 1;

  -- =========================================================================
  -- 2. 535 l10_rock_milestones & l10_cascading_messages
  -- =========================================================================
  -- Ministry rock (team_id IS NULL): dept leader can write, dept member can read only
  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);
  INSERT INTO public.l10_rock_milestones (rock_id, title, due_on, sort_order, created_by)
  VALUES (r_ministry, 'Draft Q1 plan', '2027-01-15', 1, u_dept_leader)
  RETURNING id, updated_at INTO v_id, v_ts1;
  ASSERT v_id IS NOT NULL, 'Dept leader should insert milestone on ministry rock';
  v_checks := v_checks + 1;

  PERFORM set_config('request.jwt.claim.sub', u_dept_member::text, true);
  SELECT count(*) INTO v_cnt FROM public.l10_rock_milestones WHERE id = v_id;
  ASSERT v_cnt = 1, 'Dept member should read milestone on ministry rock';

  v_caught := false;
  BEGIN
    INSERT INTO public.l10_rock_milestones (rock_id, title) VALUES (r_ministry, 'Unauthorized');
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Non-leader dept member must not insert milestone on ministry rock';
  v_checks := v_checks + 2;

  -- Team rock (team_id IS NOT NULL): L10 team member can read & write
  PERFORM set_config('request.jwt.claim.sub', u_l10_member::text, true);
  INSERT INTO public.l10_rock_milestones (rock_id, title, due_on, created_by)
  VALUES (r_team, 'Ship v2 scorecard', '2027-02-01', u_l10_member)
  RETURNING id, updated_at INTO v_id2, v_ts1;
    UPDATE public.l10_rock_milestones SET done = true, done_at = now(), updated_at = '2020-01-01 00:00:00+00'::timestamptz WHERE id = v_id2
  RETURNING updated_at INTO v_ts2;
  ASSERT v_ts2 >= v_ts1 AND v_ts2 > '2020-01-01 00:00:00+00'::timestamptz, 'l10_rock_milestones updated_at trigger must fire';
  v_checks := v_checks + 1;

  -- Unrelated user cannot read team rock milestone
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  SELECT count(*) INTO v_cnt FROM public.l10_rock_milestones WHERE id = v_id2;
  ASSERT v_cnt = 0, 'Unrelated user must not read L10 rock milestone';
  v_checks := v_checks + 1;

  -- Cascading messages: L10 team member posts targeted & base-wide messages
  PERFORM set_config('request.jwt.claim.sub', u_l10_member::text, true);
  INSERT INTO public.l10_cascading_messages (meeting_id, from_team_id, target_department_id, message, created_by)
  VALUES (m_l10_1, t_l10_ops, d_pw, 'Main hall sound check moved to 17:00', u_l10_member)
  RETURNING id INTO v_id;

  INSERT INTO public.l10_cascading_messages (meeting_id, from_team_id, target_department_id, message, created_by)
  VALUES (m_l10_1, t_l10_ops, NULL, 'Base-wide staff lunch Friday 12:30', u_l10_member)
  RETURNING id INTO v_id2;
  v_checks := v_checks + 2;

  -- Target department member sees targeted + base-wide; unrelated user sees base-wide only
  PERFORM set_config('request.jwt.claim.sub', u_target_member::text, true);
  SELECT count(*) INTO v_cnt FROM public.l10_cascading_messages WHERE id IN (v_id, v_id2);
  ASSERT v_cnt = 2, 'Target dept member must see both targeted and base-wide cascading messages';

  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  SELECT count(*) INTO v_cnt FROM public.l10_cascading_messages WHERE id = v_id;
  ASSERT v_cnt = 0, 'Unrelated user must not see targeted cascading message';
  SELECT count(*) INTO v_cnt FROM public.l10_cascading_messages WHERE id = v_id2;
  ASSERT v_cnt = 1, 'Active user must see base-wide cascading message';
  v_checks := v_checks + 3;

  -- Target department leader can acknowledge targeted cascading message
  PERFORM set_config('request.jwt.claim.sub', u_target_leader::text, true);
  UPDATE public.l10_cascading_messages
     SET acknowledged_at = now(), acknowledged_by = u_target_leader
   WHERE id = v_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'Target dept leader must be able to acknowledge cascading message';
  v_checks := v_checks + 1;

  -- =========================================================================
  -- 3. 536 prayer_burns & prayer_burn_slots
  -- =========================================================================
  -- Non-staff cannot create burn
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  v_caught := false;
  BEGIN
    INSERT INTO public.prayer_burns (title, starts_at, ends_at)
    VALUES ('Rogue Burn', '2027-01-10 08:00+02', '2027-01-11 08:00+02');
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Non-staff must not create prayer_burns';
  v_checks := v_checks + 1;

  -- Prayer room staff creates draft burn + open burn + slot
  PERFORM set_config('request.jwt.claim.sub', u_pr_staff::text, true);
  INSERT INTO public.prayer_burns (title, starts_at, ends_at, slot_minutes, status, created_by)
  VALUES ('Draft Burn', '2027-01-10 08:00+02', '2027-01-11 08:00+02', 60, 'draft', u_pr_staff)
  RETURNING id INTO v_burn_draft;

  INSERT INTO public.prayer_burns (title, starts_at, ends_at, slot_minutes, status, created_by)
  VALUES ('24h January Burn', '2027-01-15 18:00+02', '2027-01-16 18:00+02', 120, 'open', u_pr_staff)
  RETURNING id INTO v_burn_open;

  INSERT INTO public.prayer_burn_slots (burn_id, starts_at, ends_at)
  VALUES (v_burn_open, '2027-01-15 18:00+02', '2027-01-15 20:00+02')
  RETURNING id, updated_at INTO v_slot_id, v_ts1;
  v_checks := v_checks + 3;

  -- Invalid slot_minutes rejected
  v_caught := false;
  BEGIN
    INSERT INTO public.prayer_burns (title, starts_at, ends_at, slot_minutes)
    VALUES ('Bad Slot Mins', '2027-01-10 08:00+02', '2027-01-11 08:00+02', 25);
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'slot_minutes must be multiple of 15 between 15 and 360';
  v_checks := v_checks + 1;

  -- Active user sees open burn, NOT draft burn
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  SELECT count(*) INTO v_cnt FROM public.prayer_burns WHERE id = v_burn_draft;
  ASSERT v_cnt = 0, 'Non-staff must not see draft burn';
  SELECT count(*) INTO v_cnt FROM public.prayer_burns WHERE id = v_burn_open;
  ASSERT v_cnt = 1, 'Active user must see open burn';
  v_checks := v_checks + 2;

  -- Active user claims open worship_leader_id seat
    UPDATE public.prayer_burn_slots
     SET worship_leader_id = u_other_user, updated_at = '2020-01-01 00:00:00+00'::timestamptz
   WHERE id = v_slot_id
  RETURNING updated_at INTO v_ts2;
  ASSERT v_ts2 >= v_ts1 AND v_ts2 > '2020-01-01 00:00:00+00'::timestamptz, 'prayer_burn_slots updated_at trigger must fire on claim';
  v_checks := v_checks + 1;

  -- Another active user CANNOT overwrite u_other_user's worship_leader_id seat (guard trigger)
  PERFORM set_config('request.jwt.claim.sub', u_dept_member::text, true);
  v_caught := false;
  BEGIN
    UPDATE public.prayer_burn_slots SET worship_leader_id = u_dept_member WHERE id = v_slot_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Another user must not hijack an already-claimed worship leader seat';
  v_checks := v_checks + 1;

  -- Another active user CAN claim the open intercessor_id seat
  UPDATE public.prayer_burn_slots SET intercessor_id = u_dept_member WHERE id = v_slot_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'Another active user should claim open intercessor seat';
  v_checks := v_checks + 1;

  -- Non-staff cannot modify starts_at / reminder_sent_at
  v_caught := false;
  BEGIN
    UPDATE public.prayer_burn_slots SET reminder_sent_at = now() WHERE id = v_slot_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Non-staff must not mutate reminder_sent_at';
  v_checks := v_checks + 1;

  -- User can release their own seat
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  UPDATE public.prayer_burn_slots SET worship_leader_id = NULL WHERE id = v_slot_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'User must be able to release their own seat';
  v_checks := v_checks + 1;

  -- =========================================================================
  -- 4. 537 department_receipts: constraints, RLS, Xero sync guard
  -- =========================================================================
  -- Active user submits own receipt
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  INSERT INTO public.department_receipts (
    department_id, budget_link_id, submitted_by, amount_cents, currency,
    merchant, receipt_date, storage_path, category
  )
  VALUES (
    d_ops, bl_ops, u_other_user, 45990, 'ZAR',
    'Builders Warehouse', '2026-12-23', 'receipts/ops/2026-12-23-001.jpg', 'maintenance'
  )
  RETURNING id, updated_at INTO v_rcpt_id, v_ts1;
  ASSERT v_rcpt_id IS NOT NULL, 'Active user should submit own receipt';
  v_checks := v_checks + 1;

  -- Negative/zero amount rejected
  v_caught := false;
  BEGIN
    INSERT INTO public.department_receipts (
      department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path
    ) VALUES (d_ops, u_other_user, 0, 'Zero Shop', '2026-12-23', 'receipts/x.jpg');
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'amount_cents must be > 0';
  v_checks := v_checks + 1;

  -- Self-approval on insert blocked
  v_caught := false;
  BEGIN
    INSERT INTO public.department_receipts (
      department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, status
    ) VALUES (d_ops, u_other_user, 1000, 'Cheat Shop', '2026-12-23', 'receipts/y.jpg', 'approved');
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Submitter must not self-approve receipt on insert';
  v_checks := v_checks + 1;

  -- Non-leader dept member cannot see another user's receipt (budget-gated)
  PERFORM set_config('request.jwt.claim.sub', u_dept_member::text, true);
  SELECT count(*) INTO v_cnt FROM public.department_receipts WHERE id = v_rcpt_id;
  ASSERT v_cnt = 0, 'Non-leader dept member must not read another user receipt';
  v_checks := v_checks + 1;

  -- Dept leader can read & approve receipt
  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);
  SELECT count(*) INTO v_cnt FROM public.department_receipts WHERE id = v_rcpt_id;
  ASSERT v_cnt = 1, 'Dept leader must read dept receipt';
    UPDATE public.department_receipts
     SET status = 'approved', reviewed_by = u_dept_leader, reviewed_at = now(), decision_note = 'Looks good', updated_at = '2020-01-01 00:00:00+00'::timestamptz
   WHERE id = v_rcpt_id
  RETURNING updated_at INTO v_ts2;
  ASSERT v_ts2 >= v_ts1 AND v_ts2 > '2020-01-01 00:00:00+00'::timestamptz, 'department_receipts updated_at trigger must fire';
  v_checks := v_checks + 2;

  -- Finance admin cannot mark synced_xero without xero_ref
  PERFORM set_config('request.jwt.claim.sub', u_finance::text, true);
  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET status = 'synced_xero' WHERE id = v_rcpt_id;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'synced_xero must require non-empty xero_ref';
  v_checks := v_checks + 1;

  -- Finance admin marks synced_xero with xero_ref
  UPDATE public.department_receipts
     SET status = 'synced_xero', xero_ref = 'XERO-INV-2026-0001', xero_synced_at = now()
   WHERE id = v_rcpt_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'Finance admin must be able to mark receipt synced_xero';
  v_checks := v_checks + 1;

  -- Submitter and Dept leader cannot delete a synced_xero receipt
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  DELETE FROM public.department_receipts WHERE id = v_rcpt_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 0, 'Submitter must not delete synced_xero receipt';

  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);
  DELETE FROM public.department_receipts WHERE id = v_rcpt_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 0, 'Dept leader must not delete synced_xero receipt';
  v_checks := v_checks + 2;

  -- Super admin can delete synced_xero receipt if needed
  PERFORM set_config('request.jwt.claim.sub', u_admin::text, true);
  DELETE FROM public.department_receipts WHERE id = v_rcpt_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'Admin must be able to delete receipt';
  v_checks := v_checks + 1;

  RESET ROLE;
  RAISE NOTICE 'ALL % CHECKS PASSED', v_checks;
END;
$$;

-- ===========================================================================
-- 5. Hub Review #887 follow-up: M1, M2, S1, S2, S3, S4 (+ guard privileges)
-- ===========================================================================
DO $$
DECLARE
  u_admin         uuid := '00000000-0000-4000-8000-000000000001';
  u_dept_leader   uuid := '00000000-0000-4000-8000-000000000002';
  u_dept_member   uuid := '00000000-0000-4000-8000-000000000003';
  u_other_user    uuid := '00000000-0000-4000-8000-000000000004';
  u_finance       uuid := '00000000-0000-4000-8000-000000000007';
  u_pr_staff      uuid := '00000000-0000-4000-8000-000000000008';
  u_l10_member    uuid := '00000000-0000-4000-8000-000000000009';
  u_target_leader uuid := '00000000-0000-4000-8000-000000000011';

  d_ops           uuid := '10000000-0000-4000-8000-000000000001';
  d_pw            uuid := '10000000-0000-4000-8000-000000000002';
  t_l10_ops       uuid := '20000000-0000-4000-8000-000000000001';
  m_l10_1         uuid := '30000000-0000-4000-8000-000000000001';
  r_ministry      uuid := '40000000-0000-4000-8000-000000000001';
  r_team          uuid := '40000000-0000-4000-8000-000000000002';
  bl_ops          uuid := '50000000-0000-4000-8000-000000000001';
  bl_pw           uuid := '50000000-0000-4000-8000-000000000002';

  v_id            uuid;
  v_req           uuid;
  v_msg           uuid;
  v_rc            uuid;
  v_rc_self       uuid;
  v_burn          uuid;
  v_slot          uuid;
  v_cnt           integer;
  v_caught        boolean;
  v_uuid          uuid;
  v_txt           text;
  v_checks        integer := 0;
BEGIN
  -- Guard functions: anon / PUBLIC cannot execute
  ASSERT NOT has_function_privilege('anon', 'public.department_requests_update_guard()', 'EXECUTE'), 'anon must not EXECUTE department_requests_update_guard';
  ASSERT NOT has_function_privilege('anon', 'public.l10_set_created_by()', 'EXECUTE'), 'anon must not EXECUTE l10_set_created_by';
  ASSERT NOT has_function_privilege('anon', 'public.l10_cascading_messages_update_guard()', 'EXECUTE'), 'anon must not EXECUTE l10_cascading_messages_update_guard';
  ASSERT NOT has_function_privilege('anon', 'public.department_receipts_review_guard()', 'EXECUTE'), 'anon must not EXECUTE department_receipts_review_guard';
  ASSERT NOT has_function_privilege('anon', 'public.department_receipts_budget_link_guard()', 'EXECUTE'), 'anon must not EXECUTE department_receipts_budget_link_guard';
  ASSERT NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('department_requests_update_guard','l10_set_created_by','l10_cascading_messages_update_guard',
                         'department_receipts_review_guard','department_receipts_budget_link_guard','prayer_burn_slots_self_claim_guard')
       AND NOT (p.prosecdef AND 'search_path=""' = ANY (p.proconfig))
  ), 'guard functions must be SECURITY DEFINER with search_path = ''''';
  v_checks := v_checks + 6;

  SET LOCAL ROLE authenticated;

  -- -------------------------------------------------------------------------
  -- S2: department_requests requester_id / title guard
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  INSERT INTO public.department_requests (department_id, requester_id, title)
  VALUES (d_ops, u_other_user, 'Original title')
  RETURNING id INTO v_req;

  PERFORM set_config('request.jwt.claim.sub', u_dept_member::text, true);
  v_caught := false;
  BEGIN
    UPDATE public.department_requests SET requester_id = u_dept_member WHERE id = v_req;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'S2: dept member must not change requester_id';

  v_caught := false;
  BEGIN
    UPDATE public.department_requests SET title = 'Hijacked title' WHERE id = v_req;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'S2: dept member (not requester/leader) must not change title';

  UPDATE public.department_requests SET status = 'in_progress', priority = 'high' WHERE id = v_req;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'S2: dept member can still triage (status/priority)';
  v_checks := v_checks + 3;

  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);
  v_caught := false;
  BEGIN
    UPDATE public.department_requests SET requester_id = u_dept_leader WHERE id = v_req;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'S2: dept leader must not change requester_id';

  UPDATE public.department_requests SET title = 'Clarified by leader' WHERE id = v_req;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'S2: dept leader may change title';
  v_checks := v_checks + 2;

  -- requester who is a department member may change own title
  PERFORM set_config('request.jwt.claim.sub', u_dept_member::text, true);
  INSERT INTO public.department_requests (department_id, requester_id, title)
  VALUES (d_ops, u_dept_member, 'Member own request')
  RETURNING id INTO v_id;
  UPDATE public.department_requests SET title = 'Member own request (edited)' WHERE id = v_id;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'S2: requester may change own title';
  v_checks := v_checks + 1;

  PERFORM set_config('request.jwt.claim.sub', u_admin::text, true);
  UPDATE public.department_requests SET requester_id = u_dept_member, title = 'Admin edit' WHERE id = v_req;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'S2: admin may change requester_id and title';
  v_checks := v_checks + 1;

  -- -------------------------------------------------------------------------
  -- S1: created_by on INSERT
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', u_l10_member::text, true);
  v_caught := false;
  BEGIN
    INSERT INTO public.l10_cascading_messages (meeting_id, from_team_id, target_department_id, message, created_by)
    VALUES (m_l10_1, t_l10_ops, d_pw, 'spoof', u_admin);
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'S1: cascading message insert must not spoof created_by';

  INSERT INTO public.l10_cascading_messages (meeting_id, from_team_id, target_department_id, message)
  VALUES (m_l10_1, t_l10_ops, d_pw, 'Original cascading message')
  RETURNING id, created_by INTO v_msg, v_uuid;
  ASSERT v_uuid = u_l10_member, 'S1: omitted cascading created_by defaults to caller';
  v_checks := v_checks + 2;

  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);
  v_caught := false;
  BEGIN
    INSERT INTO public.l10_rock_milestones (rock_id, title, created_by)
    VALUES (r_ministry, 'spoof', u_admin);
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'S1: milestone insert must not spoof created_by';

  INSERT INTO public.l10_rock_milestones (rock_id, title)
  VALUES (r_ministry, 'Milestone without created_by')
  RETURNING created_by INTO v_uuid;
  ASSERT v_uuid = u_dept_leader, 'S1: omitted milestone created_by defaults to caller';
  v_checks := v_checks + 2;

  PERFORM set_config('request.jwt.claim.sub', u_l10_member::text, true);
  INSERT INTO public.l10_rock_milestones (rock_id, title, created_by)
  VALUES (r_team, 'Team milestone', u_l10_member)
  RETURNING created_by INTO v_uuid;
  ASSERT v_uuid = u_l10_member, 'S1: explicit created_by = caller is accepted';
  v_checks := v_checks + 1;

  -- -------------------------------------------------------------------------
  -- M2: target leader may only acknowledge
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', u_target_leader::text, true);
  v_caught := false;
  BEGIN
    UPDATE public.l10_cascading_messages SET message = 'Rewritten by target leader' WHERE id = v_msg;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M2: target leader must not rewrite message';

  v_caught := false;
  BEGIN
    UPDATE public.l10_cascading_messages SET created_by = u_target_leader WHERE id = v_msg;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M2: target leader must not change created_by';

  v_caught := false;
  BEGIN
    UPDATE public.l10_cascading_messages SET target_department_id = NULL WHERE id = v_msg;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M2: target leader must not re-target message';

  v_caught := false;
  BEGIN
    UPDATE public.l10_cascading_messages SET acknowledged_at = now(), acknowledged_by = u_dept_leader WHERE id = v_msg;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M2: target leader must not acknowledge as someone else';
  v_checks := v_checks + 4;

  UPDATE public.l10_cascading_messages SET acknowledged_at = now() WHERE id = v_msg;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  SELECT acknowledged_by INTO v_uuid FROM public.l10_cascading_messages WHERE id = v_msg;
  ASSERT v_cnt = 1 AND v_uuid = u_target_leader, 'M2: target leader acknowledges; acknowledged_by pinned to caller';

  UPDATE public.l10_cascading_messages SET acknowledged_at = NULL, acknowledged_by = NULL WHERE id = v_msg;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'M2: target leader may clear acknowledgement';
  v_checks := v_checks + 2;

  -- sending team editor
  PERFORM set_config('request.jwt.claim.sub', u_l10_member::text, true);
  UPDATE public.l10_cascading_messages SET message = 'Edited by sending team' WHERE id = v_msg;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'M2: sending team member may edit message';

  v_caught := false;
  BEGIN
    UPDATE public.l10_cascading_messages SET created_by = u_admin WHERE id = v_msg;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M2: sending team must not change created_by';
  v_checks := v_checks + 2;

  -- -------------------------------------------------------------------------
  -- S3: volunteer cannot change slot notes
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', u_pr_staff::text, true);
  INSERT INTO public.prayer_burns (title, starts_at, ends_at, status)
  VALUES ('S3 Burn', '2027-02-01 18:00+02', '2027-02-02 18:00+02', 'open')
  RETURNING id INTO v_burn;
  INSERT INTO public.prayer_burn_slots (burn_id, starts_at, ends_at, notes)
  VALUES (v_burn, '2027-02-01 18:00+02', '2027-02-01 19:00+02', 'staff note')
  RETURNING id INTO v_slot;

  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  v_caught := false;
  BEGIN
    UPDATE public.prayer_burn_slots SET worship_leader_id = u_other_user, notes = 'changed by volunteer' WHERE id = v_slot;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'S3: volunteer must not change slot notes while claiming';

  UPDATE public.prayer_burn_slots SET worship_leader_id = u_other_user WHERE id = v_slot;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'S3: volunteer can still claim a seat without touching notes';

  v_caught := false;
  BEGIN
    UPDATE public.prayer_burn_slots SET worship_leader_id = NULL, notes = NULL WHERE id = v_slot;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'S3: volunteer must not clear slot notes while releasing';
  v_checks := v_checks + 3;

  PERFORM set_config('request.jwt.claim.sub', u_pr_staff::text, true);
  UPDATE public.prayer_burn_slots SET notes = 'staff updated note' WHERE id = v_slot;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'S3: prayer room staff may edit slot notes';
  v_checks := v_checks + 1;

  -- -------------------------------------------------------------------------
  -- S4: budget link must belong to the receipt department
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', u_other_user::text, true);
  v_caught := false;
  BEGIN
    INSERT INTO public.department_receipts (department_id, budget_link_id, submitted_by, amount_cents, merchant, receipt_date, storage_path)
    VALUES (d_ops, bl_pw, u_other_user, 1000, 'X', '2026-12-23', 'r/x.jpg');
  EXCEPTION WHEN check_violation THEN v_caught := true;
  END;
  ASSERT v_caught, 'S4: receipt must not use another department''s budget link';

  INSERT INTO public.department_receipts (department_id, budget_link_id, submitted_by, amount_cents, merchant, receipt_date, storage_path)
  VALUES (d_ops, bl_ops, u_other_user, 45990, 'Builders', '2026-12-23', 'r/a.jpg')
  RETURNING id INTO v_rc;
  ASSERT v_rc IS NOT NULL, 'S4: receipt with own department budget link is accepted';
  v_checks := v_checks + 2;

  -- -------------------------------------------------------------------------
  -- M1: receipt reviewer guard
  -- -------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);

  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET amount_cents = 1 WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not change amount_cents';

  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET submitted_by = u_dept_leader WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not change submitted_by';

  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET storage_path = 'r/other.jpg' WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not change storage_path';

  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET merchant = 'Other', currency = 'USD', department_id = d_pw WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not change merchant/currency/department';

  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET status = 'approved', reviewed_by = u_finance WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not forge reviewed_by';

  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET status = 'synced_xero', xero_ref = 'XERO-SKIP' WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: submitted receipt cannot jump straight to synced_xero';
  v_checks := v_checks + 6;

  UPDATE public.department_receipts SET status = 'approved', reviewed_at = now(), decision_note = 'OK' WHERE id = v_rc;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  SELECT reviewed_by INTO v_uuid FROM public.department_receipts WHERE id = v_rc;
  ASSERT v_cnt = 1 AND v_uuid = u_dept_leader, 'M1: reviewer approves; reviewed_by pinned to caller';
  v_checks := v_checks + 1;

  -- self-approval: dept leader submits own receipt, then tries to approve it
  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);
  INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path)
  VALUES (d_ops, u_dept_leader, 2500, 'Self Shop', '2026-12-23', 'r/self.jpg')
  RETURNING id INTO v_rc_self;
  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET status = 'approved' WHERE id = v_rc_self;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not approve own receipt';
  v_checks := v_checks + 1;

  PERFORM set_config('request.jwt.claim.sub', u_finance::text, true);
  UPDATE public.department_receipts SET status = 'approved' WHERE id = v_rc_self;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'M1: finance admin may approve the leader''s receipt';

  UPDATE public.department_receipts
     SET status = 'synced_xero', xero_ref = 'XERO-M1-0001', xero_synced_at = now()
   WHERE id = v_rc;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'M1: finance admin may sync an approved receipt';
  v_checks := v_checks + 2;

  PERFORM set_config('request.jwt.claim.sub', u_dept_leader::text, true);
  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET status = 'submitted', xero_ref = NULL WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not revert a synced_xero receipt';

  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET xero_ref = 'XERO-CHANGED' WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not change xero_ref of a synced receipt';

  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET status = 'approved' WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: reviewer must not move synced_xero back to approved';

  DELETE FROM public.department_receipts WHERE id = v_rc;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 0, 'M1: synced receipt still cannot be deleted by reviewer';

  SELECT status, xero_ref INTO v_txt, v_txt FROM public.department_receipts WHERE id = v_rc;
  SELECT count(*) INTO v_cnt FROM public.department_receipts WHERE id = v_rc AND status = 'synced_xero' AND xero_ref = 'XERO-M1-0001';
  ASSERT v_cnt = 1, 'M1: synced receipt unchanged after blocked attempts';
  v_checks := v_checks + 5;

  PERFORM set_config('request.jwt.claim.sub', u_finance::text, true);
  v_caught := false;
  BEGIN
    UPDATE public.department_receipts SET xero_synced_at = NULL WHERE id = v_rc;
  EXCEPTION WHEN insufficient_privilege THEN v_caught := true;
  END;
  ASSERT v_caught, 'M1: finance admin must not clear xero_synced_at of a synced receipt';
  v_checks := v_checks + 1;

  -- admin override
  PERFORM set_config('request.jwt.claim.sub', u_admin::text, true);
  UPDATE public.department_receipts SET status = 'approved', amount_cents = 46000 WHERE id = v_rc;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  ASSERT v_cnt = 1, 'M1: admin may correct a synced receipt';
  v_checks := v_checks + 1;

  RESET ROLE;
  RAISE NOTICE 'ALL % REVIEW-FIX CHECKS PASSED', v_checks;
END;
$$;
