import { supabase, isSupabaseConfigured } from '../supabase';

const PUBLIC_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

interface CachedIceConfig {
  iceServers: RTCIceServer[];
  expiresAtMs: number;
}

let cachedConfig: CachedIceConfig | null = null;

/**
 * Resolves ICE servers prioritizing direct P2P via public STUN and dynamically
 * fetching temporary TURN credentials from the backend Edge Function when available.
 * Never embeds hardcoded TURN credentials in the frontend bundle.
 */
export async function getRtcConfiguration(): Promise<RTCConfiguration> {
  const now = Date.now();
  if (cachedConfig && cachedConfig.expiresAtMs > now) {
    return {
      iceServers: cachedConfig.iceServers,
      iceTransportPolicy: 'all',
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 4,
    };
  }

  const iceServers: RTCIceServer[] = [...PUBLIC_STUN_SERVERS];
  let ttlSeconds = 300;

  if (isSupabaseConfigured) {
    try {
      const { data, error } = await supabase.functions.invoke('turn-credentials');
      if (!error && data && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        iceServers.splice(0, iceServers.length, ...(data.iceServers as RTCIceServer[]));
        if (typeof data.ttl === 'number' && data.ttl > 120) {
          ttlSeconds = data.ttl - 60;
        }
        cachedConfig = {
          iceServers,
          expiresAtMs: now + ttlSeconds * 1000,
        };
        return {
          iceServers,
          iceTransportPolicy: 'all',
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require',
          iceCandidatePoolSize: 4,
        };
      }
    } catch {
      // Edge function not deployed yet; continue with STUN / optional runtime env TURN
    }
  }

  // Optional environment-provided TURN relay (configured at deploy time, never hardcoded)
  const envTurnUrl = import.meta.env.VITE_TURN_SERVER_URL as string | undefined;
  const envTurnUser = import.meta.env.VITE_TURN_USERNAME as string | undefined;
  const envTurnCred = import.meta.env.VITE_TURN_CREDENTIAL as string | undefined;

  if (envTurnUrl && envTurnUrl.trim()) {
    const urls = envTurnUrl
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    if (urls.length > 0) {
      iceServers.push({
        urls,
        ...(envTurnUser ? { username: envTurnUser } : {}),
        ...(envTurnCred ? { credential: envTurnCred } : {}),
      });
    }
  }

  cachedConfig = {
    iceServers,
    expiresAtMs: now + ttlSeconds * 1000,
  };

  return {
    iceServers,
    iceTransportPolicy: 'all',
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
    iceCandidatePoolSize: 4,
  };
}
