-- ==============================================================================
-- MIU: PEER-TO-PEER CALLING METADATA & RLS MIGRATION
-- Run this script in your Supabase SQL Editor:
-- Supabase Dashboard -> SQL Editor -> New Query -> Paste -> Run
--
-- Stores ONLY minimal call metadata (never SDP, ICE candidates, or media streams).
-- Enforces strict RLS, conversation membership verification, and invite rate limits.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.call_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  caller_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  receiver_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  call_type TEXT NOT NULL CHECK (call_type IN ('audio', 'video')),
  status TEXT NOT NULL DEFAULT 'ringing' CHECK (
    status IN ('initiating', 'ringing', 'connected', 'declined', 'missed', 'ended', 'failed', 'busy')
  ),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  answered_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  CONSTRAINT call_history_distinct_participants CHECK (caller_id <> receiver_id)
);

CREATE INDEX IF NOT EXISTS idx_call_history_conversation_started
  ON public.call_history(conversation_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_call_history_caller_started
  ON public.call_history(caller_id, started_at DESC);

ALTER TABLE public.call_history ENABLE ROW LEVEL SECURITY;

-- Only authenticated participants of the conversation can read their own call logs
DROP POLICY IF EXISTS "Participants can view their call history" ON public.call_history;
CREATE POLICY "Participants can view their call history"
  ON public.call_history FOR SELECT
  TO authenticated
  USING (
    public.is_conversation_member(conversation_id)
    AND (caller_id = auth.uid() OR receiver_id = auth.uid())
  );

-- Callers may insert only as themselves within a valid accepted conversation
DROP POLICY IF EXISTS "Callers can create call history records" ON public.call_history;
CREATE POLICY "Callers can create call history records"
  ON public.call_history FOR INSERT
  TO authenticated
  WITH CHECK (
    caller_id = auth.uid()
    AND public.is_conversation_member(conversation_id)
    AND EXISTS (
      SELECT 1
      FROM public.conversations c
      JOIN public.connections conn ON conn.id = c.connection_id
      WHERE c.id = conversation_id
        AND conn.status = 'accepted'
        AND (
          (conn.user_one_id = auth.uid() AND conn.user_two_id = receiver_id)
          OR (conn.user_two_id = auth.uid() AND conn.user_one_id = receiver_id)
        )
    )
  );

-- Only caller or receiver in that conversation may update call outcome
DROP POLICY IF EXISTS "Participants can update their call history" ON public.call_history;
CREATE POLICY "Participants can update their call history"
  ON public.call_history FOR UPDATE
  TO authenticated
  USING (
    public.is_conversation_member(conversation_id)
    AND (caller_id = auth.uid() OR receiver_id = auth.uid())
  )
  WITH CHECK (
    public.is_conversation_member(conversation_id)
    AND (caller_id = auth.uid() OR receiver_id = auth.uid())
  );

-- Server-validated call initiation RPC with rate limiting (max 6 invites per 60 seconds)
CREATE OR REPLACE FUNCTION public.initiate_call_session(
  p_conversation_id UUID,
  p_receiver_id UUID,
  p_call_type TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_recent_count INTEGER;
  v_call public.call_history%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_call_type NOT IN ('audio', 'video') THEN
    RAISE EXCEPTION 'Invalid call_type';
  END IF;

  IF p_receiver_id IS NULL OR p_receiver_id = v_uid THEN
    RAISE EXCEPTION 'Invalid receiver';
  END IF;

  -- Verify active conversation membership between caller and receiver
  IF NOT EXISTS (
    SELECT 1
    FROM public.conversations c
    JOIN public.connections conn ON conn.id = c.connection_id
    WHERE c.id = p_conversation_id
      AND conn.status = 'accepted'
      AND (
        (conn.user_one_id = v_uid AND conn.user_two_id = p_receiver_id)
        OR (conn.user_two_id = v_uid AND conn.user_one_id = p_receiver_id)
      )
  ) THEN
    RAISE EXCEPTION 'Unauthorized conversation participant';
  END IF;

  -- Rate limit: max 6 call invitations per minute per caller
  SELECT COUNT(*)
  INTO v_recent_count
  FROM public.call_history
  WHERE caller_id = v_uid
    AND started_at > (now() - interval '60 seconds');

  IF v_recent_count >= 6 THEN
    RAISE EXCEPTION 'Rate limit exceeded. Please wait before placing another call.';
  END IF;

  INSERT INTO public.call_history (
    conversation_id,
    caller_id,
    receiver_id,
    call_type,
    status,
    started_at
  )
  VALUES (
    p_conversation_id,
    v_uid,
    p_receiver_id,
    p_call_type,
    'ringing',
    now()
  )
  RETURNING * INTO v_call;

  RETURN jsonb_build_object(
    'call_id', v_call.id,
    'conversation_id', v_call.conversation_id,
    'caller_id', v_call.caller_id,
    'receiver_id', v_call.receiver_id,
    'call_type', v_call.call_type,
    'status', v_call.status,
    'started_at', v_call.started_at
  );
END;
$$;

-- Server-validated call lifecycle status update RPC
CREATE OR REPLACE FUNCTION public.update_call_session_status(
  p_call_id UUID,
  p_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_call public.call_history%ROWTYPE;
  v_duration INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_status NOT IN ('ringing', 'connected', 'declined', 'missed', 'ended', 'failed', 'busy') THEN
    RAISE EXCEPTION 'Invalid call status';
  END IF;

  SELECT *
  INTO v_call
  FROM public.call_history
  WHERE id = p_call_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Call record not found';
  END IF;

  IF v_uid <> v_call.caller_id AND v_uid <> v_call.receiver_id THEN
    RAISE EXCEPTION 'Not authorized to update this call';
  END IF;

  IF NOT public.is_conversation_member(v_call.conversation_id) THEN
    RAISE EXCEPTION 'Conversation membership invalid';
  END IF;

  -- Only receiver may decline or report busy
  IF p_status IN ('declined', 'busy') AND v_uid <> v_call.receiver_id THEN
    RAISE EXCEPTION 'Only recipient can decline or mark busy';
  END IF;

  IF p_status = 'connected' THEN
    UPDATE public.call_history
    SET
      status = 'connected',
      answered_at = COALESCE(answered_at, now())
    WHERE id = p_call_id
    RETURNING * INTO v_call;
  ELSIF p_status IN ('declined', 'missed', 'ended', 'failed', 'busy') THEN
    v_duration := CASE
      WHEN v_call.answered_at IS NOT NULL THEN
        GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (now() - v_call.answered_at)))::INTEGER)
      ELSE 0
    END;

    UPDATE public.call_history
    SET
      status = CASE
        WHEN v_call.status IN ('ended', 'declined', 'missed', 'failed', 'busy') THEN v_call.status
        ELSE p_status
      END,
      ended_at = COALESCE(ended_at, now()),
      duration_seconds = GREATEST(v_call.duration_seconds, v_duration)
    WHERE id = p_call_id
    RETURNING * INTO v_call;
  ELSE
    UPDATE public.call_history
    SET status = p_status
    WHERE id = p_call_id
    RETURNING * INTO v_call;
  END IF;

  RETURN jsonb_build_object(
    'call_id', v_call.id,
    'status', v_call.status,
    'answered_at', v_call.answered_at,
    'ended_at', v_call.ended_at,
    'duration_seconds', v_call.duration_seconds
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.initiate_call_session(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_call_session_status(UUID, TEXT) TO authenticated;

SELECT 'MIU Call History table, RLS policies, and RPCs successfully configured.' AS status;
