-- ============================================================
-- FFSA Hub — Migration 462: campaign-drip-send HMAC job
-- ============================================================
-- Swaps the campaign-drip-send pg_cron job from
--   Authorization: Bearer <vault ffsa_cron_secret>
-- to a 5-minute HMAC, so the shared CRON_SECRET never enters
-- pg_net's PUBLIC-readable net.http_request_queue. The secret
-- is used only inside pgcrypto's hmac() in the job's own
-- backend; only the derived token is queued.
--
--   Authorization: Drip <w>.<hex>
--   w   = floor(unix seconds / 300)
--   hex = encode(hmac('drip:' || w, ffsa_cron_secret, 'sha256'), 'hex')
--
-- w is computed per run inside the job command (now(), not a
-- number frozen at apply time). The endpoint accepts windows
-- w-1, w, w+1 only. Vault secret names are unchanged; rotation
-- stays vault.update_secret(...) + the CRON_SECRET env var.
--
-- Looks up the job by jobname (not a hardcoded id) and
-- cron.alter_job's only the command. URL, timeout (55000) and
-- */5 * * * * schedule stay as they are in migration 152.
--
-- Numbered 462. 459 is on origin/main (141168ac, #790). 460
-- (feat/missio-pco-team-map) and 461 (feat/whatsapp-schedule-
-- request) are unpushed drafts. No 462 file on origin/main or
-- any remote branch.
--
-- ── APPLY (Jack's own approval required; do not apply yet) ──
-- Apply ONLY after the app deploy (fix/drip-cron-hmac) is live
-- on prod. The app accepts both Bearer and Drip, so the current
-- job keeps working until this migration runs. If this runs
-- first, every drip call 401s.
--
-- First confirm vault ffsa_cron_secret equals the Vercel prod
-- CRON_SECRET byte for byte (no trailing newline or space). A
-- mismatch = silent 401s and stalled sends; the DB raises
-- nothing. Check by comparing lengths/hashes, never by
-- printing the secret. Pre-check:
--   select status_code, count(*) from net._http_response group by 1;
-- Recent 200s mean today's Bearer, which comes from the same
-- vault entry, already matches, so the HMAC will too.
--
-- After apply, within 10 minutes: cron.job_run_details shows
-- succeeded, and net._http_response status is 200, with no
-- new 401s.
--
-- Rollback (supabase/rollbacks/462_drip_cron_hmac_job.sql)
-- re-applies 152's Bearer cron.schedule block exactly.
-- Run the rollback BEFORE any app revert. If the app is
-- reverted first, the old route rejects Drip, and with
-- CRON_SECRET set every drip call gets 401.
--
-- ── NET_CALLERS_ALLOWED (not changed on this branch) ───────
-- The close-anon-pg-net guard (fix/close-anon-pg-net at
-- 9211f877, unpushed) allow-lists only
-- 152_campaign_drip_pg_cron.sql. This file also calls
-- net.http_get inside the job command, so when that guard
-- lands, add this entry to NET_CALLERS_ALLOWED in
-- src/lib/security/pg-net-access.test.ts:
--
--   "462_drip_cron_hmac_job.sql"
--
-- This branch is off origin/main, which does not have the
-- guard; do not cherry-pick it here.
--
-- NOT APPLIED. Vercel previews share the production database.
-- Prod is read-only until Jack says otherwise. No secrets in
-- this file; the job reads vault at run time.
--
-- pgcrypto 1.3 lives in schema `extensions` on prod (catalog
-- check, 30 Nov 2026). The job calls extensions.hmac.

do $do$
declare
  jid bigint;
begin
  select jobid into jid from cron.job where jobname = 'campaign-drip-send';
  if jid is null then
    raise exception 'campaign-drip-send job not found';
  end if;

  perform cron.alter_job(
    job_id  := jid,
    command := $job$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets
            where name = 'ffsa_app_url') || '/api/cron/send-scheduled',
    headers := jsonb_build_object(
      'Authorization',
      'Drip ' || t.w || '.' || encode(
        extensions.hmac(
          'drip:' || t.w,
          (select decrypted_secret from vault.decrypted_secrets
           where name = 'ffsa_cron_secret'),
          'sha256'),
        'hex')
    ),
    timeout_milliseconds := 55000
  )
  from (select floor(extract(epoch from now()) / 300)::bigint as w) t;
  $job$
  );
end
$do$;
