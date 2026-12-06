-- ==============================================================================
-- MIU: MONTHSARY SURPRISE & TEMPORARY 24H CHAT THEME MIGRATION
-- Run this script in your Supabase SQL Editor:
-- Supabase Dashboard -> SQL Editor -> New Query -> Paste -> Run
--
-- Features:
-- 1. Stores shared conversation theme state on public.conversations
-- 2. Stores surprise events and 24-hour UTC activation/expiry in public.conversation_surprises
-- 3. Tracks per-user independent popup view/dismiss status in public.conversation_surprise_views
-- 4. Enforces strict RLS for conversation participants only
-- 5. Provides idempotent atomic RPCs + automatic server-side UTC 24h expiry (+ pg_cron if enabled)
-- 6. Enables Supabase Realtime sync on conversations and conversation_surprises
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- STEP 1: Add theme state columns to existing conversations table
-- ------------------------------------------------------------------------------
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS active_theme TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS previous_theme TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN IF NOT EXISTS theme_expires_at TIMESTAMPTZ;

-- ------------------------------------------------------------------------------
-- STEP 2: Create conversation_surprises table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversation_surprises (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT 'Happy 3 Months of Us',
  subtitle TEXT NOT NULL DEFAULT 'Ninety days of little laughs, quiet moments, and choosing each other every single day.',
  theme_key TEXT NOT NULL DEFAULT 'monthsary_rose',
  previous_theme TEXT NOT NULL DEFAULT 'default',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'expired')),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  activated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  activated_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT unique_surprise_per_conversation_event UNIQUE (conversation_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_conversation_surprises_conv_status
  ON public.conversation_surprises(conversation_id, status);

CREATE INDEX IF NOT EXISTS idx_conversation_surprises_active_expiry
  ON public.conversation_surprises(expires_at)
  WHERE status = 'active';

-- ------------------------------------------------------------------------------
-- STEP 3: Create per-user popup visibility table
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversation_surprise_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  surprise_id UUID NOT NULL REFERENCES public.conversation_surprises(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  opened_surprise BOOLEAN NOT NULL DEFAULT false,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  dismissed_at TIMESTAMPTZ,
  CONSTRAINT unique_surprise_view_per_user UNIQUE (surprise_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_surprise_views_user_conv
  ON public.conversation_surprise_views(user_id, conversation_id);

-- ------------------------------------------------------------------------------
-- STEP 4: Enable strict Row Level Security (RLS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.conversation_surprises ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_surprise_views ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view conversation surprises" ON public.conversation_surprises;
CREATE POLICY "Members can view conversation surprises"
ON public.conversation_surprises FOR SELECT
USING (public.is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "Members can view their own surprise view status" ON public.conversation_surprise_views;
CREATE POLICY "Members can view their own surprise view status"
ON public.conversation_surprise_views FOR SELECT
USING (
  user_id = auth.uid()
  AND public.is_conversation_member(conversation_id)
);

DROP POLICY IF EXISTS "Members can insert their own surprise view status" ON public.conversation_surprise_views;
CREATE POLICY "Members can insert their own surprise view status"
ON public.conversation_surprise_views FOR INSERT
WITH CHECK (
  user_id = auth.uid()
  AND public.is_conversation_member(conversation_id)
);

DROP POLICY IF EXISTS "Members can update their own surprise view status" ON public.conversation_surprise_views;
CREATE POLICY "Members can update their own surprise view status"
ON public.conversation_surprise_views FOR UPDATE
USING (
  user_id = auth.uid()
  AND public.is_conversation_member(conversation_id)
)
WITH CHECK (
  user_id = auth.uid()
  AND public.is_conversation_member(conversation_id)
);

-- ------------------------------------------------------------------------------
-- STEP 5: Server-side UTC expiry helper & scheduled cleanup function
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_due_conversation_surprises(p_conversation_id UUID DEFAULT NULL)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_expired_count INT := 0;
BEGIN
  WITH expired_rows AS (
    UPDATE public.conversation_surprises cs
    SET status = 'expired',
        updated_at = v_now
    WHERE cs.status = 'active'
      AND cs.expires_at IS NOT NULL
      AND cs.expires_at <= v_now
      AND (p_conversation_id IS NULL OR cs.conversation_id = p_conversation_id)
    RETURNING cs.id, cs.conversation_id, cs.previous_theme, cs.theme_key
  ),
  restored_convs AS (
    UPDATE public.conversations c
    SET active_theme = er.previous_theme,
        theme_expires_at = NULL,
        updated_at = v_now
    FROM expired_rows er
    WHERE c.id = er.conversation_id
      AND c.active_theme = er.theme_key
    RETURNING c.id
  )
  SELECT count(*)::INT INTO v_expired_count FROM expired_rows;

  RETURN v_expired_count;
END;
$$;

-- ------------------------------------------------------------------------------
-- STEP 6: Idempotent RPC to fetch/init surprise state + server UTC clock
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_conversation_surprise_state(
  p_conversation_id UUID,
  p_event_key TEXT DEFAULT '3_month_monthsary'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_now TIMESTAMPTZ := now();
  v_conv RECORD;
  v_surprise RECORD;
  v_view RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_conversation_member(p_conversation_id) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  -- 1. Enforce server-side UTC expiry before reading state
  PERFORM public.expire_due_conversation_surprises(p_conversation_id);

  -- 2. Idempotently ensure the surprise event exists once for this conversation
  INSERT INTO public.conversation_surprises (
    conversation_id,
    event_key,
    title,
    subtitle,
    theme_key,
    previous_theme,
    status,
    created_by
  ) VALUES (
    p_conversation_id,
    p_event_key,
    'Happy 3 Months of Us',
    'Ninety days of little laughs, quiet moments, and choosing each other every single day.',
    'monthsary_rose',
    'default',
    'pending',
    v_caller_id
  )
  ON CONFLICT (conversation_id, event_key) DO NOTHING;

  -- 3. Fetch authoritative state
  SELECT id, active_theme, previous_theme, theme_expires_at
  INTO v_conv
  FROM public.conversations
  WHERE id = p_conversation_id;

  SELECT * INTO v_surprise
  FROM public.conversation_surprises
  WHERE conversation_id = p_conversation_id
    AND event_key = p_event_key
  LIMIT 1;

  SELECT * INTO v_view
  FROM public.conversation_surprise_views
  WHERE surprise_id = v_surprise.id
    AND user_id = v_caller_id
  LIMIT 1;

  RETURN jsonb_build_object(
    'surprise', to_jsonb(v_surprise),
    'has_viewed_popup', (v_view.id IS NOT NULL),
    'user_opened_surprise', COALESCE(v_view.opened_surprise, false),
    'active_theme', COALESCE(v_conv.active_theme, 'default'),
    'previous_theme', COALESCE(v_conv.previous_theme, 'default'),
    'theme_expires_at', v_conv.theme_expires_at,
    'server_now', v_now
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- STEP 7: Open Surprise RPC (records caller view + activates 24h shared theme)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_conversation_surprise(p_surprise_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_now TIMESTAMPTZ := now();
  v_surprise RECORD;
  v_conv RECORD;
  v_prev_theme TEXT;
  v_expires_at TIMESTAMPTZ;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_surprise
  FROM public.conversation_surprises
  WHERE id = p_surprise_id
  FOR UPDATE;

  IF v_surprise IS NULL THEN
    RAISE EXCEPTION 'Surprise not found';
  END IF;

  IF NOT public.is_conversation_member(v_surprise.conversation_id) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  -- Expire first if active window already elapsed in UTC
  IF v_surprise.status = 'active' AND v_surprise.expires_at IS NOT NULL AND v_surprise.expires_at <= v_now THEN
    PERFORM public.expire_due_conversation_surprises(v_surprise.conversation_id);
    SELECT * INTO v_surprise FROM public.conversation_surprises WHERE id = p_surprise_id;
  END IF;

  -- Persist caller's viewed status independently (idempotent)
  INSERT INTO public.conversation_surprise_views (
    surprise_id,
    conversation_id,
    user_id,
    opened_surprise,
    viewed_at
  ) VALUES (
    p_surprise_id,
    v_surprise.conversation_id,
    v_caller_id,
    true,
    v_now
  )
  ON CONFLICT (surprise_id, user_id) DO UPDATE SET
    opened_surprise = true;

  -- Only activate if pending; never re-activate expired surprises and never reset active 24h timer
  IF v_surprise.status = 'pending' THEN
    SELECT active_theme INTO v_prev_theme
    FROM public.conversations
    WHERE id = v_surprise.conversation_id
    FOR UPDATE;

    v_prev_theme := COALESCE(NULLIF(v_prev_theme, v_surprise.theme_key), 'default');
    v_expires_at := v_now + interval '24 hours';

    UPDATE public.conversation_surprises
    SET status = 'active',
        previous_theme = v_prev_theme,
        activated_by = v_caller_id,
        activated_at = v_now,
        expires_at = v_expires_at,
        updated_at = v_now
    WHERE id = p_surprise_id
    RETURNING * INTO v_surprise;

    UPDATE public.conversations
    SET previous_theme = v_prev_theme,
        active_theme = v_surprise.theme_key,
        theme_expires_at = v_expires_at,
        updated_at = v_now
    WHERE id = v_surprise.conversation_id
    RETURNING id, active_theme, previous_theme, theme_expires_at INTO v_conv;
  ELSE
    SELECT id, active_theme, previous_theme, theme_expires_at
    INTO v_conv
    FROM public.conversations
    WHERE id = v_surprise.conversation_id;
  END IF;

  RETURN jsonb_build_object(
    'surprise', to_jsonb(v_surprise),
    'has_viewed_popup', true,
    'user_opened_surprise', true,
    'active_theme', COALESCE(v_conv.active_theme, 'default'),
    'previous_theme', COALESCE(v_conv.previous_theme, 'default'),
    'theme_expires_at', v_conv.theme_expires_at,
    'server_now', v_now
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- STEP 8: Dismiss Surprise Popup RPC (persists dismissal per-user without re-triggering)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dismiss_conversation_surprise(p_surprise_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_now TIMESTAMPTZ := now();
  v_surprise RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_surprise
  FROM public.conversation_surprises
  WHERE id = p_surprise_id;

  IF v_surprise IS NULL THEN
    RAISE EXCEPTION 'Surprise not found';
  END IF;

  IF NOT public.is_conversation_member(v_surprise.conversation_id) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  INSERT INTO public.conversation_surprise_views (
    surprise_id,
    conversation_id,
    user_id,
    opened_surprise,
    viewed_at,
    dismissed_at
  ) VALUES (
    p_surprise_id,
    v_surprise.conversation_id,
    v_caller_id,
    false,
    v_now,
    v_now
  )
  ON CONFLICT (surprise_id, user_id) DO UPDATE SET
    dismissed_at = COALESCE(conversation_surprise_views.dismissed_at, v_now);

  RETURN jsonb_build_object(
    'success', true,
    'has_viewed_popup', true,
    'server_now', v_now
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- STEP 9: Explicit expiry check RPC (callable by clients when timer reaches 24h)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_conversation_surprise_if_needed(p_conversation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_expired INT := 0;
  v_conv RECORD;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT public.is_conversation_member(p_conversation_id) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  v_expired := public.expire_due_conversation_surprises(p_conversation_id);

  SELECT id, active_theme, previous_theme, theme_expires_at
  INTO v_conv
  FROM public.conversations
  WHERE id = p_conversation_id;

  RETURN jsonb_build_object(
    'expired_count', v_expired,
    'active_theme', COALESCE(v_conv.active_theme, 'default'),
    'previous_theme', COALESCE(v_conv.previous_theme, 'default'),
    'theme_expires_at', v_conv.theme_expires_at,
    'server_now', now()
  );
END;
$$;

-- Grant execute permissions
GRANT EXECUTE ON FUNCTION public.get_conversation_surprise_state(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.open_conversation_surprise(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dismiss_conversation_surprise(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.expire_conversation_surprise_if_needed(UUID) TO authenticated;

-- ------------------------------------------------------------------------------
-- STEP 10: Enable Supabase Realtime for shared theme synchronization
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversations;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_surprises;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END $$;

-- ------------------------------------------------------------------------------
-- STEP 11: Schedule server-side 1-minute UTC expiry via pg_cron (if available)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    BEGIN
      PERFORM cron.unschedule('miu-expire-conversation-surprises');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    PERFORM cron.schedule(
      'miu-expire-conversation-surprises',
      '* * * * *',
      'SELECT public.expire_due_conversation_surprises();'
    );
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT 'MIU Monthsary Surprise & Temporary Theme migration applied successfully.' AS status;
