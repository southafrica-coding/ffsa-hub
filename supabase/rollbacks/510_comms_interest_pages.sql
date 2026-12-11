-- ============================================================
-- FFSA Hub — Rollback 510: Communications interest sign-up pages
--
-- Drops the public view, both tables (sign-ups first) and the validator.
-- DESTROYS every interest page and sign-up row. contact_labels and
-- consent_events rows (ticked sign-ups) and contact_labels rows (every
-- sign-up) that the server wrote are NOT touched.
-- Idempotent.
-- ============================================================

BEGIN;

DROP VIEW IF EXISTS public.v_comms_interest_pages_public;
DROP TABLE IF EXISTS public.comms_interest_signups;
DROP TABLE IF EXISTS public.comms_interest_pages;
DROP FUNCTION IF EXISTS public.comms_interest_form_is_valid(jsonb);

COMMIT;
