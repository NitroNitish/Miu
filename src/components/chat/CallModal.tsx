import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Phone,
  PhoneOff,
  Volume2,
  VolumeX,
  RefreshCw,
  Shield,
  Wifi,
  AlertTriangle,
  ChevronDown,
  X,
} from 'lucide-react';
import { useCall } from '../../context/CallContext';
import { useChat } from '../../context/ChatContext';
import { Avatar } from '../common/Avatar';
import { ConnectionQualityLevel } from '../../types/calling';

interface CallModalProps {
  isMonthsaryTheme?: boolean;
}

const QUALITY_META: Record<
  ConnectionQualityLevel,
  { label: string; dotClass: string; badgeClass: string }
> = {
  excellent: {
    label: 'Excellent',
    dotClass: 'bg-emerald-400',
    badgeClass: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
  },
  good: {
    label: 'Good',
    dotClass: 'bg-sky-400',
    badgeClass: 'text-sky-300 bg-sky-500/15 border-sky-400/30',
  },
  average: {
    label: 'Fair',
    dotClass: 'bg-amber-400',
    badgeClass: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
  },
  poor: {
    label: 'Weak',
    dotClass: 'bg-rose-400',
    badgeClass: 'text-rose-300 bg-rose-500/15 border-rose-400/30',
  },
  unknown: {
    label: 'Connecting',
    dotClass: 'bg-neutral-400 animate-pulse',
    badgeClass: 'text-neutral-300 bg-white/10 border-white/15',
  },
};

export const CallModal: React.FC<CallModalProps> = ({ isMonthsaryTheme = false }) => {
  const { partner } = useChat();
  const {
    callStatus,
    callType,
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
  } = useCall();

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const [showAudioMenu, setShowAudioMenu] = useState(false);

  // Draggable PiP floating local preview coordinates (top-right offset)
  const [pipPos, setPipPos] = useState<{ x: number; y: number }>({ x: 16, y: 76 });
  const dragOriginRef = useRef<{ startX: number; startY: number; initX: number; initY: number } | null>(null);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream || null;
      if (localStream) {
        void localVideoRef.current.play().catch(() => {});
      }
    }
  }, [localStream, callStatus, isVideoEnabled]);

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream || null;
      if (remoteStream) {
        void remoteVideoRef.current.play().catch(() => {});
      }
    }
  }, [remoteStream, callStatus]);

  if (callStatus === 'idle') return null;

  const formatDuration = (total: number) => {
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = `${mins < 10 ? '0' : ''}${mins}`;
    const ss = `${secs < 10 ? '0' : ''}${secs}`;
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  };

  const isVideoCall = callType === 'video';
  const hasRemoteVideoTrack = Boolean(
    remoteStream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled)
  );
  const isIncoming = callStatus === 'incoming' || callStatus === 'accepting';
  const isOutgoing =
    callStatus === 'initiating' || callStatus === 'ringing' || callStatus === 'connecting';
  const isActive = callStatus === 'connected' || callStatus === 'reconnecting';
  const isTerminal =
    callStatus === 'declined' ||
    callStatus === 'missed' ||
    callStatus === 'ended' ||
    callStatus === 'failed';

  const qualityInfo = QUALITY_META[qualityMetrics.level];

  const handlePipPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: pipPos.x,
      initY: pipPos.y,
    };
  };

  const handlePipPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    const dx = dragOriginRef.current.startX - e.clientX;
    const dy = e.clientY - dragOriginRef.current.startY;
    const maxW = Math.max(24, window.innerWidth - 136);
    const maxH = Math.max(80, window.innerHeight - 230);
    setPipPos({
      x: Math.min(maxW, Math.max(12, dragOriginRef.current.initX + dx)),
      y: Math.min(maxH, Math.max(68, dragOriginRef.current.initY + dy)),
    });
  };

  const handlePipPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragOriginRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragOriginRef.current = null;
    }
  };

  const getStatusLabel = () => {
    switch (callStatus) {
      case 'initiating':
        return 'Starting call...';
      case 'ringing':
        return 'Waiting silently...';
      case 'incoming':
        return isVideoCall ? 'Silent video call invite' : 'Silent audio call invite';
      case 'accepting':
        return 'Accepting...';
      case 'connecting':
        return 'Connecting peer-to-peer...';
      case 'connected':
        return formatDuration(durationSeconds);
      case 'reconnecting':
        return 'Reconnecting...';
      case 'declined':
        return 'Call declined';
      case 'missed':
        return 'No answer';
      case 'ended':
        return 'Call ended';
      case 'failed':
        return 'Call failed';
      default:
        return '';
    }
  };

  return (
    <div
      className={`fixed inset-0 z-[120] flex flex-col justify-between overflow-hidden select-none animate-fade-in ${
        isMonthsaryTheme ? 'bg-[#120206] text-[#FFF1F3]' : 'bg-[#111214] text-[#F5F5F5]'
      }`}
    >
      {/* Dedicated audio sink for reliable playback & setSinkId speaker routing */}
      <audio ref={attachRemoteAudioElement} autoPlay playsInline className="hidden" />

      {/* ======================================================== */}
      {/* VIDEO LAYER: Remote full-screen video (when active)      */}
      {/* ======================================================== */}
      {isVideoCall && isActive && hasRemoteVideoTrack && (
        <div className="absolute inset-0 bg-black">
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/75 pointer-events-none" />
        </div>
      )}

      {/* Outgoing local self-preview background while ringing */}
      {isVideoCall && isOutgoing && localStream && isVideoEnabled && (
        <div className="absolute inset-0 bg-black">
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover opacity-55 ${
              facingMode === 'user' ? 'scale-x-[-1]' : ''
            }`}
          />
          <div className="absolute inset-0 bg-black/45 backdrop-blur-xs pointer-events-none" />
        </div>
      )}

      {/* ======================================================== */}
      {/* TOP BAR: Contact / Duration / Quality Indicator          */}
      {/* ======================================================== */}
      <div className="relative z-20 flex items-start justify-between px-4 pt-[calc(0.9rem+env(safe-area-inset-top,0px))] pb-2">
        <div className="flex flex-col">
          <span className="text-[15px] font-semibold tracking-tight leading-tight">
            {partner.name}
          </span>
          <span className="text-xs text-white/75 font-mono mt-0.5">{getStatusLabel()}</span>
        </div>

        <div className="flex items-center gap-2">
          {isActive && (
            <div
              title={
                qualityMetrics.rttMs !== null
                  ? `${qualityMetrics.targetProfile} • ${qualityMetrics.rttMs}ms RTT${
                      qualityMetrics.packetLossPct !== null
                        ? ` • ${qualityMetrics.packetLossPct}% loss`
                        : ''
                    }`
                  : 'Monitoring connection quality'
              }
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium backdrop-blur-md ${qualityInfo.badgeClass}`}
            >
              <span className={`w-2 h-2 rounded-full ${qualityInfo.dotClass}`} />
              <Wifi className="w-3 h-3" />
              <span>{qualityInfo.label}</span>
              {isVideoCall && qualityMetrics.height && qualityMetrics.fps ? (
                <span className="hidden sm:inline text-[10px] opacity-80">
                  {qualityMetrics.height}p{qualityMetrics.fps}
                </span>
              ) : null}
            </div>
          )}

          {isTerminal && (
            <button
              type="button"
              onClick={dismissTerminalState}
              aria-label="Close"
              className="p-2 rounded-full bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Reconnecting / Frozen Video Status Banner */}
      {(callStatus === 'reconnecting' || (isActive && isVideoCall && qualityMetrics.isVideoFrozen)) && (
        <div className="relative z-20 mx-auto mt-1 px-3.5 py-1.5 rounded-full bg-amber-500/20 border border-amber-400/35 text-amber-200 text-xs flex items-center gap-2 backdrop-blur-md">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            {callStatus === 'reconnecting'
              ? 'Network interrupted. Attempting ICE recovery...'
              : 'Weak connection — prioritizing audio quality'}
          </span>
        </div>
      )}

      {/* ======================================================== */}
      {/* CENTER CONTENT (Incoming, Outgoing, Audio Call, Terminal)*/}
      {/* ======================================================== */}
      {(!isVideoCall || !isActive || !hasRemoteVideoTrack) && (
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 text-center">
          <div className="relative mb-5">
            {(isIncoming || callStatus === 'ringing' || callStatus === 'connecting') && (
              <div
                className={`absolute -inset-3 rounded-full animate-ping ${
                  isMonthsaryTheme ? 'bg-[#E57391]/20' : 'bg-[#B6A4DC]/20'
                }`}
              />
            )}
            <Avatar src={partner.avatar} name={partner.name} size="xl" />
          </div>

          <h3 className="text-2xl font-bold tracking-tight">{partner.name}</h3>
          <p className="text-sm text-white/75 mt-1">{getStatusLabel()}</p>

          {errorMessage && (
            <p className="mt-3 max-w-xs text-xs text-rose-300 bg-rose-500/15 border border-rose-400/30 rounded-xl px-3 py-2">
              {errorMessage}
            </p>
          )}

          {!isTerminal && (
            <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-emerald-300 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-400/25">
              <Shield className="w-3.5 h-3.5" />
              <span>WebRTC P2P • DTLS-SRTP transport encryption</span>
            </div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* DRAGGABLE LOCAL CAMERA PIP (Active Video Call)           */}
      {/* ======================================================== */}
      {isVideoCall && isActive && (
        <div
          onPointerDown={handlePipPointerDown}
          onPointerMove={handlePipPointerMove}
          onPointerUp={handlePipPointerUp}
          onPointerCancel={handlePipPointerUp}
          style={{ right: `${pipPos.x}px`, top: `${pipPos.y}px` }}
          className="fixed z-30 w-28 h-40 sm:w-32 sm:h-44 rounded-2xl overflow-hidden border border-white/25 shadow-2xl bg-[#191A1D] cursor-grab active:cursor-grabbing touch-none"
        >
          {localStream && isVideoEnabled ? (
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${
                facingMode === 'user' ? 'scale-x-[-1]' : ''
              }`}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-neutral-400 text-[11px]">
              <VideoOff className="w-5 h-5" />
              <span>Camera off</span>
            </div>
          )}
        </div>
      )}

      {/* ======================================================== */}
      {/* BOTTOM CALL CONTROLS                                     */}
      {/* ======================================================== */}
      <div className="relative z-20 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] pt-4 px-4 flex flex-col items-center gap-3">
        {isIncoming ? (
          <div className="flex items-center justify-center gap-10">
            <button
              type="button"
              onClick={() => void declineIncomingCall()}
              disabled={callStatus === 'accepting'}
              className="flex flex-col items-center gap-2 cursor-pointer group disabled:opacity-50"
            >
              <span className="w-15 h-15 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg group-active:scale-95 transition-all">
                <PhoneOff className="w-6 h-6" />
              </span>
              <span className="text-xs font-medium text-white/85">Decline</span>
            </button>

            <button
              type="button"
              onClick={() => void acceptIncomingCall()}
              disabled={callStatus === 'accepting'}
              className="flex flex-col items-center gap-2 cursor-pointer group disabled:opacity-50"
            >
              <span className="w-15 h-15 rounded-full bg-[#35B779] hover:bg-emerald-500 text-white flex items-center justify-center shadow-lg group-active:scale-95 transition-all">
                {isVideoCall ? <Video className="w-6 h-6" /> : <Phone className="w-6 h-6" />}
              </span>
              <span className="text-xs font-medium text-white/85">
                {callStatus === 'accepting' ? 'Accepting...' : 'Accept'}
              </span>
            </button>
          </div>
        ) : isTerminal ? (
          <button
            type="button"
            onClick={dismissTerminalState}
            className="px-6 py-2.5 rounded-full bg-white/15 hover:bg-white/25 text-xs font-semibold transition-colors cursor-pointer"
          >
            Close
          </button>
        ) : (
          <div className="relative flex items-center justify-center gap-3 sm:gap-4 bg-[#191A1D]/85 backdrop-blur-lg px-5 py-3 rounded-full border border-white/15 shadow-2xl">
            {/* Mute / Unmute */}
            <button
              type="button"
              onClick={toggleMute}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                isMuted ? 'bg-rose-600 text-white' : 'bg-white/15 text-white hover:bg-white/25'
              }`}
              title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            >
              {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>

            {/* Camera toggle & Flip Camera (Video calls) */}
            {isVideoCall && (
              <>
                <button
                  type="button"
                  onClick={toggleVideo}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                    !isVideoEnabled
                      ? 'bg-rose-600 text-white'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                  title={isVideoEnabled ? 'Turn camera off' : 'Turn camera on'}
                  aria-label={isVideoEnabled ? 'Turn camera off' : 'Turn camera on'}
                >
                  {isVideoEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
                </button>

                <button
                  type="button"
                  onClick={() => void switchCamera()}
                  disabled={!isVideoEnabled}
                  className="w-12 h-12 rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-40 flex items-center justify-center transition-all cursor-pointer active:scale-95"
                  title="Switch front/rear camera"
                  aria-label="Switch camera"
                >
                  <RefreshCw className="w-5 h-5" />
                </button>
              </>
            )}

            {/* Speaker & Audio Output Switcher */}
            <div className="relative flex items-center">
              <button
                type="button"
                onClick={toggleSpeaker}
                className={`w-12 h-12 rounded-full flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                  !isSpeakerOn
                    ? 'bg-white/10 text-white/50'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
                title={isSpeakerOn ? 'Mute speaker' : 'Enable speaker'}
                aria-label={isSpeakerOn ? 'Mute speaker' : 'Enable speaker'}
              >
                {isSpeakerOn ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
              </button>

              {audioOutputs.length > 1 && (
                <button
                  type="button"
                  onClick={() => setShowAudioMenu((prev) => !prev)}
                  className="ml-0.5 p-1 text-white/75 hover:text-white cursor-pointer"
                  title="Select audio output"
                  aria-label="Select audio output"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              )}

              {showAudioMenu && audioOutputs.length > 1 && (
                <div className="absolute bottom-15 right-0 w-52 rounded-2xl bg-[#191A1D] border border-[#303136] shadow-2xl py-1.5 z-40">
                  {audioOutputs.map((dev) => (
                    <button
                      key={dev.deviceId}
                      type="button"
                      onClick={() => {
                        void selectAudioOutput(dev.deviceId);
                        setShowAudioMenu(false);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs truncate hover:bg-white/10 cursor-pointer ${
                        selectedAudioOutputId === dev.deviceId
                          ? 'text-[#B6A4DC] font-semibold'
                          : 'text-neutral-200'
                      }`}
                    >
                      {dev.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* End / Cancel Call */}
            <button
              type="button"
              onClick={() => void endActiveCall()}
              className="w-12 h-12 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition-all cursor-pointer"
              title={isOutgoing ? 'Cancel call' : 'End call'}
              aria-label={isOutgoing ? 'Cancel call' : 'End call'}
            >
              <PhoneOff className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default CallModal;
