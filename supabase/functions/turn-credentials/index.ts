// ==============================================================================
// MIU: EPHEMERAL TURN CREDENTIAL EDGE FUNCTION (Supabase Deno)
// Generates short-lived HMAC-SHA1 TURN REST credentials for self-hosted coturn
// (use-auth-secret) or returns configured TURN server credentials safely after
// verifying the caller's authenticated Supabase session.
//
// Required Supabase Secrets (when using TURN):
//   TURN_SERVER_URL      e.g. turn:turn.yourdomain.com:3478,turns:turn.yourdomain.com:5349
//   TURN_SHARED_SECRET   coturn static-auth-secret (preferred for ephemeral creds)
//   (or TURN_USERNAME + TURN_CREDENTIAL for static provider credentials)
// ==============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

async function generateHmacSha1Base64(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  const bytes = new Uint8Array(sig);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const iceServers: RTCIceServer[] = [...DEFAULT_STUN_SERVERS];
    const turnUrlRaw = Deno.env.get('TURN_SERVER_URL') ?? '';
    const turnSharedSecret = Deno.env.get('TURN_SHARED_SECRET') ?? '';
    const staticUser = Deno.env.get('TURN_USERNAME') ?? '';
    const staticCred = Deno.env.get('TURN_CREDENTIAL') ?? '';

    const turnUrls = turnUrlRaw
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    if (turnUrls.length > 0) {
      if (turnSharedSecret) {
        // Ephemeral 1-hour REST credentials compatible with coturn `use-auth-secret`
        const ttlSeconds = 3600;
        const unixExpiry = Math.floor(Date.now() / 1000) + ttlSeconds;
        const tempUsername = `${unixExpiry}:${user.id}`;
        const tempCredential = await generateHmacSha1Base64(turnSharedSecret, tempUsername);

        iceServers.push({
          urls: turnUrls,
          username: tempUsername,
          credential: tempCredential,
        });
      } else if (staticUser && staticCred) {
        iceServers.push({
          urls: turnUrls,
          username: staticUser,
          credential: staticCred,
        });
      }
    }

    return new Response(
      JSON.stringify({
        iceServers,
        ttl: 3600,
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Failed to issue ICE config',
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
