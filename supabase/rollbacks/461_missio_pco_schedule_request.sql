-- Rollback for 461_missio_pco_schedule_request.sql
--
-- Drops the four tables 461 added (policies, grants, triggers,
-- indexes and the receipts identity sequence go with them), then
-- the trigger function public.missio_pco_assignments_status_stamp().
-- Does not touch public.handle_updated_at(), public.is_admin(),
-- public.is_active_hub_user(), public.has_org_role_id(),
-- missio_whatsapp_threads or organisations, which other objects use.
-- Any rows written after apply (assignments, ledger, receipts,
-- writeback audit) are lost; export them first if they matter.
-- Idempotent: safe to run more than once, and safe on a database
-- where 461 was never applied. Children first: the child FKs are
-- ON DELETE RESTRICT, but DROP TABLE removes them with the child
-- table, so the order below never trips them.
--
-- Also the required first step before re-applying 461 on any DB
-- that has an earlier 461 draft (854bfb52 / 22fd6bca): the draft
-- tables lack later columns, FKs and UNIQUEs, and CREATE TABLE IF
-- NOT EXISTS won't add them. Prod never had a draft.
--
-- Indexes, including missio_pco_writebacks_inbound_message_key
-- (full unique in drafts up to 3ff10ffd, partial on status IN
-- ('pending','succeeded') since), go with their tables; no
-- separate DROP INDEX is needed. The forward file also drops and
-- recreates that index, so a re-apply upgrades it in place.
--
-- Run on prod only with Jack's explicit OK.

BEGIN;

DROP TABLE IF EXISTS public.missio_pco_writebacks;
DROP TABLE IF EXISTS public.missio_pco_wa_messages;
DROP TABLE IF EXISTS public.missio_pco_webhook_receipts;
DROP TABLE IF EXISTS public.missio_pco_assignments;
-- Trigger went with the table; now its function.
DROP FUNCTION IF EXISTS public.missio_pco_assignments_status_stamp();

COMMIT;
