-- Rollback for 546_canonical_people_linking_phase1.sql
-- Removes only the additive columns, indexes, view, and helper RPC added by 546.
-- Does NOT touch existing columns (users.contact_id, missio_serve_submissions.contact_id,
-- orders.buyer_contact_id, donor_statement_lines.contact_id).

SET lock_timeout = '5s';

DROP FUNCTION IF EXISTS public.backfill_canonical_contact_links(boolean, text[]);
DROP VIEW IF EXISTS public.v_canonical_contact_link_coverage;

-- idx_orders_buyer_contact_id is not created by 546 (duplicate of 057's
-- idx_orders_buyer_contact). Dropped here only if an earlier copy of 546 made it.
DROP INDEX IF EXISTS public.idx_orders_buyer_contact_id;
DROP INDEX IF EXISTS public.idx_missio_serve_submissions_contact_id;
DROP INDEX IF EXISTS public.idx_users_contact_id;

DROP INDEX IF EXISTS public.idx_ffx_track_intent_surveys_contact_id;
ALTER TABLE public.ffx_track_intent_surveys DROP COLUMN IF EXISTS contact_id;

DROP INDEX IF EXISTS public.idx_reference_requests_referee_contact_id;
ALTER TABLE public.reference_requests DROP COLUMN IF EXISTS referee_contact_id;

DROP INDEX IF EXISTS public.idx_vehicle_booking_drivers_contact_id;
ALTER TABLE public.vehicle_booking_drivers DROP COLUMN IF EXISTS contact_id;

DROP INDEX IF EXISTS public.idx_donor_statement_lines_hub_contact_id;
ALTER TABLE public.donor_statement_lines DROP COLUMN IF EXISTS hub_contact_id;

DROP INDEX IF EXISTS public.idx_household_members_contact_id;
ALTER TABLE public.household_members DROP COLUMN IF EXISTS contact_id;

DROP INDEX IF EXISTS public.idx_prayer_set_people_contact_id;
ALTER TABLE public.prayer_set_people DROP COLUMN IF EXISTS contact_id;

DROP INDEX IF EXISTS public.idx_missio_serve_people_contact_id;
ALTER TABLE public.missio_serve_people DROP COLUMN IF EXISTS contact_id;

DROP INDEX IF EXISTS public.idx_store_paperback_interests_contact_id;
ALTER TABLE public.store_paperback_interests DROP COLUMN IF EXISTS contact_id;

DROP INDEX IF EXISTS public.idx_store_entitlements_contact_id;
ALTER TABLE public.store_entitlements DROP COLUMN IF EXISTS contact_id;

DROP INDEX IF EXISTS public.idx_store_orders_contact_id;
ALTER TABLE public.store_orders DROP COLUMN IF EXISTS contact_id;

DROP INDEX IF EXISTS public.idx_library_persons_contact_id;
ALTER TABLE public.library_persons DROP COLUMN IF EXISTS contact_id;

RESET lock_timeout;
