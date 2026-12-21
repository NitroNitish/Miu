import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { useChat } from './ChatContext';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { getRtcConfiguration } from '../lib/webrtc/iceConfig';
import {
  CallSignallingChannel,
  createSignallingEventId,
  validateSignallingMessage,
} from '../lib/webrtc/signalling';
import { WebRTCManager } from '../lib/webrtc/WebRTCManager';
import {
  AudioOutputDevice,
  CallInvitePayload,
  CallQualityMetrics,
  CallStatus,
  CallType,
  IcePayload,
  SdpPayload,
  SignallingMessage,
} from '../types/calling';

const RING_TIMEOUT_MS = 35_000;
const RECONNECT_TIMEOUT_MS = 15_000;
const TERMINAL_RESET_MS = 2_200;

const INITIAL_QUALITY_METRICS: CallQualityMetrics = {
  level: 'unknown',
  rttMs: null,
  packetLossPct: null,
  jitterMs: null,
  availableOutgoingKbps: null,
  fps: null,
  width: null,
  height: null,
  isVideoFrozen: false,
  targetProfile: '720p30',
};

interface CallContextType {
  callStatus: CallStatus;
  callType: CallType | null;
  callId: string | null;
  errorMessage: string | null;
  isMuted: boolean;
  isVideoEnabled: boolean;
  facingMode: 'user' | 'environment';
  isSpeakerOn: boolean;
  durationSeconds: number;
  qualityMetrics: CallQualityMetrics;
  audioOutputs: AudioOutputDevice[];
  selectedAudioOutputId: string;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  initiateCall: (type: CallType) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  declineIncomingCall: () => Promise<void>;
  endActiveCall: () => Promise<void>;
  toggleMute: () => void;
  toggleVideo: () => void;
  switchCamera: () => Promise<void>;
  toggleSpeaker: () => void;
  selectAudioOutput: (deviceId: string) => Promise<void>;
  attachRemoteAudioElement: (el: HTMLAudioElement | null) => void;
  dismissTerminalState: () => void;
}

const CallContext = createContext<CallContextType | undefined>(undefined);

function isMissingRpcError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return (
    err.code === '42883' ||
    err.code === 'PGRST202' ||
    Boolean(err.message && /function .* does not exist/i.test(err.message))
  );
}

export const CallProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user: authUser, connection, partner } = useAuth();
  const { registerCallSignalListener, sendCallInviteSignal, sendMessage } = useChat();

  const [callStatus, setCallStatus] = useState<CallStatus>('idle');
  const [callType, setCallType] = useState<CallType | null>(null);
  const [callId, setCallId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoEnabled, setIsVideoEnabled] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [qualityMetrics, setQualityMetrics] = useState<CallQualityMetrics>(INITIAL_QUALITY_METRICS);
  const [audioOutputs, setAudioOutputs] = useState<AudioOutputDevice[]>([]);
  const [selectedAudioOutputId, setSelectedAudioOutputId] = useState('default');
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  // Mutable refs for WebRTC and signalling objects (prevents re-renders & stale closures)
  const callStatusRef = useRef<CallStatus>('idle');
  const callTypeRef = useRef<CallType | null>(null);
  const callIdRef = useRef<string | null>(null);
  const isCallerRef = useRef(false);
  const hasMarkedConnectedRef = useRef(false);
  const connectedAtMsRef = useRef<number | null>(null);
  const hasLoggedStartRef = useRef(false);
  const hasLoggedEndRef = useRef(false);
  const hasDbRecordRef = useRef(false);
  const lastIceRestartAtRef = useRef(0);

  const webrtcRef = useRef<WebRTCManager | null>(null);
  const signallingRef = useRef<CallSignallingChannel | null>(null);
  const remoteAudioElRef = useRef<HTMLAudioElement | null>(null);

  const bufferedOfferRef = useRef<RTCSessionDescriptionInit | null>(null);
  const bufferedLocalIceRef = useRef<RTCIceCandidateInit[]>([]);
  const bufferedRemoteIceRef = useRef<RTCIceCandidateInit[]>([]);

  const ringTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const durationIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const terminalResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateStatus = useCallback((next: CallStatus) => {
    callStatusRef.current = next;
    setCallStatus(next);
  }, []);

  const clearTimers = useCallback(() => {
    if (ringTimeoutRef.current) {
      clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
  }, []);

  const clearTerminalTimer = useCallback(() => {
    if (terminalResetTimeoutRef.current) {
      clearTimeout(terminalResetTimeoutRef.current);
      terminalResetTimeoutRef.current = null;
    }
  }, []);

  const persistCallStatus = useCallback(
    async (targetCallId: string | null, status: 'ringing' | 'connected' | 'declined' | 'missed' | 'ended' | 'failed' | 'busy') => {
      if (!targetCallId || !hasDbRecordRef.current || !isSupabaseConfigured || !authUser) return;
      try {
        await supabase.rpc('update_call_session_status', {
          p_call_id: targetCallId,
          p_status: status,
        });
      } catch {
        // Non-blocking metadata update
      }
    },
    [authUser]
  );

  const logCallChatEvent = useCallback(
    (
      event: 'started' | 'ended' | 'missed' | 'declined',
      type: CallType,
      activeCallId: string,
      durationSecs = 0
    ) => {
      if (!isSupabaseConfigured || !authUser) return;
      if (event === 'started') {
        if (hasLoggedStartRef.current) return;
        hasLoggedStartRef.current = true;
      } else {
        if (hasLoggedEndRef.current) return;
        hasLoggedEndRef.current = true;
      }

      const timeLabel = new Date().toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      });
      const isVideo = type === 'video';
      const content =
        event === 'started'
          ? isVideo
            ? 'Video chat started'
            : 'Audio call started'
          : event === 'ended'
          ? isVideo
            ? 'Video chat ended'
            : 'Audio call ended'
          : event === 'declined'
          ? isVideo
            ? 'Declined video call'
            : 'Declined audio call'
          : isVideo
          ? 'Missed video call'
          : 'Missed audio call';

      sendMessage({
        content,
        type: 'interaction',
        interactionType: 'call',
        interactionData: {
          callId: activeCallId,
          callType: type,
          event,
          durationSeconds: String(Math.max(0, Math.round(durationSecs))),
          timeLabel,
        },
      });
    },
    [authUser, sendMessage]
  );

  const cleanupResources = useCallback(() => {
    clearTimers();
    if (webrtcRef.current) {
      webrtcRef.current.cleanup();
      webrtcRef.current = null;
    }
    if (signallingRef.current) {
      signallingRef.current.destroy();
      signallingRef.current = null;
    }
    bufferedOfferRef.current = null;
    bufferedLocalIceRef.current = [];
    bufferedRemoteIceRef.current = [];
    hasMarkedConnectedRef.current = false;
    connectedAtMsRef.current = null;
    hasLoggedStartRef.current = false;
    hasLoggedEndRef.current = false;
    setLocalStream(null);
    setRemoteStream(null);
    setQualityMetrics(INITIAL_QUALITY_METRICS);
  }, [clearTimers]);

  const finishWithTerminalState = useCallback(
    (terminalStatus: 'declined' | 'missed' | 'ended' | 'failed', message?: string) => {
      clearTerminalTimer();
      cleanupResources();
      if (message) setErrorMessage(message);
      updateStatus(terminalStatus);

      terminalResetTimeoutRef.current = setTimeout(() => {
        terminalResetTimeoutRef.current = null;
        if (
          callStatusRef.current === 'declined' ||
          callStatusRef.current === 'missed' ||
          callStatusRef.current === 'ended' ||
          callStatusRef.current === 'failed'
        ) {
          callIdRef.current = null;
          callTypeRef.current = null;
          hasDbRecordRef.current = false;
          setCallId(null);
          setCallType(null);
          setErrorMessage(null);
          setDurationSeconds(0);
          setIsMuted(false);
          setIsVideoEnabled(true);
          updateStatus('idle');
        }
      }, TERMINAL_RESET_MS);
    },
    [cleanupResources, clearTerminalTimer, updateStatus]
  );

  const dismissTerminalState = useCallback(() => {
    clearTerminalTimer();
    cleanupResources();
    callIdRef.current = null;
    callTypeRef.current = null;
    hasDbRecordRef.current = false;
    setCallId(null);
    setCallType(null);
    setErrorMessage(null);
    setDurationSeconds(0);
    setIsMuted(false);
    setIsVideoEnabled(true);
    updateStatus('idle');
  }, [cleanupResources, clearTerminalTimer, updateStatus]);

  const startDurationTicker = useCallback(() => {
    if (durationIntervalRef.current) return;
    setDurationSeconds(0);
    durationIntervalRef.current = setInterval(() => {
      setDurationSeconds((prev) => prev + 1);
    }, 1000);
  }, []);

  const attemptConnectionRecovery = useCallback(async () => {
    const webrtc = webrtcRef.current;
    const signalling = signallingRef.current;
    if (!webrtc || !signalling) return;

    const now = Date.now();
    if (now - lastIceRestartAtRef.current < 8000) return;
    lastIceRestartAtRef.current = now;

    if (isCallerRef.current) {
      const offer = await webrtc.triggerIceRestart();
      if (offer) {
        await signalling.send('SDP_OFFER', { sdp: offer });
      }
    }
  }, []);

  const createWebRTCInstance = useCallback(
    (activeCallId: string, activeType: CallType, isCaller: boolean): WebRTCManager => {
      const manager = new WebRTCManager({
        onIceCandidate: (candidate) => {
          if (callIdRef.current !== activeCallId) return;
          if (isCaller) {
            bufferedLocalIceRef.current.push(candidate);
          }
          void signallingRef.current?.send('ICE_CANDIDATE', { candidate });
        },
        onRemoteStream: (stream) => {
          if (callIdRef.current !== activeCallId) return;
          setRemoteStream(new MediaStream(stream.getTracks()));
          if (remoteAudioElRef.current) {
            remoteAudioElRef.current.srcObject = stream;
            void remoteAudioElRef.current.play().catch(() => {});
          }
        },
        onIceConnectionStateChange: (iceState) => {
          if (callIdRef.current !== activeCallId) return;

          if (iceState === 'connected' || iceState === 'completed') {
            if (reconnectTimeoutRef.current) {
              clearTimeout(reconnectTimeoutRef.current);
              reconnectTimeoutRef.current = null;
            }
            if (callStatusRef.current !== 'connected') {
              updateStatus('connected');
              startDurationTicker();
              manager.startStatsMonitoring(activeType === 'video');
              if (!hasMarkedConnectedRef.current) {
                hasMarkedConnectedRef.current = true;
                connectedAtMsRef.current = Date.now();
                void persistCallStatus(activeCallId, 'connected');
                if (isCaller) {
                  logCallChatEvent('started', activeType, activeCallId);
                }
              }
            }
          } else if (iceState === 'disconnected') {
            if (callStatusRef.current === 'connected') {
              updateStatus('reconnecting');
              void attemptConnectionRecovery();
              if (!reconnectTimeoutRef.current) {
                reconnectTimeoutRef.current = setTimeout(() => {
                  if (callIdRef.current === activeCallId && callStatusRef.current === 'reconnecting') {
                    const elapsedSecs = connectedAtMsRef.current
                      ? Math.max(1, Math.round((Date.now() - connectedAtMsRef.current) / 1000))
                      : 0;
                    void persistCallStatus(activeCallId, 'failed');
                    void signallingRef.current?.send('CALL_END', { reason: 'connection_lost' });
                    if (isCaller && hasMarkedConnectedRef.current) {
                      logCallChatEvent('ended', activeType, activeCallId, elapsedSecs);
                    }
                    finishWithTerminalState('failed', 'Connection lost');
                  }
                }, RECONNECT_TIMEOUT_MS);
              }
            }
          } else if (iceState === 'failed') {
            if (callStatusRef.current === 'connected' || callStatusRef.current === 'reconnecting') {
              updateStatus('reconnecting');
              void attemptConnectionRecovery();
              if (!reconnectTimeoutRef.current) {
                reconnectTimeoutRef.current = setTimeout(() => {
                  if (callIdRef.current === activeCallId && callStatusRef.current !== 'connected') {
                    const elapsedSecs = connectedAtMsRef.current
                      ? Math.max(1, Math.round((Date.now() - connectedAtMsRef.current) / 1000))
                      : 0;
                    void persistCallStatus(activeCallId, 'failed');
                    void signallingRef.current?.send('CALL_END', { reason: 'ice_failed' });
                    if (isCaller && hasMarkedConnectedRef.current) {
                      logCallChatEvent('ended', activeType, activeCallId, elapsedSecs);
                    }
                    finishWithTerminalState('failed', 'Unable to maintain connection across networks');
                  }
                }, 8000);
              }
            } else if (callStatusRef.current === 'connecting') {
              void persistCallStatus(activeCallId, 'failed');
              void signallingRef.current?.send('CALL_END', { reason: 'ice_failed' });
              finishWithTerminalState('failed', 'Could not establish a peer-to-peer media connection');
            }
          }
        },
        onConnectionStateChange: (connState) => {
          if (callIdRef.current !== activeCallId) return;
          if (connState === 'connected' && callStatusRef.current !== 'connected') {
            if (reconnectTimeoutRef.current) {
              clearTimeout(reconnectTimeoutRef.current);
              reconnectTimeoutRef.current = null;
            }
            updateStatus('connected');
            startDurationTicker();
            manager.startStatsMonitoring(activeType === 'video');
            if (!hasMarkedConnectedRef.current) {
              hasMarkedConnectedRef.current = true;
              connectedAtMsRef.current = Date.now();
              void persistCallStatus(activeCallId, 'connected');
              if (isCaller) {
                logCallChatEvent('started', activeType, activeCallId);
              }
            }
          }
        },
        onQualityMetrics: (metrics) => {
          if (callIdRef.current !== activeCallId) return;
          setQualityMetrics(metrics);
        },
        onNegotiationNeeded: (offer) => {
          if (callIdRef.current !== activeCallId) return;
          void signallingRef.current?.send('SDP_OFFER', { sdp: offer });
        },
      });

      manager.setPolite(!isCaller);
      return manager;
    },
    [attemptConnectionRecovery, finishWithTerminalState, logCallChatEvent, persistCallStatus, startDurationTicker, updateStatus]
  );

  const handleSessionSignal = useCallback(
    async (msg: SignallingMessage) => {
      const activeCallId = callIdRef.current;
      if (!activeCallId || msg.call_id !== activeCallId) return;

      switch (msg.event_type) {
        case 'CALL_ACCEPT': {
          if (!isCallerRef.current) return;
          if (callStatusRef.current !== 'ringing' && callStatusRef.current !== 'initiating') return;

          if (ringTimeoutRef.current) {
            clearTimeout(ringTimeoutRef.current);
            ringTimeoutRef.current = null;
          }
          updateStatus('connecting');

          // Re-transmit initial SDP offer & any gathered ICE candidates now that callee subscribed
          if (bufferedOfferRef.current) {
            await signallingRef.current?.send('SDP_OFFER', { sdp: bufferedOfferRef.current });
          }
          for (const cand of bufferedLocalIceRef.current) {
            await signallingRef.current?.send('ICE_CANDIDATE', { candidate: cand });
          }
          break;
        }

        case 'CALL_REJECT': {
          if (callStatusRef.current === 'ringing' || callStatusRef.current === 'initiating') {
            await persistCallStatus(activeCallId, 'declined');
            finishWithTerminalState('declined', `${partner.name} declined the call`);
          }
          break;
        }

        case 'CALL_BUSY': {
          if (callStatusRef.current === 'ringing' || callStatusRef.current === 'initiating') {
            await persistCallStatus(activeCallId, 'busy');
            finishWithTerminalState('declined', `${partner.name} is already on another call`);
          }
          break;
        }

        case 'CALL_CANCEL':
        case 'CALL_TIMEOUT': {
          if (
            callStatusRef.current === 'incoming' ||
            callStatusRef.current === 'accepting' ||
            callStatusRef.current === 'connecting'
          ) {
            finishWithTerminalState('missed', 'Missed call');
          }
          break;
        }

        case 'CALL_END': {
          if (callStatusRef.current !== 'idle') {
            await persistCallStatus(activeCallId, 'ended');
            finishWithTerminalState('ended', 'Call ended');
          }
          break;
        }

        case 'SDP_OFFER': {
          const payload = msg.payload as SdpPayload;
          if (!payload?.sdp) return;

          if (callStatusRef.current === 'incoming' || callStatusRef.current === 'accepting') {
            // Callee stores latest offer until acceptIncomingCall finishes creating RTCPeerConnection
            bufferedOfferRef.current = payload.sdp;
            return;
          }

          if (webrtcRef.current) {
            try {
              const answer = await webrtcRef.current.handleRemoteOffer(payload.sdp);
              if (answer) {
                await signallingRef.current?.send('SDP_ANSWER', { sdp: answer });
              }
            } catch (err) {
              console.error('Error handling SDP offer:', err);
            }
          }
          break;
        }

        case 'SDP_ANSWER': {
          const payload = msg.payload as SdpPayload;
          if (!payload?.sdp || !webrtcRef.current) return;
          try {
            await webrtcRef.current.handleRemoteAnswer(payload.sdp);
          } catch (err) {
            console.error('Error handling SDP answer:', err);
          }
          break;
        }

        case 'ICE_CANDIDATE': {
          const payload = msg.payload as IcePayload;
          if (!payload?.candidate) return;
          if (webrtcRef.current) {
            await webrtcRef.current.addIceCandidate(payload.candidate);
          } else {
            bufferedRemoteIceRef.current.push(payload.candidate);
          }
          break;
        }
      }
    },
    [finishWithTerminalState, partner.name, persistCallStatus, updateStatus]
  );

  const openSignallingSession = useCallback(
    async (sessionCallId: string): Promise<CallSignallingChannel> => {
      if (!authUser || !connection?.conversation_id || !partner?.id) {
        throw new Error('Not authenticated or paired');
      }
      if (signallingRef.current) {
        signallingRef.current.destroy();
      }
      const channel = new CallSignallingChannel(
        sessionCallId,
        authUser.id,
        partner.id,
        connection.conversation_id,
        (msg) => {
          void handleSessionSignal(msg);
        }
      );
      signallingRef.current = channel;
      await channel.subscribe();
      return channel;
    },
    [authUser, connection?.conversation_id, handleSessionSignal, partner?.id]
  );

  // Listen for incoming CALL_INVITE & pre-accept control signals via existing conversation channel
  useEffect(() => {
    if (!authUser || !connection?.conversation_id || !partner?.id) {
      registerCallSignalListener(null);
      return;
    }

    const onInviteSignal = (raw: unknown) => {
      const valid = validateSignallingMessage(raw, {
        currentUserId: authUser.id,
        partnerId: partner.id,
        conversationId: connection.conversation_id!,
      });
      if (!valid) return;

      if (valid.event_type === 'CALL_INVITE') {
        const current = callStatusRef.current;
        const isTerminal =
          current === 'declined' || current === 'missed' || current === 'ended' || current === 'failed';

        // Simultaneous call glare resolution
        if (current === 'initiating' || current === 'ringing') {
          if (authUser.id < partner.id) {
            void sendCallInviteSignal({
              event_id: createSignallingEventId(),
              call_id: valid.call_id,
              sender_id: authUser.id,
              receiver_id: partner.id,
              conversation_id: connection.conversation_id!,
              event_type: 'CALL_BUSY',
              timestamp: new Date().toISOString(),
              payload: {},
            });
            return;
          } else {
            // Yield local outgoing call cleanly to incoming invite
            void persistCallStatus(callIdRef.current, 'ended');
            cleanupResources();
          }
        } else if (current !== 'idle' && !isTerminal) {
          void sendCallInviteSignal({
            event_id: createSignallingEventId(),
            call_id: valid.call_id,
            sender_id: authUser.id,
            receiver_id: partner.id,
            conversation_id: connection.conversation_id!,
            event_type: 'CALL_BUSY',
            timestamp: new Date().toISOString(),
            payload: {},
          });
          return;
        }

        clearTerminalTimer();
        const invitePayload = valid.payload as CallInvitePayload;
        const incomingType: CallType = invitePayload.call_type === 'audio' ? 'audio' : 'video';

        hasDbRecordRef.current = true;
        isCallerRef.current = false;
        callIdRef.current = valid.call_id;
        callTypeRef.current = incomingType;

        setCallId(valid.call_id);
        setCallType(incomingType);
        setErrorMessage(null);
        setIsMuted(false);
        setIsVideoEnabled(incomingType === 'video');
        setDurationSeconds(0);
        updateStatus('incoming');

        void openSignallingSession(valid.call_id).catch(() => {});

        ringTimeoutRef.current = setTimeout(() => {
          if (callIdRef.current === valid.call_id && callStatusRef.current === 'incoming') {
            finishWithTerminalState('missed', 'Missed call');
          }
        }, RING_TIMEOUT_MS + 3000);
      } else if (valid.event_type === 'CALL_CANCEL' || valid.event_type === 'CALL_TIMEOUT') {
        if (callIdRef.current === valid.call_id && callStatusRef.current === 'incoming') {
          finishWithTerminalState('missed', 'Missed call');
        }
      } else if (valid.event_type === 'CALL_BUSY') {
        if (callIdRef.current === valid.call_id) {
          void persistCallStatus(valid.call_id, 'busy');
          finishWithTerminalState('declined', `${partner.name} is busy`);
        }
      }
    };

    registerCallSignalListener(onInviteSignal);
    return () => {
      registerCallSignalListener(null);
    };
  }, [
    authUser,
    cleanupResources,
    clearTerminalTimer,
    connection?.conversation_id,
    finishWithTerminalState,
    openSignallingSession,
    partner?.id,
    partner?.name,
    persistCallStatus,
    registerCallSignalListener,
    sendCallInviteSignal,
    updateStatus,
  ]);

  // Initiate outgoing audio/video call
  const initiateCall = useCallback(
    async (type: CallType) => {
      if (!authUser || !connection?.conversation_id || !partner?.id || !isSupabaseConfigured) {
        setErrorMessage('You must be signed in and connected to start a call.');
        return;
      }

      const current = callStatusRef.current;
      const isTerminal =
        current === 'declined' || current === 'missed' || current === 'ended' || current === 'failed';
      if (current !== 'idle' && !isTerminal) return;

      clearTerminalTimer();
      cleanupResources();

      isCallerRef.current = true;
      callTypeRef.current = type;
      setCallType(type);
      setErrorMessage(null);
      setIsMuted(false);
      setIsVideoEnabled(type === 'video');
      setFacingMode('user');
      setDurationSeconds(0);
      updateStatus('initiating');

      let activeCallId: string | null = null;

      try {
        // 1. Create authoritative call session in Postgres (verifies membership & rate limits)
        const { data: sessionData, error: rpcError } = await supabase.rpc('initiate_call_session', {
          p_conversation_id: connection.conversation_id,
          p_receiver_id: partner.id,
          p_call_type: type,
        });

        if (rpcError) {
          if (isMissingRpcError(rpcError)) {
            hasDbRecordRef.current = false;
            activeCallId = createSignallingEventId();
          } else {
            throw new Error(rpcError.message || 'Unable to initiate call');
          }
        } else {
          hasDbRecordRef.current = true;
          activeCallId = (sessionData as { call_id?: string })?.call_id || createSignallingEventId();
        }

        callIdRef.current = activeCallId;
        setCallId(activeCallId);

        // 2. Acquire camera/microphone and create RTCPeerConnection
        const rtcConfig = await getRtcConfiguration();
        const manager = createWebRTCInstance(activeCallId, type, true);
        webrtcRef.current = manager;

        const stream = await manager.acquireLocalMedia(type, 'user');
        setLocalStream(stream);

        const outputs = await manager.enumerateAudioOutputs();
        setAudioOutputs(outputs);

        manager.createPeerConnection(rtcConfig, type);
        const offer = await manager.createOffer();
        bufferedOfferRef.current = offer;

        // 3. Subscribe to ephemeral call session channel & send invite + offer
        const sessionChannel = await openSignallingSession(activeCallId);
        await sessionChannel.send('SDP_OFFER', { sdp: offer });

        const inviteSent = await sendCallInviteSignal({
          event_id: createSignallingEventId(),
          call_id: activeCallId,
          sender_id: authUser.id,
          receiver_id: partner.id,
          conversation_id: connection.conversation_id,
          event_type: 'CALL_INVITE',
          timestamp: new Date().toISOString(),
          payload: {
            call_type: type,
            caller_name: authUser.display_name || authUser.username,
            caller_avatar: authUser.avatar_url || '',
          },
        });

        if (!inviteSent) {
          throw new Error('Realtime signalling unavailable. Please check your connection.');
        }

        updateStatus('ringing');

        ringTimeoutRef.current = setTimeout(() => {
          if (callIdRef.current === activeCallId && callStatusRef.current === 'ringing') {
            void persistCallStatus(activeCallId, 'missed');
            void signallingRef.current?.send('CALL_TIMEOUT', {});
            void sendCallInviteSignal({
              event_id: createSignallingEventId(),
              call_id: activeCallId!,
              sender_id: authUser.id,
              receiver_id: partner.id,
              conversation_id: connection.conversation_id!,
              event_type: 'CALL_TIMEOUT',
              timestamp: new Date().toISOString(),
              payload: {},
            });
            logCallChatEvent('missed', callTypeRef.current || type, activeCallId!);
            finishWithTerminalState('missed', 'No answer');
          }
        }, RING_TIMEOUT_MS);
      } catch (err) {
        if (activeCallId && hasDbRecordRef.current) {
          void persistCallStatus(activeCallId, 'failed');
        }
        finishWithTerminalState(
          'failed',
          err instanceof Error ? err.message : 'Unable to start call'
        );
      }
    },
    [
      authUser,
      cleanupResources,
      clearTerminalTimer,
      connection?.conversation_id,
      createWebRTCInstance,
      finishWithTerminalState,
      logCallChatEvent,
      openSignallingSession,
      partner?.id,
      persistCallStatus,
      sendCallInviteSignal,
      updateStatus,
    ]
  );

  // Accept incoming call
  const acceptIncomingCall = useCallback(async () => {
    const activeCallId = callIdRef.current;
    const activeType = callTypeRef.current;
    if (!activeCallId || !activeType || callStatusRef.current !== 'incoming') return;

    if (ringTimeoutRef.current) {
      clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }

    updateStatus('accepting');

    try {
      const rtcConfig = await getRtcConfiguration();
      const manager = createWebRTCInstance(activeCallId, activeType, false);
      webrtcRef.current = manager;

      const stream = await manager.acquireLocalMedia(activeType, 'user');
      setLocalStream(stream);

      const outputs = await manager.enumerateAudioOutputs();
      setAudioOutputs(outputs);

      manager.createPeerConnection(rtcConfig, activeType);

      if (bufferedRemoteIceRef.current.length > 0) {
        const queuedRemoteIce = bufferedRemoteIceRef.current.splice(
          0,
          bufferedRemoteIceRef.current.length
        );
        for (const cand of queuedRemoteIce) {
          await manager.addIceCandidate(cand);
        }
      }

      if (!signallingRef.current) {
        await openSignallingSession(activeCallId);
      }

      updateStatus('connecting');
      await signallingRef.current?.send('CALL_ACCEPT', {});

      // If caller's offer was already buffered while incoming, answer immediately
      if (bufferedOfferRef.current) {
        const offer = bufferedOfferRef.current;
        bufferedOfferRef.current = null;
        const answer = await manager.handleRemoteOffer(offer);
        if (answer) {
          await signallingRef.current?.send('SDP_ANSWER', { sdp: answer });
        }
      }
    } catch (err) {
      void signallingRef.current?.send('CALL_REJECT', { reason: 'media_error' });
      void persistCallStatus(activeCallId, 'failed');
      finishWithTerminalState(
        'failed',
        err instanceof Error ? err.message : 'Unable to accept call'
      );
    }
  }, [
    createWebRTCInstance,
    finishWithTerminalState,
    openSignallingSession,
    persistCallStatus,
    updateStatus,
  ]);

  // Decline incoming call
  const declineIncomingCall = useCallback(async () => {
    const activeCallId = callIdRef.current;
    if (!activeCallId || callStatusRef.current !== 'incoming') return;

    const activeType = callTypeRef.current || 'audio';
    await signallingRef.current?.send('CALL_REJECT', {});
    await persistCallStatus(activeCallId, 'declined');
    logCallChatEvent('declined', activeType, activeCallId);
    finishWithTerminalState('declined', 'Call declined');
  }, [finishWithTerminalState, logCallChatEvent, persistCallStatus]);

  // End or cancel active/outgoing call
  const endActiveCall = useCallback(async () => {
    const activeCallId = callIdRef.current;
    const status = callStatusRef.current;
    if (!activeCallId || status === 'idle') return;

    const activeType = callTypeRef.current || 'audio';

    if (status === 'initiating' || status === 'ringing') {
      await signallingRef.current?.send('CALL_CANCEL', {});
      if (authUser && connection?.conversation_id && partner?.id) {
        await sendCallInviteSignal({
          event_id: createSignallingEventId(),
          call_id: activeCallId,
          sender_id: authUser.id,
          receiver_id: partner.id,
          conversation_id: connection.conversation_id,
          event_type: 'CALL_CANCEL',
          timestamp: new Date().toISOString(),
          payload: {},
        });
      }
      await persistCallStatus(activeCallId, 'ended');
      logCallChatEvent('missed', activeType, activeCallId);
      finishWithTerminalState('ended', 'Call cancelled');
      return;
    }

    const elapsedSecs = connectedAtMsRef.current
      ? Math.max(1, Math.round((Date.now() - connectedAtMsRef.current) / 1000))
      : 0;
    await signallingRef.current?.send('CALL_END', {});
    await persistCallStatus(activeCallId, 'ended');
    if (hasMarkedConnectedRef.current) {
      logCallChatEvent('ended', activeType, activeCallId, elapsedSecs);
    }
    finishWithTerminalState('ended', 'Call ended');
  }, [
    authUser,
    connection?.conversation_id,
    finishWithTerminalState,
    logCallChatEvent,
    partner?.id,
    persistCallStatus,
    sendCallInviteSignal,
  ]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      webrtcRef.current?.setAudioMuted(next);
      return next;
    });
  }, []);

  const toggleVideo = useCallback(() => {
    setIsVideoEnabled((prev) => {
      const next = !prev;
      webrtcRef.current?.setVideoEnabled(next);
      return next;
    });
  }, []);

  const switchCamera = useCallback(async () => {
    if (!webrtcRef.current) return;
    try {
      const nextFacing = await webrtcRef.current.switchCamera();
      setFacingMode(nextFacing);
      const updatedStream = webrtcRef.current.getLocalStream();
      if (updatedStream) {
        setLocalStream(new MediaStream(updatedStream.getTracks()));
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to switch camera');
    }
  }, []);

  const toggleSpeaker = useCallback(() => {
    setIsSpeakerOn((prev) => {
      const next = !prev;
      if (remoteAudioElRef.current) {
        remoteAudioElRef.current.muted = !next;
      }
      return next;
    });
  }, []);

  const selectAudioOutput = useCallback(async (deviceId: string) => {
    if (!webrtcRef.current) return;
    const applied = await webrtcRef.current.setAudioOutputDevice(remoteAudioElRef.current, deviceId);
    if (applied) {
      setSelectedAudioOutputId(deviceId);
    }
  }, []);

  const attachRemoteAudioElement = useCallback(
    (el: HTMLAudioElement | null) => {
      remoteAudioElRef.current = el;
      if (el && remoteStream) {
        el.srcObject = remoteStream;
        el.muted = !isSpeakerOn;
        void el.play().catch(() => {});
      }
    },
    [isSpeakerOn, remoteStream]
  );

  // Automatic ICE restart when browser reconnects across Wi-Fi / mobile data switches
  useEffect(() => {
    const handleOnline = () => {
      if (callStatusRef.current === 'reconnecting' || callStatusRef.current === 'connected') {
        void attemptConnectionRecovery();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [attemptConnectionRecovery]);

  // Clean up tracks, peer connection, and notify peer on page refresh / tab close
  useEffect(() => {
    const handleBeforeUnload = () => {
      const activeCallId = callIdRef.current;
      const status = callStatusRef.current;
      if (activeCallId && status !== 'idle') {
        void signallingRef.current?.send('CALL_END', { reason: 'page_closed' });
        webrtcRef.current?.cleanup();
        signallingRef.current?.destroy();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      cleanupResources();
      clearTerminalTimer();
    };
  }, [cleanupResources, clearTerminalTimer]);

  return (
    <CallContext.Provider
      value={{
        callStatus,
        callType,
        callId,
        errorMessage,
        isMuted,
        isVideoEnabled,
        facingMode,
        isSpeakerOn,
        durationSeconds,
        qualityMetrics,
        audioOutputs,
        selectedAudioOutputId,
        localStream,
        remoteStream,
        initiateCall,
        acceptIncomingCall,
        declineIncomingCall,
        endActiveCall,
        toggleMute,
        toggleVideo,
        switchCamera,
        toggleSpeaker,
        selectAudioOutput,
        attachRemoteAudioElement,
        dismissTerminalState,
      }}
    >
      {children}
    </CallContext.Provider>
  );
};

export const useCall = () => {
  const ctx = useContext(CallContext);
  if (!ctx) {
    throw new Error('useCall must be used within a CallProvider');
  }
  return ctx;
};
