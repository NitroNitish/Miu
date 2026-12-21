export type CallType = 'audio' | 'video';

export type CallStatus =
  | 'idle'
  | 'initiating'
  | 'ringing'
  | 'incoming'
  | 'accepting'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'declined'
  | 'missed'
  | 'ended'
  | 'failed';

export type SignallingEventType =
  | 'CALL_INVITE'
  | 'CALL_ACCEPT'
  | 'CALL_REJECT'
  | 'CALL_CANCEL'
  | 'CALL_END'
  | 'SDP_OFFER'
  | 'SDP_ANSWER'
  | 'ICE_CANDIDATE'
  | 'CALL_BUSY'
  | 'CALL_TIMEOUT';

export interface CallInvitePayload {
  call_type: CallType;
  caller_name?: string;
  caller_avatar?: string;
}

export interface SdpPayload {
  sdp: RTCSessionDescriptionInit;
}

export interface IcePayload {
  candidate: RTCIceCandidateInit;
}

export interface CallEndPayload {
  reason?: string;
}

export type SignallingPayload =
  | CallInvitePayload
  | SdpPayload
  | IcePayload
  | CallEndPayload
  | Record<string, unknown>;

export interface SignallingMessage {
  event_id: string;
  call_id: string;
  sender_id: string;
  receiver_id: string;
  conversation_id: string;
  event_type: SignallingEventType;
  timestamp: string;
  payload: SignallingPayload;
}

export type ConnectionQualityLevel = 'excellent' | 'good' | 'average' | 'poor' | 'unknown';

export interface CallQualityMetrics {
  level: ConnectionQualityLevel;
  rttMs: number | null;
  packetLossPct: number | null;
  jitterMs: number | null;
  availableOutgoingKbps: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  isVideoFrozen: boolean;
  targetProfile: '720p30' | '540p30' | '360p24' | '180p15';
}

export interface AudioOutputDevice {
  deviceId: string;
  label: string;
}

export interface CallRecord {
  id: string;
  conversation_id: string;
  caller_id: string;
  receiver_id: string;
  call_type: CallType;
  status: string;
  started_at: string;
  answered_at?: string | null;
  ended_at?: string | null;
  duration_seconds: number;
}
