-- ==============================================================================
-- MIU: 50 MB MEDIA & VIDEO STORAGE MIGRATION
-- Run this script in your Supabase SQL Editor:
-- Supabase Dashboard -> SQL Editor -> New Query -> Paste -> Run
--
-- Configures 'chat-media' and 'voice-messages' buckets with 50 MB (52428800 bytes)
-- per-file upload capacity and authenticated RLS storage policies.
-- ==============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES
  ('chat-media', 'chat-media', true, 52428800),
  ('voice-messages', 'voice-messages', true, 52428800)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = GREATEST(COALESCE(storage.buckets.file_size_limit, 0), 52428800);

DROP POLICY IF EXISTS "miu_media_read" ON storage.objects;
CREATE POLICY "miu_media_read"
  ON storage.objects FOR SELECT
  USING (bucket_id IN ('chat-media', 'voice-messages'));

DROP POLICY IF EXISTS "miu_media_insert" ON storage.objects;
CREATE POLICY "miu_media_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id IN ('chat-media', 'voice-messages')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "miu_media_update" ON storage.objects;
CREATE POLICY "miu_media_update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id IN ('chat-media', 'voice-messages')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "miu_media_delete" ON storage.objects;
CREATE POLICY "miu_media_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id IN ('chat-media', 'voice-messages')
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

SELECT 'MIU Storage buckets configured for 50 MB media uploads.' AS status;
