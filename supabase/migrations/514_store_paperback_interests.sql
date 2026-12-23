-- ============================================================
-- 514 — Store: "printed paperback" interest list
-- ============================================================
-- People can ask to hear when a printed paperback of a digital Store edition
-- (first: the Year-End Review 2026) can be bought. It is NOT an order: no
-- checkout, no charge. Staff email the payment window by hand later.
--
-- Proposed by Hub UI in docs/store-paperback-interest.md (#869); reviewed and
-- finalised by Hub Data. The app side is #869: the public form inserts with the
-- service-role client (src/app/(public)/store/p/[slug]/paperback-action.ts) and
-- the staff list reads with the signed-in staff member's own client, so RLS
-- decides (src/lib/store/paperback-interest.ts).
--
-- Differs from the proposal only by:
--   * the CHECKs are a little tighter (name already trimmed; email has no
--     whitespace/control characters and contains an @). Everything the app's
--     cleanPaperbackInput() produces already satisfies them;
--   * the SELECT policy wraps store_can_view() in (SELECT ...) so it is
--     evaluated once per statement, not per row;
--   * BEGIN/COMMIT with a lock_timeout, explicit service_role grant, comments.
--
-- Additive and safe to re-run. Nothing is seeded. Until this is applied the app
-- answers "not available yet" (42P01 / PGRST205 are handled), so it can ship first.
--
-- Access model
--   * anon / PUBLIC: no table privilege and no policy. Visitors never read or
--     write this table; the public form goes through a server action.
--   * authenticated: SELECT only, and only rows for store staff
--     (store_can_view(): store.view, store.manage or admin, the same helper the
--     other Store tables use for staff reads). No INSERT/UPDATE/DELETE grant and
--     no write policy, so signed-in users cannot add, edit or erase entries.
--   * service_role: ALL (bypasses RLS). The only writer.
--   New tables in public get default grants to authenticated and service_role
--   (and to anon when created by supabase_admin), so everything is revoked
--   first and granted back explicitly.
--
-- POPIA: holds a name and an email. Used only to tell the person when the
-- paperback can be bought. Not for marketing; it is not a comms contact list.
--
-- Deleting a store_products row deletes its interest rows (ON DELETE CASCADE).
--
-- Locks: CREATE TABLE and the constraint changes touch only this new, empty
-- table (plus a brief lock on store_products for the foreign key). lock_timeout
-- fails fast instead of queueing behind a long query: just re-run.
--
-- Rollback: supabase/rollbacks/514_store_paperback_interests.sql
-- Local check: supabase/tests/store_paperback_interests.sql
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.store_paperback_interests (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  uuid        NOT NULL REFERENCES public.store_products (id) ON DELETE CASCADE,
  name        text        NOT NULL,
  email       text        NOT NULL,
  source      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- One entry per person per product. A repeat is a 23505 the app reads as
  -- "already on the list".
  CONSTRAINT store_paperback_interests_product_id_email_key UNIQUE (product_id, email)
);

COMMENT ON TABLE public.store_paperback_interests IS
  'People who asked to hear when the printed paperback of a Store product can be bought. Not an order. Written only by the service role (public form server action); readable by store staff (store_can_view()). Personal information (name, email): POPIA.';
COMMENT ON COLUMN public.store_paperback_interests.email IS
  'Lower-cased by the app and enforced here, so (product_id, email) is unique per person regardless of how they typed it.';
COMMENT ON COLUMN public.store_paperback_interests.source IS
  'Optional short tag for where the sign-up came from (for example a share-link src). Max 64 characters.';

-- Re-run safe: drop-then-add, so a table that already exists (for example created
-- by hand from the proposal) still ends with exactly these constraints. They are
-- validated against existing rows and fail loudly (rolling the transaction back)
-- if any row is bad.
ALTER TABLE public.store_paperback_interests
  DROP CONSTRAINT IF EXISTS store_paperback_interests_name_check;
ALTER TABLE public.store_paperback_interests
  ADD CONSTRAINT store_paperback_interests_name_check
  CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 120);

ALTER TABLE public.store_paperback_interests
  DROP CONSTRAINT IF EXISTS store_paperback_interests_email_check;
ALTER TABLE public.store_paperback_interests
  ADD CONSTRAINT store_paperback_interests_email_check
  CHECK (email = lower(btrim(email))
         AND char_length(email) BETWEEN 3 AND 254
         AND position('@' IN email) > 1
         AND email !~ '[[:space:][:cntrl:]]');

ALTER TABLE public.store_paperback_interests
  DROP CONSTRAINT IF EXISTS store_paperback_interests_source_check;
ALTER TABLE public.store_paperback_interests
  ADD CONSTRAINT store_paperback_interests_source_check
  CHECK (source IS NULL OR char_length(source) BETWEEN 1 AND 64);

-- Staff list, newest first per product. The (product_id, email) unique index
-- covers the product_id foreign key too.
CREATE INDEX IF NOT EXISTS store_paperback_interests_product_created_idx
  ON public.store_paperback_interests (product_id, created_at DESC);

ALTER TABLE public.store_paperback_interests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "store paperback interests: staff read" ON public.store_paperback_interests;
CREATE POLICY "store paperback interests: staff read"
  ON public.store_paperback_interests FOR SELECT TO authenticated
  USING ((SELECT public.store_can_view()));

REVOKE ALL ON TABLE public.store_paperback_interests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.store_paperback_interests TO authenticated;
GRANT ALL ON TABLE public.store_paperback_interests TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT relrowsecurity FROM pg_class WHERE oid = 'public.store_paperback_interests'::regclass;  -- true
--   SELECT policyname, cmd, roles FROM pg_policies WHERE tablename = 'store_paperback_interests';   -- one SELECT policy, {authenticated}
--   SELECT grantee, privilege_type FROM information_schema.role_table_grants
--    WHERE table_name = 'store_paperback_interests' AND grantee IN ('anon', 'authenticated');       -- authenticated SELECT only
--   SELECT count(*) FROM public.store_paperback_interests;                                          -- 0 until the first sign-up
-- ============================================================
