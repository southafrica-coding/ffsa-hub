-- ============================================================
-- FFSA Hub — Migration 425: Store settings (flat shipping fee)
-- ============================================================
-- One store-wide delivery fee, South Africa only, held in a single-row
-- table (same shape as equipment_settings). services/store.ts reads and
-- upserts public.store_settings (id = true, shipping_fee_cents).
--
-- Numbered 425 so it sits after 414 on main and after 415–424 on
-- feat/departments-services, with no collision. 418 was skipped.
--
-- NOT APPLIED. Vercel previews share the production database, so applying
-- this anywhere is Jack's call. Run it by hand in the SQL Editor, after
-- 414 (and after 424 if that branch is already applied).
--
-- No seed INSERT. An empty table means delivery is off until an admin
-- sets the fee. A seed row of 0 would turn on free delivery on apply;
-- 0 is a valid "free delivery" setting, so the admin PATCH upserts the
-- row when they first choose a fee.
--
-- Access model
--   * anon / PUBLIC: no table privileges and no policies. Public
--     checkout, quote and shipping routes read the fee with the
--     service-role client (same pattern as store coupons and cover URLs).
--   * authenticated: SELECT if store_can_view(); INSERT and UPDATE if
--     store_can_manage() (admin PATCH upserts). No DELETE: the row stays
--     once created; a fee of 0 is how delivery is made free, and
--     removing the row is how delivery is turned off (service role or
--     a later change, not staff DELETE).
--   * service_role: ALL.
--
-- updated_at is stamped by the standard handle_updated_at() trigger on
-- UPDATE. There is no actor trigger: the API (and a signed-in manager
-- upsert) sets updated_by itself, including service-role writes.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.store_settings (
  id                  boolean PRIMARY KEY DEFAULT true CHECK (id),
  shipping_fee_cents  integer NOT NULL DEFAULT 0
                      CHECK (shipping_fee_cents BETWEEN 0 AND 1000000),
  updated_by          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.store_settings IS
  'Single-row store-wide settings (id = true). The public shipping fee is served by the API; anon has no direct access. No seed row: an empty table means delivery is off until an admin upserts a fee.';

ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.store_settings;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.store_settings
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP POLICY IF EXISTS "store settings: staff read" ON public.store_settings;
DROP POLICY IF EXISTS "store settings: staff update" ON public.store_settings;
DROP POLICY IF EXISTS "store settings: staff insert" ON public.store_settings;
DROP POLICY IF EXISTS "store settings: staff write" ON public.store_settings;

CREATE POLICY "store settings: staff read"
  ON public.store_settings FOR SELECT TO authenticated
  USING (public.store_can_view());

CREATE POLICY "store settings: staff update"
  ON public.store_settings FOR UPDATE TO authenticated
  USING (public.store_can_manage())
  WITH CHECK (public.store_can_manage());

CREATE POLICY "store settings: staff insert"
  ON public.store_settings FOR INSERT TO authenticated
  WITH CHECK (public.store_can_manage());

REVOKE ALL ON TABLE public.store_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.store_settings TO authenticated;
GRANT INSERT, UPDATE ON TABLE public.store_settings TO authenticated;
GRANT ALL ON TABLE public.store_settings TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying)
-- ------------------------------------------------------------
--   SELECT count(*) FROM public.store_settings;          -- 0 until an admin upserts
--   SELECT relrowsecurity FROM pg_class WHERE relname = 'store_settings';  -- true
--   -- anon has no table privilege; store.view can SELECT but not write;
--   -- store.manage can INSERT and UPDATE; a second row is refused.
-- ============================================================
