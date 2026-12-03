-- ============================================================
-- HULC seed: regions and campuses — NOT APPLIED
-- ============================================================
-- Not a migration. Run only with Jack's OK, after 479 is applied.
-- The list is the HULC blueprint's (plan §1 "Shape"). It is NOT
-- confirmed: TJ, Ashlyn and Chandré own the final campus list and
-- statuses (plan §5b). Edit before running. Colours are left NULL
-- for the campus admin screen.
--
-- Idempotent: ON CONFLICT (slug) DO NOTHING.
-- ============================================================

BEGIN;

INSERT INTO public.hulc_regions (slug, name, sort_order) VALUES
  ('gauteng',      'Gauteng',      10),
  ('free-state',   'Free State',   20),
  ('western-cape', 'Western Cape', 30)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.hulc_campuses (region_id, slug, name, kind, status, city, sort_order)
SELECT r.id, v.slug, v.name, v.kind, v.status, v.city, v.sort_order
FROM (VALUES
  -- region          slug                 name                 kind          status       city              sort
  ('gauteng',      'tuks',              'Tuks',              'university', 'scouting', 'Pretoria',        10),
  ('gauteng',      'wits',              'Wits',              'university', 'scouting', 'Johannesburg',    20),
  ('free-state',   'ufs-bloem',         'UFS Bloem',         'university', 'scouting', 'Bloemfontein',    10),
  ('western-cape', 'uct',               'UCT',               'university', 'scouting', 'Cape Town',       10),
  ('western-cape', 'stellenbosch',      'Stellenbosch',      'university', 'scouting', 'Stellenbosch',    20),
  ('western-cape', 'tygerberg',         'Tygerberg',         'university', 'scouting', 'Cape Town',       30),
  -- Living Room Tours (farm towns) has no region in the brief; Free State is a placeholder.
  ('free-state',   'living-room-tours', 'Living Room Tours', 'community',  'scouting', NULL,              90)
) AS v(region_slug, slug, name, kind, status, city, sort_order)
JOIN public.hulc_regions r ON r.slug = v.region_slug
ON CONFLICT (slug) DO NOTHING;

COMMIT;
