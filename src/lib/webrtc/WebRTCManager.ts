import {
  AudioOutputDevice,
  CallQualityMetrics,
  CallType,
  ConnectionQualityLevel,
} from '../../types/calling';

export interface WebRTCManagerCallbacks {
  onIceCandidate: (candidate: RTCIceCandidateInit) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onIceConnectionStateChange: (state: RTCIceConnectionState) => void;
  onConnectionStateChange: (state: RTCPeerConnectionState) => void;
  onQualityMetrics: (metrics: CallQualityMetrics) => void;
  onNegotiationNeeded?: (offer: RTCSessionDescriptionInit) => void;
}

interface QualityProfile {
  name: CallQualityMetrics['targetProfile'];
  maxBitrate: number;
  scaleDownBy: number;
  maxFramerate: number;
}

const QUALITY_PROFILES: Record<ConnectionQualityLevel, QualityProfile> = {
  excellent: { name: '720p30', maxBitrate: 1_500_000, scaleDownBy: 1.0, maxFramerate: 30 },
  good: { name: '540p30', maxBitrate: 900_000, scaleDownBy: 1.33, maxFramerate: 30 },
  average: { name: '360p24', maxBitrate: 480_000, scaleDownBy: 2.0, maxFramerate: 24 },
  poor: { name: '180p15', maxBitrate: 180_000, scaleDownBy: 4.0, maxFramerate: 15 },
  unknown: { name: '720p30', maxBitrate: 1_500_000, scaleDownBy: 1.0, maxFramerate: 30 },
};

const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

/**
 * Translates browser getUserMedia errors into actionable user messages without leaking system internals.
 */
export function mapMediaDeviceError(err: unknown, callType: CallType): string {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Audio/video calling requires a secure HTTPS connection (or localhost).';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'This browser does not support camera or microphone capture.';
  }

  const domErr = err as { name?: string; message?: string } | null;
  const name = domErr?.name || '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return callType === 'video'
      ? 'Camera or microphone permission was denied. Please allow access in browser settings.'
      : 'Microphone permission was denied. Please allow microphone access in browser settings.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return callType === 'video'
      ? 'No camera or microphone was detected on this device.'
      : 'No microphone was detected on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Camera or microphone is already in use by another application.';
  }
  return domErr?.message || 'Unable to access media devices.';
}

export class WebRTCManager {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private seenCandidateKeys = new Set<string>();
  private hasRemoteDescription = false;
  private makingOffer = false;
  private isPolite = false;
  private isCleanedUp = false;
  private facingMode: 'user' | 'environment' = 'user';

  private statsInterval: ReturnType<typeof setInterval> | null = null;
  private prevPacketsLost = 0;
  private prevPacketsReceived = 0;
  private prevFramesDecoded = 0;
  private frozenSampleCount = 0;
  private currentProfileName: CallQualityMetrics['targetProfile'] = '720p30';

  private readonly callbacks: WebRTCManagerCallbacks;

  constructor(callbacks: WebRTCManagerCallbacks) {
    this.callbacks = callbacks;
  }

  setPolite(polite: boolean): void {
    this.isPolite = polite;
  }

  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  getRemoteStream(): MediaStream | null {
    return this.remoteStream;
  }

  getFacingMode(): 'user' | 'environment' {
    return this.facingMode;
  }

  async acquireLocalMedia(callType: CallType, facing: 'user' | 'environment' = 'user'): Promise<MediaStream> {
    if (this.isCleanedUp) {
      throw new Error('Call session has already ended');
    }
    this.facingMode = facing;

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(mapMediaDeviceError(new Error('Unsupported'), callType));
    }

    const constraints: MediaStreamConstraints =
      callType === 'video'
        ? {
            video: {
              width: { ideal: 1280, max: 1920 },
              height: { ideal: 720, max: 1080 },
              frameRate: { ideal: 30, max: 30 },
              facingMode: facing,
            },
            audio: AUDIO_CONSTRAINTS,
          }
        : {
            video: false,
            audio: AUDIO_CONSTRAINTS,
          };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (this.isCleanedUp) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error('Call ended during media initialization');
      }
      this.localStream = stream;
      return stream;
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (callType === 'video' && (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError')) {
        const fallbackStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing },
          audio: AUDIO_CONSTRAINTS,
        });
        if (this.isCleanedUp) {
          fallbackStream.getTracks().forEach((t) => t.stop());
          throw new Error('Call ended during media initialization');
        }
        this.localStream = fallbackStream;
        return fallbackStream;
      }
      throw new Error(mapMediaDeviceError(err, callType));
    }
  }

  createPeerConnection(rtcConfig: RTCConfiguration, callType: CallType): RTCPeerConnection {
    if (this.pc) {
      this.closePeerConnectionOnly();
    }

    const pc = new RTCPeerConnection(rtcConfig);
    this.pc = pc;
    this.remoteStream = new MediaStream();
    this.hasRemoteDescription = false;

    // Attach all acquired local tracks before creating offer/answer
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    // Prioritize H.264 & VP8 video codecs and high network priority for audio
    this.configureCodecsAndPriorities(pc, callType);

    pc.onicecandidate = (event) => {
      if (this.isCleanedUp || !event.candidate) return;
      this.callbacks.onIceCandidate(event.candidate.toJSON());
    };

    pc.ontrack = (event) => {
      if (this.isCleanedUp) return;
      if (!this.remoteStream) {
        this.remoteStream = new MediaStream();
      }
      if (event.streams && event.streams[0]) {
        event.streams[0].getTracks().forEach((track) => {
          if (!this.remoteStream!.getTracks().some((t) => t.id === track.id)) {
            this.remoteStream!.addTrack(track);
          }
        });
      } else if (event.track) {
        if (!this.remoteStream.getTracks().some((t) => t.id === event.track.id)) {
          this.remoteStream.addTrack(event.track);
        }
      }
      this.callbacks.onRemoteStream(this.remoteStream);
    };

    pc.oniceconnectionstatechange = () => {
      if (this.isCleanedUp || !this.pc) return;
      this.callbacks.onIceConnectionStateChange(this.pc.iceConnectionState);
    };

    pc.onconnectionstatechange = () => {
      if (this.isCleanedUp || !this.pc) return;
      this.callbacks.onConnectionStateChange(this.pc.connectionState);
    };

    pc.onnegotiationneeded = async () => {
      if (this.isCleanedUp || !this.pc || !this.callbacks.onNegotiationNeeded) return;
      // Avoid renegotiating on initial setup before remote description exists
      if (!this.hasRemoteDescription) return;
      try {
        this.makingOffer = true;
        await this.pc.setLocalDescription();
        if (this.pc.localDescription) {
          this.callbacks.onNegotiationNeeded(this.pc.localDescription.toJSON());
        }
      } catch (err) {
        console.warn('Negotiation needed error:', err);
      } finally {
        this.makingOffer = false;
      }
    };

    return pc;
  }

  private configureCodecsAndPriorities(pc: RTCPeerConnection, callType: CallType): void {
    try {
      const transceivers = pc.getTransceivers();
      if (callType === 'video' && typeof RTCRtpSender !== 'undefined' && RTCRtpSender.getCapabilities) {
        const videoCaps = RTCRtpSender.getCapabilities('video');
        if (videoCaps?.codecs?.length) {
          const preferred = videoCaps.codecs.filter((c) => {
            const mime = c.mimeType.toLowerCase();
            return mime === 'video/h264' || mime === 'video/vp8';
          });
          const remaining = videoCaps.codecs.filter((c) => {
            const mime = c.mimeType.toLowerCase();
            return mime !== 'video/h264' && mime !== 'video/vp8';
          });
          const sortedCodecs = [...preferred, ...remaining];

          for (const transceiver of transceivers) {
            if (
              transceiver.sender.track?.kind === 'video' &&
              typeof transceiver.setCodecPreferences === 'function'
            ) {
              transceiver.setCodecPreferences(sortedCodecs);
            }
          }
        }
      }

      for (const sender of pc.getSenders()) {
        if (!sender.track) continue;
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        if (sender.track.kind === 'audio') {
          params.encodings[0].priority = 'high';
          params.encodings[0].networkPriority = 'high';
        } else if (sender.track.kind === 'video') {
          params.encodings[0].maxBitrate = QUALITY_PROFILES.excellent.maxBitrate;
          params.encodings[0].maxFramerate = QUALITY_PROFILES.excellent.maxFramerate;
        }
        sender.setParameters(params).catch(() => {
          // Some browsers restrict setParameters prior to negotiation; applied again in stats monitor
        });
      }
    } catch {
      // Codec/parameter customization optional per browser
    }
  }

  async createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit> {
    if (!this.pc) throw new Error('PeerConnection not initialized');
    this.makingOffer = true;
    try {
      const offer = await this.pc.createOffer(options);
      await this.pc.setLocalDescription(offer);
      return (this.pc.localDescription || offer) as RTCSessionDescriptionInit;
    } finally {
      this.makingOffer = false;
    }
  }

  /**
   * Handles incoming SDP Offer with glare protection & ICE candidate queue flush.
   */
  async handleRemoteOffer(sdp: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit | null> {
    if (!this.pc || this.isCleanedUp) return null;

    const offerCollision = this.makingOffer || this.pc.signalingState !== 'stable';
    if (offerCollision && !this.isPolite) {
      // Impolite peer ignores colliding offer
      return null;
    }

    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    this.hasRemoteDescription = true;
    await this.flushIceCandidates();

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    return (this.pc.localDescription || answer) as RTCSessionDescriptionInit;
  }

  /**
   * Handles incoming SDP Answer & flushes any queued remote ICE candidates.
   */
  async handleRemoteAnswer(sdp: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc || this.isCleanedUp) return;
    if (this.pc.signalingState === 'stable') {
      // Ignore duplicate answer already applied
      return;
    }
    await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
    this.hasRemoteDescription = true;
    await this.flushIceCandidates();
  }

  /**
   * Buffers remote ICE candidates until setRemoteDescription() has completed.
   */
  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (this.isCleanedUp || !candidate) return;
    const key = `${candidate.candidate || ''}|${candidate.sdpMid || ''}|${candidate.sdpMLineIndex ?? ''}`;
    if (this.seenCandidateKeys.has(key)) return;
    this.seenCandidateKeys.add(key);

    if (!this.pc || !this.hasRemoteDescription) {
      this.pendingIceCandidates.push(candidate);
      return;
    }

    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn('Error adding ICE candidate:', err);
    }
  }

  private async flushIceCandidates(): Promise<void> {
    if (!this.pc || !this.hasRemoteDescription) return;
    const queued = this.pendingIceCandidates.splice(0, this.pendingIceCandidates.length);
    for (const candidate of queued) {
      if (this.isCleanedUp || !this.pc) break;
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('Error adding buffered ICE candidate:', err);
      }
    }
  }

  async triggerIceRestart(): Promise<RTCSessionDescriptionInit | null> {
    if (!this.pc || this.isCleanedUp) return null;
    try {
      if (typeof this.pc.restartIce === 'function') {
        this.pc.restartIce();
      }
      return await this.createOffer({ iceRestart: true });
    } catch (err) {
      console.warn('ICE restart offer failed:', err);
      return null;
    }
  }

  setAudioMuted(muted: boolean): void {
    if (!this.localStream) return;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !muted;
    }
  }

  setVideoEnabled(enabled: boolean): void {
    if (!this.localStream) return;
    for (const track of this.localStream.getVideoTracks()) {
      track.enabled = enabled;
    }
  }

  /**
   * Switches between front and rear camera via RTCRtpSender.replaceTrack() without full SDP renegotiation.
   */
  async switchCamera(): Promise<'user' | 'environment'> {
    if (!this.localStream || !this.pc) {
      throw new Error('No active video stream');
    }

    const nextFacing: 'user' | 'environment' = this.facingMode === 'user' ? 'environment' : 'user';
    const currentVideoTrack = this.localStream.getVideoTracks()[0];
    const wasEnabled = currentVideoTrack ? currentVideoTrack.enabled : true;

    let newStream: MediaStream;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30, max: 30 },
          facingMode: nextFacing,
        },
        audio: false,
      });
    } catch {
      // On multi-camera desktops where facingMode isn't honored, cycle videoinput devices
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      const currentDeviceId = currentVideoTrack?.getSettings()?.deviceId;
      const currentIndex = videoInputs.findIndex((d) => d.deviceId === currentDeviceId);
      const nextDevice = videoInputs[(currentIndex + 1) % Math.max(1, videoInputs.length)];

      if (!nextDevice || videoInputs.length < 2) {
        throw new Error('Only one camera is available on this device');
      }

      newStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: nextDevice.deviceId } },
        audio: false,
      });
    }

    const newVideoTrack = newStream.getVideoTracks()[0];
    if (!newVideoTrack) {
      throw new Error('Failed to acquire switched camera');
    }

    newVideoTrack.enabled = wasEnabled;
    const videoSender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
    if (videoSender) {
      await videoSender.replaceTrack(newVideoTrack);
    }

    if (currentVideoTrack) {
      this.localStream.removeTrack(currentVideoTrack);
      currentVideoTrack.stop();
    }
    this.localStream.addTrack(newVideoTrack);
    this.facingMode = nextFacing;
    return nextFacing;
  }

  async enumerateAudioOutputs(): Promise<AudioOutputDevice[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Speaker ${idx + 1}`,
        }));
    } catch {
      return [];
    }
  }

  async setAudioOutputDevice(
    mediaEl: HTMLMediaElement | null,
    deviceId: string
  ): Promise<boolean> {
    if (!mediaEl) return false;
    const sinkCapable = mediaEl as HTMLMediaElement & {
      setSinkId?: (id: string) => Promise<void>;
    };
    if (typeof sinkCapable.setSinkId !== 'function') return false;
    try {
      await sinkCapable.setSinkId(deviceId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Monitors WebRTC stats every 2s and adapts outgoing video parameters cleanly without touching audio.
   */
  startStatsMonitoring(hasVideo: boolean): void {
    this.stopStatsMonitoring();
    this.prevPacketsLost = 0;
    this.prevPacketsReceived = 0;
    this.prevFramesDecoded = 0;
    this.frozenSampleCount = 0;

    this.statsInterval = setInterval(() => {
      void this.collectAndAdaptStats(hasVideo);
    }, 2000);
  }

  stopStatsMonitoring(): void {
    if (this.statsInterval) {
      clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
  }

  private async collectAndAdaptStats(hasVideo: boolean): Promise<void> {
    if (!this.pc || this.isCleanedUp) return;

    try {
      const stats = await this.pc.getStats();
      let packetsLostTotal = 0;
      let packetsReceivedTotal = 0;
      let jitterMs: number | null = null;
      let rttMs: number | null = null;
      let availableOutgoingKbps: number | null = null;
      let fps: number | null = null;
      let width: number | null = null;
      let height: number | null = null;
      let framesDecoded = 0;

      stats.forEach((report) => {
        if (report.type === 'inbound-rtp' && (report.kind === 'video' || report.kind === 'audio')) {
          if (typeof report.packetsLost === 'number') {
            packetsLostTotal += Math.max(0, report.packetsLost);
          }
          if (typeof report.packetsReceived === 'number') {
            packetsReceivedTotal += Math.max(0, report.packetsReceived);
          }
          if (report.kind === 'audio' && typeof report.jitter === 'number') {
            jitterMs = Math.round(report.jitter * 1000);
          }
          if (report.kind === 'video') {
            if (typeof report.framesPerSecond === 'number') {
              fps = Math.round(report.framesPerSecond);
            }
            if (typeof report.frameWidth === 'number' && typeof report.frameHeight === 'number') {
              width = report.frameWidth;
              height = report.frameHeight;
            }
            if (typeof report.framesDecoded === 'number') {
              framesDecoded = report.framesDecoded;
            }
          }
        } else if (report.type === 'candidate-pair' && report.state === 'succeeded') {
          if (typeof report.currentRoundTripTime === 'number') {
            rttMs = Math.round(report.currentRoundTripTime * 1000);
          }
          if (typeof report.availableOutgoingBitrate === 'number') {
            availableOutgoingKbps = Math.round(report.availableOutgoingBitrate / 1000);
          }
        } else if (report.type === 'remote-inbound-rtp' && typeof report.roundTripTime === 'number') {
          if (rttMs === null) {
            rttMs = Math.round(report.roundTripTime * 1000);
          }
        }
      });

      const deltaLost = Math.max(0, packetsLostTotal - this.prevPacketsLost);
      const deltaRecv = Math.max(0, packetsReceivedTotal - this.prevPacketsReceived);
      this.prevPacketsLost = packetsLostTotal;
      this.prevPacketsReceived = packetsReceivedTotal;

      const totalDelta = deltaLost + deltaRecv;
      const packetLossPct = totalDelta > 0 ? Number(((deltaLost / totalDelta) * 100).toFixed(1)) : 0;

      // Video freeze detection when remote video track is live
      const remoteVideoActive =
        hasVideo && Boolean(this.remoteStream?.getVideoTracks().some((t) => t.enabled && t.readyState === 'live'));
      if (remoteVideoActive && framesDecoded > 0) {
        if (framesDecoded === this.prevFramesDecoded) {
          this.frozenSampleCount += 1;
        } else {
          this.frozenSampleCount = 0;
        }
        this.prevFramesDecoded = framesDecoded;
      } else {
        this.frozenSampleCount = 0;
      }
      const isVideoFrozen = this.frozenSampleCount >= 2;

      const level = this.classifyQuality({
        rttMs,
        packetLossPct,
        availableOutgoingKbps,
        isVideoFrozen,
      });

      const profile = QUALITY_PROFILES[level];
      if (hasVideo && profile.name !== this.currentProfileName) {
        await this.applyVideoQualityProfile(profile);
      }

      this.callbacks.onQualityMetrics({
        level,
        rttMs,
        packetLossPct,
        jitterMs,
        availableOutgoingKbps,
        fps,
        width,
        height,
        isVideoFrozen,
        targetProfile: this.currentProfileName,
      });
    } catch {
      // Ignore stats error if connection closed mid-poll
    }
  }

  private classifyQuality(input: {
    rttMs: number | null;
    packetLossPct: number;
    availableOutgoingKbps: number | null;
    isVideoFrozen: boolean;
  }): ConnectionQualityLevel {
    const rtt = input.rttMs ?? 80;
    const loss = input.packetLossPct;
    const bw = input.availableOutgoingKbps ?? 1500;

    if (input.isVideoFrozen || rtt >= 380 || loss >= 7 || bw < 320) return 'poor';
    if (rtt >= 220 || loss >= 3 || bw < 650) return 'average';
    if (rtt >= 120 || loss >= 1 || bw < 1200) return 'good';
    return 'excellent';
  }

  private async applyVideoQualityProfile(profile: QualityProfile): Promise<void> {
    if (!this.pc || this.isCleanedUp) return;
    const videoSender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!videoSender) return;

    try {
      const params = videoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = profile.maxBitrate;
      params.encodings[0].scaleResolutionDownBy = profile.scaleDownBy;
      params.encodings[0].maxFramerate = profile.maxFramerate;
      await videoSender.setParameters(params);
      this.currentProfileName = profile.name;
    } catch {
      // Browser rejected dynamic scale/bitrate change; continue cleanly
    }
  }

  private closePeerConnectionOnly(): void {
    if (!this.pc) return;
    try {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.onconnectionstatechange = null;
      this.pc.onnegotiationneeded = null;
      this.pc.getSenders().forEach((sender) => {
        try {
          sender.track?.stop();
        } catch {
          // ignore
        }
      });
      this.pc.close();
    } catch {
      // ignore close errors
    }
    this.pc = null;
  }

  /**
   * Releases camera, microphone, remote tracks, RTCPeerConnection, ICE queues, and stats timers.
   */
  cleanup(): void {
    this.isCleanedUp = true;
    this.stopStatsMonitoring();

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      this.localStream = null;
    }

    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      this.remoteStream = null;
    }

    this.closePeerConnectionOnly();
    this.pendingIceCandidates = [];
    this.seenCandidateKeys.clear();
    this.hasRemoteDescription = false;
  }
}
