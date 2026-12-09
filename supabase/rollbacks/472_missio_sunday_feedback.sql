-- Rollback for 472_missio_sunday_feedback.sql
--
-- Drops the two tables 472 added (policies, grants, triggers,
-- indexes, FORCE RLS, team_name and constraints —
-- including the tightened team_name whitespace CHECK
-- and the team_answers 16 KiB CHECK — go with them).
-- No extra ALTER is needed. Does not touch
-- public.handle_updated_at(), public.is_active_hub_user(),
-- public.has_org_role_id(), organisations, missio_pco_team_map,
-- missio_pco_config, missio_house_feedback, missio_feedback_links
-- or missio_followups, which other objects use.
-- Any rows written after apply (invites and submitted notes)
-- are lost; export them first if they matter.
-- Idempotent: safe to run more than once, and safe on a
-- database where 472 was never applied. Child first: the
-- feedback FK is ON DELETE RESTRICT, but DROP TABLE removes
-- it with the child table, so the order below never trips it.
--
-- Run on prod only with Jack's explicit OK.

BEGIN;

DROP TABLE IF EXISTS public.missio_sunday_feedback;
DROP TABLE IF EXISTS public.missio_sunday_feedback_invites;

COMMIT;
