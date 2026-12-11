import React, { useState, useRef, useEffect } from 'react';
import { Camera, Mic, Image, Video, Send, X, Trash2, Reply, AlertCircle, Loader2, Heart } from 'lucide-react';
import { AttachmentSheet } from './AttachmentSheet';
import { CameraCaptureModal } from './CameraCaptureModal';
import { Message } from '../../types';
import { useChat } from '../../context/ChatContext';
import { compressImage } from '../../utils/imageCompressor';

interface MessageComposerProps {
  onSendMessage: (text: string) => void;
  onSendMedia: (
    url: string,
    type: 'image' | 'video' | 'view_once',
    caption?: string,
    viewLimit?: number,
    duration?: number
  ) => void;
  onSendVoice: (audioData: { blob: Blob; url: string; duration: number }) => void;
  replyingTo: Message | null;
  onCancelReply: () => void;
  isMonthsaryTheme?: boolean;
}

export const MessageComposer: React.FC<MessageComposerProps> = ({
  onSendMessage,
  onSendMedia,
  onSendVoice,
  replyingTo,
  onCancelReply,
  isMonthsaryTheme = false,
}) => {
  const { broadcastTyping, uploadMediaFile, partner } = useChat();

  const [text, setText] = useState('');
  const [isAttachmentOpen, setIsAttachmentOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioLevels, setAudioLevels] = useState<number[]>([30, 60, 45, 80, 50, 70, 40, 65, 55, 35]);
  const [micError, setMicError] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  // Direct Camera Capture & View Once Modal State
  const [capturedPhotoUrl, setCapturedPhotoUrl] = useState<string | null>(null);
  const [capturedPhotoBlob, setCapturedPhotoBlob] = useState<Blob | null>(null);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Audio recording refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const recordedSecondsRef = useRef<number>(0);

  // Auto-resize textarea based on content
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      const scrollHeight = textareaRef.current.scrollHeight;
      textareaRef.current.style.height = `${Math.min(scrollHeight, 130)}px`;
    }
  }, [text]);

  // Focus textarea when entering reply mode
  useEffect(() => {
    if (replyingTo && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [replyingTo]);

  // Clean up recording tracks & audio context on unmount
  useEffect(() => {
    return () => {
      cleanupRecording();
    };
  }, []);

  const cleanupRecording = () => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    analyserRef.current = null;
    mediaRecorderRef.current = null;
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setText(val);
    broadcastTyping(true);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      broadcastTyping(false);
    }, 2500);
  };

  const handleSend = () => {
    if (!text.trim()) return;
    broadcastTyping(false);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    onSendMessage(text.trim());
    setText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // START RECORDING
  const startRecording = async () => {
    setMicError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError('Audio recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      recordedSecondsRef.current = 0;
      setRecordingSeconds(0);

      // Supported MIME type detector
      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/aac',
        'audio/ogg;codecs=opus',
      ];
      let chosenMime = '';
      if (typeof MediaRecorder !== 'undefined') {
        for (const type of preferredTypes) {
          if (MediaRecorder.isTypeSupported(type)) {
            chosenMime = type;
            break;
          }
        }
      }

      const recorder = new MediaRecorder(
        stream,
        chosenMime ? { mimeType: chosenMime } : undefined
      );

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(100); // 100ms chunks

      setIsRecording(true);

      // Timer counter
      timerIntervalRef.current = setInterval(() => {
        recordedSecondsRef.current += 1;
        setRecordingSeconds(recordedSecondsRef.current);
      }, 1000);

      // Realtime Audio Visualizer
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;
          source.connect(analyser);

          audioContextRef.current = audioCtx;
          analyserRef.current = analyser;

          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const updateAudioLevels = () => {
            if (analyserRef.current) {
              analyserRef.current.getByteFrequencyData(dataArray);
              const bars: number[] = [];
              for (let i = 0; i < 11; i++) {
                const val = dataArray[i * 2] || 0;
                const percent = Math.min(100, Math.max(18, (val / 255) * 100));
                bars.push(percent);
              }
              setAudioLevels(bars);
              animFrameRef.current = requestAnimationFrame(updateAudioLevels);
            }
          };
          updateAudioLevels();
        }
      } catch (visErr) {
        console.warn('Audio visualization not supported:', visErr);
      }
    } catch (err: unknown) {
      console.error('Microphone access error:', err);
      const isPermissionDenied =
        err instanceof Error &&
        (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      setMicError(
        isPermissionDenied
          ? 'Microphone permission denied. Please allow microphone access.'
          : 'Could not access microphone.'
      );
      setTimeout(() => setMicError(null), 4000);
      cleanupRecording();
      setIsRecording(false);
    }
  };

  // CANCEL RECORDING
  const cancelRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.onstop = null;
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    cleanupRecording();
    setIsRecording(false);
    setRecordingSeconds(0);
  };

  // SEND RECORDING
  const sendRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      cancelRecording();
      return;
    }

    const duration = Math.max(1, recordedSecondsRef.current || recordingSeconds);

    recorder.onstop = () => {
      const mime = recorder.mimeType || 'audio/webm';
      const audioBlob = new Blob(audioChunksRef.current, { type: mime });

      // Convert blob to base64 Data URL for zero-dependency universal playback
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = reader.result as string;
        onSendVoice({
          blob: audioBlob,
          url: dataUrl,
          duration,
        });
      };
      reader.readAsDataURL(audioBlob);

      cleanupRecording();
      setIsRecording(false);
      setRecordingSeconds(0);
    };

    try {
      recorder.stop();
    } catch {
      cleanupRecording();
      setIsRecording(false);
    }
  };

  const formatRecordTime = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const extractVideoDuration = (file: File): Promise<number | undefined> => {
    return new Promise((resolve) => {
      const objectUrl = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.preload = 'metadata';

      const cleanup = (result?: number) => {
        clearTimeout(timeoutId);
        video.onloadedmetadata = null;
        video.onerror = null;
        URL.revokeObjectURL(objectUrl);
        resolve(result);
      };

      const timeoutId = setTimeout(() => cleanup(undefined), 3000);

      video.onloadedmetadata = () => {
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : undefined;
        cleanup(dur);
      };
      video.onerror = () => cleanup(undefined);
      video.src = objectUrl;
    });
  };

  const handleMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFiles = Array.from(e.target.files || []);
    if (rawFiles.length === 0) return;

    // Reset input so user can choose same files again if needed
    e.target.value = '';
    setMediaError(null);

    // Allow user to select and send up to 3 media files at once
    const filesToUpload = rawFiles.slice(0, 3);
    setIsUploadingMedia(true);

    try {
      for (const file of filesToUpload) {
        const isVideo = file.type.startsWith('video') || /\.(mp4|mov|webm|m4v|3gp|avi)$/i.test(file.name);

        if (isVideo) {
          const videoDuration = await extractVideoDuration(file);
          let finalVideoUrl: string | null = null;

          try {
            finalVideoUrl = await uploadMediaFile(file, 'chat-media');
          } catch {
            finalVideoUrl = null;
          }

          if (!finalVideoUrl) {
            // Safe inline fallback only when file size won't overwhelm DB/Realtime payloads
            const maxInlineBytes = 4.5 * 1024 * 1024;
            if (file.size <= maxInlineBytes) {
              finalVideoUrl = await new Promise<string | null>((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
                reader.onerror = () => resolve(null);
                reader.readAsDataURL(file);
              });
            } else {
              setMediaError('Video is larger than 4.5 MB and cloud storage upload failed. Please choose a shorter clip.');
            }
          }

          if (finalVideoUrl) {
            onSendMedia(finalVideoUrl, 'video', undefined, undefined, videoDuration);
          }
        } else {
          // Compress photo using canvas to ~120-200KB for fast, pristine delivery
          const { blob, dataUrl } = await compressImage(file, 1400, 0.82);

          let finalUrl = dataUrl;
          try {
            const uploadedUrl = await uploadMediaFile(blob, 'chat-media');
            if (uploadedUrl) {
              finalUrl = uploadedUrl;
            }
          } catch {
            // Storage unavailable; dataUrl fallback used
          }

          // Send cleanly without weird filename caption
          onSendMedia(finalUrl, 'image');
        }
      }
    } catch (err) {
      console.error('Error uploading media:', err);
    } finally {
      setIsUploadingMedia(false);
    }
  };

  // Direct Camera Capture handler -> opens CameraCaptureModal with view-limit choices
  const handleCameraCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    try {
      const { blob, dataUrl } = await compressImage(file, 1400, 0.85);
      setCapturedPhotoBlob(blob);
      setCapturedPhotoUrl(dataUrl);
      setIsCameraModalOpen(true);
    } catch (err) {
      console.error('Camera capture compression failed:', err);
    }
  };

  const handleConfirmCameraSend = async (viewLimit: number, caption?: string) => {
    if (!capturedPhotoUrl) return;
    setIsUploadingMedia(true);

    let finalUrl = capturedPhotoUrl;
    if (capturedPhotoBlob) {
      try {
        const uploadedUrl = await uploadMediaFile(capturedPhotoBlob, 'chat-media');
        if (uploadedUrl) {
          finalUrl = uploadedUrl;
        }
      } catch {
        // Fallback to dataUrl
      }
    }

    const isViewOnce = viewLimit > 0;
    onSendMedia(finalUrl, isViewOnce ? 'view_once' : 'image', caption, viewLimit);

    setIsUploadingMedia(false);
    setIsCameraModalOpen(false);
    setCapturedPhotoUrl(null);
    setCapturedPhotoBlob(null);
  };

  const hasText = text.trim().length > 0;

  return (
    <div
      className={`shrink-0 flex-shrink-0 w-full border-t relative z-20 select-none pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] transition-colors duration-300 ${
        isMonthsaryTheme
          ? 'bg-[#170308]/95 backdrop-blur-md border-[#3F0E19]'
          : 'bg-[#121212] border-[#262626]'
      }`}
    >
      {/* Hidden file inputs for Camera and Photo Gallery */}
      <input
        type="file"
        ref={cameraInputRef}
        onChange={handleCameraCapture}
        accept="image/*"
        capture="environment"
        className="hidden"
      />
      <input
        type="file"
        ref={galleryInputRef}
        onChange={handleMediaUpload}
        accept="image/*,video/*"
        multiple
        className="hidden"
      />
      <input
        type="file"
        ref={videoInputRef}
        onChange={handleMediaUpload}
        accept="video/*"
        multiple
        className="hidden"
      />

      {/* Mic or Media Error Notice */}
      {(micError || mediaError) && (
        <div className="px-4 py-2 bg-red-950/80 border-b border-red-800 text-red-300 text-xs flex items-center justify-between gap-2 animate-fade-in">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{mediaError || micError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setMicError(null);
              setMediaError(null);
            }}
            className="text-red-300/80 hover:text-white p-0.5 shrink-0 cursor-pointer"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Instagram-style Compact Replying Bar */}
      {replyingTo && (
        <div
          className={`flex items-center justify-between px-3 py-1.5 border-b text-xs animate-slide-up select-none ${
            isMonthsaryTheme
              ? 'bg-[#24060E] border-[#42101C]'
              : 'bg-[#1A1A1E] border-[#2A2A30]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div
              className={`w-[3px] h-7 rounded-full shrink-0 ${
                isMonthsaryTheme
                  ? 'bg-[#D65A78]'
                  : 'bg-gradient-to-b from-[#D91A8E] via-[#B6A4DC] to-[#6366F1]'
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 leading-tight">
                <Reply
                  className={`w-2.5 h-2.5 shrink-0 ${
                    isMonthsaryTheme ? 'text-[#F2B6C4]' : 'text-[#B6A4DC]'
                  }`}
                />
                <span
                  className={`text-[10.5px] font-bold truncate ${
                    isMonthsaryTheme ? 'text-[#F2B6C4]' : 'text-[#B6A4DC]'
                  }`}
                >
                  Replying to {replyingTo.sender === 'user' ? 'yourself' : partner.name}
                </span>
              </div>
              <p
                className={`text-[11px] truncate leading-tight mt-0.5 font-normal ${
                  isMonthsaryTheme ? 'text-[#E3A9B8]' : 'text-neutral-300'
                }`}
              >
                {replyingTo.type === 'voice'
                  ? `🎤 Voice note (${replyingTo.duration || 0}s)`
                  : replyingTo.type === 'image'
                  ? '📷 Photo'
                  : replyingTo.type === 'video'
                  ? '🎥 Video'
                  : replyingTo.type === 'view_once'
                  ? '👁️ View once photo'
                  : replyingTo.content || 'Message'}
              </p>
            </div>
            {replyingTo.mediaUrl && (
              <div
                className={`w-7 h-7 rounded-md overflow-hidden shrink-0 border ${
                  isMonthsaryTheme ? 'border-[#5D1A2B] bg-black/40' : 'border-white/10 bg-black/40'
                }`}
              >
                <img
                  src={replyingTo.mediaUrl}
                  alt="Reply media preview"
                  className="w-full h-full object-cover"
                />
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            className={`ml-2 p-1.5 rounded-full transition-colors cursor-pointer shrink-0 active:scale-95 ${
              isMonthsaryTheme
                ? 'text-[#C98C9B] hover:text-[#FFF1F3] hover:bg-[#3A0C18]'
                : 'text-neutral-400 hover:text-white hover:bg-neutral-800'
            }`}
            aria-label="Cancel reply"
            title="Cancel reply"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Composer Row */}
      <div className="w-full px-2.5 py-1.5 sm:px-3.5 sm:py-2 flex items-center gap-2 max-w-full box-border">
        {isRecording ? (
          /* Live Voice Recording UI */
          <div
            className={`flex-1 min-w-0 min-h-[38px] sm:min-h-[42px] flex items-center justify-between rounded-full px-3.5 py-1.5 animate-fade-in ${
              isMonthsaryTheme ? 'bg-[#2B0812] border border-[#541625]' : 'bg-[#262626]'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-ping shrink-0" />
              <span className="text-xs font-mono font-medium text-white shrink-0">
                {formatRecordTime(recordingSeconds)}
              </span>

              {/* Dynamic Live Audio Level Waveform */}
              <div className="flex items-center gap-[2.5px] h-4.5 overflow-hidden ml-1">
                {audioLevels.map((val, idx) => (
                  <span
                    key={idx}
                    style={{ height: `${val}%` }}
                    className={`w-[2.5px] rounded-full transition-all duration-75 ${
                      isMonthsaryTheme ? 'bg-[#E57391]' : 'bg-[#B6A4DC]'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={cancelRecording}
                className="p-1.5 text-neutral-400 hover:text-red-400 active:scale-95 transition-all cursor-pointer rounded-full hover:bg-white/10"
                title="Cancel recording"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={sendRecording}
                className={`px-3.5 py-1 rounded-full font-bold text-xs hover:opacity-90 active:scale-95 transition-all cursor-pointer flex items-center gap-1 shadow-sm ${
                  isMonthsaryTheme ? 'bg-[#841830] text-[#FFF3F5]' : 'bg-[#B6A4DC] text-[#111214]'
                }`}
              >
                <Send className="w-3 h-3" />
                <span>Send</span>
              </button>
            </div>
          </div>
        ) : (
          /* Normal Composer Row */
          <>
            {/* Left Camera Button with View Once Indicator */}
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              aria-label="Direct Camera (View Once, Replay, or Chat)"
              className={`w-[38px] h-[38px] sm:w-[40px] sm:h-[40px] rounded-full active:scale-95 text-white flex items-center justify-center shrink-0 transition-all cursor-pointer shadow-sm relative group ${
                isMonthsaryTheme
                  ? 'bg-[#7D172D] hover:bg-[#941D37] border border-[#B03E58]/40'
                  : 'bg-[#3797F0] hover:bg-[#2884db]'
              }`}
              title="Take photo (View Once, Replay, or Keep in Chat)"
            >
              <Camera className="w-[19px] h-[19px] sm:w-[20px] sm:h-[20px] stroke-[2]" />
              <span
                className={`absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full text-[8px] font-bold flex items-center justify-center border shadow-xs ${
                  isMonthsaryTheme
                    ? 'bg-[#F4B6C4] text-[#4A0D1C] border-[#170308]'
                    : 'bg-[#D91A8E] text-white border-[#121212]'
                }`}
              >
                1
              </span>
            </button>

            {/* Middle Input Pill */}
            <div
              className={`flex-1 min-w-0 min-h-[38px] sm:min-h-[42px] flex items-center rounded-full pl-3.5 pr-2 py-0.5 sm:py-1 border transition-colors ${
                isMonthsaryTheme
                  ? 'bg-[#2B0812] border-[#4E1523] focus-within:border-[#9E324B]'
                  : 'bg-[#262626] border-transparent focus-within:border-[#383838]'
              }`}
            >
              <textarea
                ref={textareaRef}
                value={text}
                onChange={handleTextChange}
                onKeyDown={handleKeyDown}
                placeholder={isMonthsaryTheme ? 'Write something sweet...' : 'Message...'}
                rows={1}
                className={`flex-1 min-w-0 bg-transparent text-[14.5px] sm:text-[15px] focus:outline-none resize-none max-h-32 leading-[1.35] py-1 ${
                  isMonthsaryTheme
                    ? 'text-[#FFF1F3] placeholder-[#A86A79]'
                    : 'text-white placeholder-[#8E8E8E]'
                }`}
              />

              {/* Inside Pill Right Icons */}
              {hasText ? (
                <button
                  type="button"
                  onClick={handleSend}
                  aria-label="Send"
                  className={`ml-1 text-[14.5px] sm:text-[15px] font-semibold active:scale-95 transition-all cursor-pointer px-2.5 py-1 shrink-0 rounded-full flex items-center gap-1 ${
                    isMonthsaryTheme
                      ? 'bg-[#841830] hover:bg-[#991F3B] text-[#FFF3F5] border border-[#C24C67]/35 shadow-xs'
                      : 'text-[#3797F0] hover:text-[#5aa9f3]'
                  }`}
                >
                  {isMonthsaryTheme && <Heart className="w-3 h-3 fill-[#F6D6DE] text-[#F6D6DE]" />}
                  <span>Send</span>
                </button>
              ) : (
                <div
                  className={`flex items-center gap-1 sm:gap-1.5 shrink-0 ml-1 ${
                    isMonthsaryTheme ? 'text-[#E8A6B6]' : 'text-neutral-300'
                  }`}
                >
                  {/* Secondary Gallery & Video Actions inside Pill */}
                  <button
                    type="button"
                    onClick={() => !isUploadingMedia && galleryInputRef.current?.click()}
                    disabled={isUploadingMedia}
                    aria-label="Gallery media"
                    className={`p-1.5 rounded-full hover:opacity-85 active:scale-95 transition-all cursor-pointer disabled:opacity-50 ${
                      isMonthsaryTheme ? 'text-[#D696A6] hover:text-[#FFF1F3]' : 'text-neutral-300 hover:text-white'
                    }`}
                    title={isUploadingMedia ? 'Uploading media...' : 'Send photo or video (up to 3)'}
                  >
                    {isUploadingMedia ? (
                      <Loader2
                        className={`w-[19px] h-[19px] sm:w-[20px] sm:h-[20px] animate-spin ${
                          isMonthsaryTheme ? 'text-[#E57391]' : 'text-[#B6A4DC]'
                        }`}
                      />
                    ) : (
                      <Image className="w-[19px] h-[19px] sm:w-[20px] sm:h-[20px] stroke-[1.8]" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => !isUploadingMedia && videoInputRef.current?.click()}
                    disabled={isUploadingMedia}
                    aria-label="Send video"
                    className={`p-1.5 rounded-full hover:opacity-85 active:scale-95 transition-all cursor-pointer disabled:opacity-50 ${
                      isMonthsaryTheme ? 'text-[#D696A6] hover:text-[#FFF1F3]' : 'text-neutral-300 hover:text-white'
                    }`}
                    title={isUploadingMedia ? 'Uploading video...' : 'Send video'}
                  >
                    <Video className="w-[19px] h-[19px] sm:w-[20px] sm:h-[20px] stroke-[1.8]" />
                  </button>
                </div>
              )}
            </div>

            {/* Elevated Right Voice Note Button (Distinct visual hierarchy when input is empty) */}
            {!hasText && (
              <button
                type="button"
                onClick={startRecording}
                aria-label="Record voice note"
                title="Tap to record voice note"
                className={`w-[38px] h-[38px] sm:w-[40px] sm:h-[40px] rounded-full flex items-center justify-center shrink-0 active:scale-95 transition-all cursor-pointer relative ${
                  isMonthsaryTheme
                    ? 'bg-[#4E1020] hover:bg-[#66162B] border border-[#D65A78]/50 text-[#FAD0DA] shadow-[0_3px_14px_rgba(214,90,120,0.28)]'
                    : 'bg-[#2B2638] hover:bg-[#38314A] border border-[#B6A4DC]/50 text-[#D9CCF5] shadow-[0_3px_14px_rgba(182,164,220,0.22)]'
                }`}
              >
                <Mic className="w-[19px] h-[19px] sm:w-[20px] sm:h-[20px] stroke-[2.1]" />
              </button>
            )}
          </>
        )}
      </div>

      {/* Attachment Sheet */}
      <AttachmentSheet
        isOpen={isAttachmentOpen}
        onClose={() => setIsAttachmentOpen(false)}
        onSendMedia={onSendMedia}
      />

      {/* Direct Camera Capture Modal with View Limit Options */}
      <CameraCaptureModal
        isOpen={isCameraModalOpen}
        photoUrl={capturedPhotoUrl}
        partnerName={partner.name}
        isSending={isUploadingMedia}
        onClose={() => {
          setIsCameraModalOpen(false);
          setCapturedPhotoUrl(null);
          setCapturedPhotoBlob(null);
        }}
        onSend={handleConfirmCameraSend}
      />
    </div>
  );
};

export default MessageComposer;
