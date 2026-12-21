# miu — Peer-to-Peer Audio & Video Calling Setup

## Architecture Summary

- **Media Transport**: Direct Peer-to-Peer WebRTC (`RTCPeerConnection`) encrypted with DTLS-SRTP. Audio and video streams never pass through Supabase.
- **Signalling**:
  - Call invitations (`CALL_INVITE`, `CALL_CANCEL`, `CALL_BUSY`) travel over the active conversation presence channel (`chat_presence_<conversationId>`).
  - Active call negotiation (`CALL_ACCEPT`, `CALL_REJECT`, `CALL_END`, `CALL_TIMEOUT`, `SDP_OFFER`, `SDP_ANSWER`, `ICE_CANDIDATE`) uses an ephemeral per-call Supabase Realtime broadcast channel (`call_session_<callId>`), unsubscribed and removed immediately when the call ends.
- **Quality & Audio Priority**:
  - Adaptive bitrate and resolution (`720p@30` → `540p@30` → `360p@24` → `180p@15`) via `RTCPeerConnection.getStats()` and `RTCRtpSender.setParameters()`, protecting audio quality (`networkPriority = "high"`, echo cancellation, noise suppression, auto gain control).
  - Prioritizes `H.264` and `VP8` codecs where supported by the browser.
- **Metadata Only**: `public.call_history` stores call lifecycle timestamps and duration under strict RLS. SDP and ICE candidates are never persisted to the database.

---

## 1. Database Migration

Run [supabase/migrate_calling.sql](supabase/migrate_calling.sql) in your **Supabase Dashboard → SQL Editor**:

- Creates `public.call_history`
- Enables RLS (`SELECT`, `INSERT`, `UPDATE` restricted to authenticated participants in an accepted conversation)
- Adds `public.initiate_call_session(UUID, UUID, TEXT)` (server-side membership check + 6 invites/min rate limit)
- Adds `public.update_call_session_status(UUID, TEXT)` (server-side authorization + duration calculation)

---

## 2. STUN & TURN Configuration

By default, Miu uses free public STUN servers (`stun:stun.l.google.com:19302`, `stun:stun1.l.google.com:19302`, `stun:stun.cloudflare.com:3478`) with `iceTransportPolicy: "all"` so direct peer-to-peer connectivity is always attempted first.

For symmetric NATs, mobile carrier CGNAT, or restrictive corporate firewalls, configure TURN:

### Option A (Recommended): Ephemeral TURN Credentials via Supabase Edge Function

Deploy [supabase/functions/turn-credentials/index.ts](supabase/functions/turn-credentials/index.ts):

```bash
supabase functions deploy turn-credentials
```

Set server-side secrets (never committed or bundled into the frontend):

```bash
# For self-hosted coturn (use-auth-secret):
supabase secrets set TURN_SERVER_URL="turn:turn.yourdomain.com:3478,turns:turn.yourdomain.com:5349"
supabase secrets set TURN_SHARED_SECRET="your-coturn-static-auth-secret"

# Or for static TURN provider credentials (kept server-side in Edge Function):
# supabase secrets set TURN_USERNAME="..."
# supabase secrets set TURN_CREDENTIAL="..."
```

### Option B (Optional Local/Dev Runtime Fallback)

If the Edge Function is not deployed yet, you may configure client environment variables at deploy/build time (leave blank when using Option A):

```env
VITE_TURN_SERVER_URL=
VITE_TURN_USERNAME=
VITE_TURN_CREDENTIAL=
```

> **Note:** Production deployments should use Option A (`turn-credentials` Edge Function) so TURN secrets never ship inside client JavaScript bundles.

---

## 3. HTTPS Requirement

Browser `navigator.mediaDevices.getUserMedia()` and WebRTC require a **secure context** (`https://...`, or `http://localhost` during local development).
