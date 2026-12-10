-- ============================================================
-- FFSA Hub — Rollback 505: comms segments and audience v2
--
-- Drops everything 505 added. DESTRUCTIVE: saved segments, campaign_lists,
-- campaign_segments rows and campaigns.require_consent_basis values are lost.
-- v_campaign_audience (v1) was never touched and is left as is. Idempotent.
-- ============================================================

BEGIN;

DROP VIEW IF EXISTS public.v_contact_engagement;
DROP FUNCTION IF EXISTS public.campaign_audience_breakdown(uuid);
DROP VIEW IF EXISTS public.v_campaign_audience_v2;
DROP VIEW IF EXISTS public.v_campaign_audience_candidates;
DROP TABLE IF EXISTS public.campaign_segments;
DROP TABLE IF EXISTS public.campaign_lists;
ALTER TABLE public.campaigns DROP COLUMN IF EXISTS require_consent_basis;
DROP FUNCTION IF EXISTS public.segment_members_preview(jsonb, integer);
DROP FUNCTION IF EXISTS public.segment_members(uuid);
DROP FUNCTION IF EXISTS public.segment_rule_contacts(jsonb);
DROP TABLE IF EXISTS public.segments;
DROP FUNCTION IF EXISTS public.segment_rule_is_valid(jsonb, integer);

COMMIT;
