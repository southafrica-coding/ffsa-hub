-- ============================================================
-- FFSA Hub — Migration 466: room notes and photos
-- ============================================================
-- Gideon, 4 Dec 2026 (docs/operations-plan.md, "Buildings & spaces").
--
--   • A room's page keeps a dated notes log: the operations team and
--     Hospitality add a note ("Painted 3 Dec", "Window sticks"); each shows
--     who wrote it and when, and none is changed afterwards.
--   • Photos: the team and Hospitality upload photos onto a room's page,
--     and a copy of every photo sent with a Slack maintenance request is
--     kept on the request (and so on its room).
--
-- Photos live in the private 'ops-photos' bucket at <photo id>.<ext>
-- (CHECK below). The bucket has NO storage.objects policies, on purpose,
-- as for visa documents (361): routes read the ops_photos row as the user
-- (RLS decides), then upload, sign a short-lived URL or remove the file
-- with the service role (src/lib/operations/photos.ts).
--
-- NOT APPLIED. Applying it anywhere is Jack's call; run it by hand in the
-- SQL Editor after 465. Numbered 466: main has 462 and 470–478; 463 is
-- #728, 464/465 are #804 (checked 4 Dec 2026).
--
-- ROLLBACK:
--   DROP TABLE IF EXISTS public.ops_photos, public.ops_room_notes;
--   DELETE FROM storage.objects WHERE bucket_id = 'ops-photos';
--   DELETE FROM storage.buckets WHERE id = 'ops-photos';
-- ============================================================

-- ── 1. The notes log ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ops_room_notes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id         uuid NOT NULL REFERENCES public.ops_rooms (id) ON DELETE CASCADE,
  body            text NOT NULL,
  author_user_id  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  author_name     text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_room_notes_body_len CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000)
);
CREATE INDEX IF NOT EXISTS ops_room_notes_room ON public.ops_room_notes (room_id, created_at DESC);

-- ── 2. Photos ───────────────────────────────────────────────
-- On a room (uploaded on its page) or on a request (sent with it from
-- Slack). A request's photo has no room of its own: it shows on whichever
-- room the request is in, so moving the request moves its photos.
CREATE TABLE IF NOT EXISTS public.ops_photos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id           uuid REFERENCES public.ops_rooms (id) ON DELETE SET NULL,
  item_id           uuid REFERENCES public.ops_items (id) ON DELETE CASCADE,
  path              text NOT NULL,
  content_type      text NOT NULL,
  caption           text,
  source            text NOT NULL DEFAULT 'upload',
  taken_by_user_id  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  taken_by_name     text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_photos_where CHECK (room_id IS NOT NULL OR item_id IS NOT NULL),
  CONSTRAINT ops_photos_source CHECK (source IN ('upload', 'request')),
  CONSTRAINT ops_photos_path CHECK (path = id::text || '.' || split_part(path, '.', 2) AND split_part(path, '.', 2) IN ('jpg', 'png', 'webp', 'heic')),
  CONSTRAINT ops_photos_type CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/heic')),
  CONSTRAINT ops_photos_caption_len CHECK (caption IS NULL OR char_length(caption) <= 200)
);
CREATE UNIQUE INDEX IF NOT EXISTS ops_photos_path_key ON public.ops_photos (path);
CREATE INDEX IF NOT EXISTS ops_photos_room ON public.ops_photos (room_id, created_at DESC) WHERE room_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ops_photos_item ON public.ops_photos (item_id) WHERE item_id IS NOT NULL;

-- ── 3. RLS ──────────────────────────────────────────────────
ALTER TABLE public.ops_room_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_photos     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ops_room_notes, public.ops_photos FROM anon;

-- Notes: the team and Hospitality read and add (as themselves); nobody
-- edits a note; admins can remove one.
DROP POLICY IF EXISTS ops_room_notes_select ON public.ops_room_notes;
CREATE POLICY ops_room_notes_select ON public.ops_room_notes
  FOR SELECT TO authenticated USING (public.is_ops_hospitality());
DROP POLICY IF EXISTS ops_room_notes_insert ON public.ops_room_notes;
CREATE POLICY ops_room_notes_insert ON public.ops_room_notes
  FOR INSERT TO authenticated WITH CHECK (public.is_ops_hospitality() AND author_user_id = auth.uid());
DROP POLICY IF EXISTS ops_room_notes_delete ON public.ops_room_notes;
CREATE POLICY ops_room_notes_delete ON public.ops_room_notes
  FOR DELETE TO authenticated USING (public.is_admin());

-- Photos: the team and Hospitality see every one; whoever a request was
-- given to sees that request's photos (as they see the request, 439).
-- Uploads are the team's and Hospitality's, as themselves; request photos
-- are written by the Slack intake (service role). The person who uploaded
-- a photo, or an admin, removes it.
DROP POLICY IF EXISTS ops_photos_select ON public.ops_photos;
CREATE POLICY ops_photos_select ON public.ops_photos
  FOR SELECT TO authenticated
  USING (
    public.is_ops_hospitality()
    OR (item_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.ops_items i WHERE i.id = item_id AND i.owner_user_id = auth.uid())));
DROP POLICY IF EXISTS ops_photos_insert ON public.ops_photos;
CREATE POLICY ops_photos_insert ON public.ops_photos
  FOR INSERT TO authenticated
  WITH CHECK (public.is_ops_hospitality() AND source = 'upload' AND taken_by_user_id = auth.uid());
DROP POLICY IF EXISTS ops_photos_delete ON public.ops_photos;
CREATE POLICY ops_photos_delete ON public.ops_photos
  FOR DELETE TO authenticated USING (taken_by_user_id = auth.uid() OR public.is_admin());

GRANT SELECT, INSERT, DELETE ON public.ops_room_notes, public.ops_photos TO authenticated;

-- ── 4. The private bucket ───────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('ops-photos', 'ops-photos', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic'])
-- DO UPDATE: if it was made by hand (say, public), this makes it private.
ON CONFLICT (id) DO UPDATE
  SET public             = false,
      file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
-- No storage.objects policies: only the service role touches the files.
