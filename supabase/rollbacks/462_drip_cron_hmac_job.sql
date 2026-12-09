-- Rollback for 462_drip_cron_hmac_job.sql
--
-- Restores the campaign-drip-send job to 152's Bearer command
-- by re-applying 152's cron.unschedule + cron.schedule block
-- exactly (same jobname, so a new job is scheduled in place
-- of the HMAC one; the jobid may change). URL, timeout
-- (55000) and */5 * * * * schedule are 152's.
--
-- Run this BEFORE any app revert. If the app is reverted
-- first, the old route rejects Drip, and with CRON_SECRET
-- set every drip call gets 401.
--
-- Run on prod only with Jack's explicit OK.
-- Idempotent: safe to run more than once; leaves the job on
-- the 152 Bearer command. If 462 was never applied, this
-- still resets the job to 152's command (same as re-running
-- 152's schedule block).
--
-- No secrets in this file; the job reads vault at run time.

BEGIN;

select cron.unschedule('campaign-drip-send')
where exists (select 1 from cron.job where jobname = 'campaign-drip-send');

-- Every 5 minutes, ping the send-scheduled endpoint. It is idempotent and
-- self-throttling: it sends only up to the remaining hourly budget and skips
-- when the budget is spent, so calling it often is safe. Reads URL + secret
-- from Vault so no secret lives in this file.
select cron.schedule(
  'campaign-drip-send',
  '*/5 * * * *',
  $job$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets
            where name = 'ffsa_app_url') || '/api/cron/send-scheduled',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets
                    where name = 'ffsa_cron_secret')
    ),
    timeout_milliseconds := 55000
  );
  $job$
);

COMMIT;
