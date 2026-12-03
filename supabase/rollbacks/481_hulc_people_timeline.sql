-- Rollback for 481_hulc_people_timeline.sql
--
-- Roll back 482 first (its RPCs return public.hulc_people).
-- Drops the newcomer tables, their triggers, policies and helper
-- functions. ALL NEWCOMER DATA (people, phones, responses, prayer
-- needs, timeline, contact and access logs) IS LOST; export first
-- if it matters. CRM contacts rows created at capture stay in
-- public.contacts (this rollback does not touch contacts).
-- Idempotent; safe where 481 was never applied.
-- Run on prod only with Jack's explicit OK.

BEGIN;

DROP TABLE IF EXISTS public.hulc_access_log;
DROP TABLE IF EXISTS public.hulc_contact_log;
DROP TABLE IF EXISTS public.hulc_timeline;
DROP TABLE IF EXISTS public.hulc_person_private;
DROP TABLE IF EXISTS public.hulc_person_responses;
DROP TABLE IF EXISTS public.hulc_captures;
DROP TABLE IF EXISTS public.hulc_person_contacts;
DROP TABLE IF EXISTS public.hulc_people;
DROP TABLE IF EXISTS public.hulc_consent_texts;
DROP TABLE IF EXISTS public.hulc_core_cap_locks;

DROP FUNCTION IF EXISTS public.hulc_can_see_capture(uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_can_see_private(uuid);
DROP FUNCTION IF EXISTS public.hulc_can_see_person(uuid);
DROP FUNCTION IF EXISTS public.hulc_person_access(uuid);
DROP FUNCTION IF EXISTS public.hulc_contact_log_timeline();
DROP FUNCTION IF EXISTS public.hulc_captures_timeline();
DROP FUNCTION IF EXISTS public.hulc_people_timeline_insert();
DROP FUNCTION IF EXISTS public.hulc_people_timeline();
DROP FUNCTION IF EXISTS public.hulc_person_private_minor_rules();
DROP FUNCTION IF EXISTS public.hulc_person_responses_before_insert();
DROP FUNCTION IF EXISTS public.hulc_person_contacts_minor_rules();
DROP FUNCTION IF EXISTS public.hulc_people_before_write();
DROP FUNCTION IF EXISTS public.hulc_append_only_guard();

COMMIT;
