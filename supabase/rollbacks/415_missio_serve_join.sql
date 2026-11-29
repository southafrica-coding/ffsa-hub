-- ============================================================
-- Rollback for 415_missio_serve_join.sql
-- ============================================================
-- DRAFT. Not applied to any hosted database by the change that
-- adds this file. Drops only the objects migration 415 created.
-- Converts any onramp sessions back to a closed menu session
-- before restoring the original flow check. Does not touch
-- organisations, contacts, house_churches, WhatsApp threads,
-- or earlier Missio migrations.
-- ============================================================

DROP TRIGGER IF EXISTS missio_serve_submissions_house ON public.missio_serve_submissions;
DROP TRIGGER IF EXISTS missio_serve_submissions_org ON public.missio_serve_submissions;
DROP TRIGGER IF EXISTS missio_serve_join_tokens_org ON public.missio_serve_join_tokens;

DROP TABLE IF EXISTS public.missio_serve_people;
DROP TABLE IF EXISTS public.missio_serve_submissions;
DROP TABLE IF EXISTS public.missio_serve_join_tokens;

DROP FUNCTION IF EXISTS public.missio_serve_join_house_in_org();
DROP FUNCTION IF EXISTS public.missio_serve_join_org_is_missio();

UPDATE public.missio_whatsapp_bot_sessions
SET
  flow = 'menu',
  step = 'main',
  closed_at = COALESCE(closed_at, now()),
  closed_reason = COALESCE(closed_reason, 'cancelled')
WHERE flow = 'onramp';

ALTER TABLE public.missio_whatsapp_bot_sessions
  DROP CONSTRAINT IF EXISTS missio_whatsapp_bot_sessions_flow_check;

ALTER TABLE public.missio_whatsapp_bot_sessions
  ADD CONSTRAINT missio_whatsapp_bot_sessions_flow_check
  CHECK (flow IN ('menu', 'serve', 'rest'));
