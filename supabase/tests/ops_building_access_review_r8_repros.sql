-- Review 66bd42e8 S1/S2 repros, written so they parse against r8 AND r9.
-- Each line prints PASS (attack refused / press not blocked) or FAIL.
-- Run: the part of ops_building_access_rls.sql before section 8 (seed + onboarding), then this file. On r8 (66bd42e8) all five print FAIL; on r9 all PASS.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION public.try(stmt text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  BEGIN EXECUTE stmt INTO r; RETURN coalesce(r, 'ran'); EXCEPTION WHEN OTHERS THEN RETURN 'ERR ' || SQLSTATE; END;
END $$;
GRANT EXECUTE ON FUNCTION public.try(text) TO authenticated, anon, service_role;
DELETE FROM public.ops_access_alarm_state;
SET ROLE authenticated;
-- Uma (3333) is onboarded at this point; Xan (9999) is a plain signed-in user.
SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', false);
SELECT CASE WHEN public.try($s$SELECT public.ops_access_log_alarm('arm',1,'ok',null,200,'armed',false)::text$s$) LIKE 'ERR %'
         AND public.try($s$SELECT public.ops_access_log_alarm(auth.uid(),'arm',1,'ok',null,200,'armed',false)::text$s$) LIKE 'ERR %'
       THEN 'PASS' ELSE 'FAIL' END AS "S1.1 onboarded user forges an ok log row";
SELECT CASE WHEN public.try($s$INSERT INTO public.ops_access_alarm_state (area,label,state,updated_at) VALUES (1,'Main (spoofed)','armed',now()+interval '1 day')
  ON CONFLICT (area) DO UPDATE SET state='armed', label='Main (spoofed)', updated_at=now()+interval '1 day' RETURNING state$s$) LIKE 'ERR %'
       THEN 'PASS' ELSE 'FAIL' END AS "S1.2 onboarded user spoofs the cached state";
SELECT CASE WHEN public.try($s$SELECT public.ops_access_olarm_claim('read')::text$s$) LIKE 'ERR %'
         AND public.try($s$SELECT public.ops_access_olarm_claim(auth.uid(),'read')::text$s$) LIKE 'ERR %'
       THEN 'PASS' ELSE 'FAIL' END AS "S1.3 onboarded user takes the Olarm slot directly";
SELECT set_config('request.jwt.claim.sub', '99999999-9999-9999-9999-999999999999', false);
SELECT CASE WHEN public.try($s$SELECT count(public.ops_access_log_alarm('arm',1,'refused',repeat('x',500),403,'alarm',false))::text FROM generate_series(1,50)$s$) LIKE 'ERR %'
         AND public.try($s$SELECT count(public.ops_access_log_alarm(auth.uid(),'arm',1,'refused',repeat('x',500),403,'alarm',false))::text FROM generate_series(1,50)$s$) LIKE 'ERR %'
       THEN 'PASS' ELSE 'FAIL' END AS "S1.4 outsider spams 50 refused rows";
RESET ROLE;
-- S2 (O3): the page-open read, then the same person's press 1 s later.
-- r8: called as the user (1-arg); r9: called by the server (service role, 2-arg).
UPDATE public.ops_access_olarm_throttle SET last_call_at = NULL;
DO $$
DECLARE r8 boolean := to_regprocedure('public.ops_access_olarm_claim(text)') IS NOT NULL; first jsonb; second jsonb;
BEGIN
  IF r8 THEN
    PERFORM set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', true);
    EXECUTE $q$SELECT public.ops_access_olarm_claim('read')$q$ INTO first;
    PERFORM pg_sleep(1);
    EXECUTE $q$SELECT public.ops_access_olarm_claim('action')$q$ INTO second;
  ELSE
    EXECUTE $q$SELECT public.ops_access_olarm_claim('33333333-3333-3333-3333-333333333333'::uuid, 'read')$q$ INTO first;
    PERFORM pg_sleep(1);
    EXECUTE $q$SELECT public.ops_access_olarm_claim('33333333-3333-3333-3333-333333333333'::uuid, 'action')$q$ INTO second;
  END IF;
  RAISE WARNING 'S2 open page then press: read=% press=% -> %', first, second, CASE WHEN (second->>'ok')::boolean THEN 'PASS' ELSE 'FAIL' END;
END $$;
