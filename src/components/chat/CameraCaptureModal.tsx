import React, { useState, useEffect } from 'react';
import { X, Send, Eye, RotateCcw, Infinity, Loader2 } from 'lucide-react';

interface CameraCaptureModalProps {
  isOpen: boolean;
  photoUrl: string | null;
  partnerName: string;
  isSending?: boolean;
  onClose: () => void;
  onSend: (viewLimit: number, caption?: string) => void;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  isOpen,
  photoUrl,
  partnerName,
  isSending = false,
  onClose,
  onSend,
}) => {
  // Mode: 1 (View Once), 2 (Allow Replay), 0 (Keep in Chat - Unlimited)
  const [viewLimit, setViewLimit] = useState<number>(1);
  const [caption, setCaption] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setViewLimit(1); // Default to View Once on camera capture
      setCaption('');
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !photoUrl) return null;

  const handleSendClick = () => {
    if (isSending) return;
    onSend(viewLimit, caption.trim() || undefined);
  };

  const modes = [
    {
      limit: 1,
      title: 'View Once',
      badge: '1',
      description: 'Recipient can view once',
      icon: Eye,
      accentColor: 'border-[#D91A8E] text-[#D91A8E] bg-[#D91A8E]/15',
      activeBg: 'bg-gradient-to-r from-[#D91A8E] to-[#C026D3]',
    },
    {
      limit: 2,
      title: 'Allow Replay',
      badge: '2',
      description: 'Recipient can replay once (2 views)',
      icon: RotateCcw,
      accentColor: 'border-[#3797F0] text-[#3797F0] bg-[#3797F0]/15',
      activeBg: 'bg-[#3797F0]',
    },
    {
      limit: 0,
      title: 'Keep in Chat',
      badge: '∞',
      description: 'Permanently visible in conversation',
      icon: Infinity,
      accentColor: 'border-[#B6A4DC] text-[#B6A4DC] bg-[#B6A4DC]/15',
      activeBg: 'bg-gradient-to-r from-[#6366F1] to-[#8B5CF6]',
    },
  ];

  const currentMode = modes.find((m) => m.limit === viewLimit) || modes[0];

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-black text-white animate-fade-in select-none">
      {/* Top Header Bar */}
      <div className="w-full flex items-center justify-between px-4 pt-3 pb-2 z-20 bg-gradient-to-b from-black/80 via-black/40 to-transparent">
        <button
          type="button"
          onClick={onClose}
          disabled={isSending}
          className="w-10 h-10 rounded-full bg-neutral-900/80 backdrop-blur-md text-white hover:bg-neutral-800 flex items-center justify-center transition-all cursor-pointer active:scale-95 disabled:opacity-50"
          aria-label="Discard photo"
          title="Discard photo"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/10 text-xs font-medium">
          <span>Sending to</span>
          <span className="font-bold text-white">{partnerName}</span>
        </div>

        <div className="w-10" />
      </div>

      {/* Main Photo Canvas */}
      <div className="flex-1 min-h-0 w-full flex items-center justify-center px-3 py-1 relative z-10">
        <div className="relative max-h-full max-w-full flex items-center justify-center rounded-2xl overflow-hidden shadow-2xl border border-white/10 bg-black">
          <img
            src={photoUrl}
            alt="Captured preview"
            className="max-h-[62vh] sm:max-h-[68vh] w-auto max-w-full object-contain rounded-2xl"
          />

          {/* Active Mode Pill Tag Floating over photo */}
          <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 flex items-center gap-1.5 shadow-md">
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${
                viewLimit === 1
                  ? 'bg-[#D91A8E] text-white'
                  : viewLimit === 2
                  ? 'bg-[#3797F0] text-white'
                  : 'bg-[#B6A4DC] text-[#111214]'
              }`}
            >
              {currentMode.badge}
            </span>
            <span className="text-[11px] font-semibold tracking-wide text-neutral-200">
              {currentMode.title}
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Controls Area */}
      <div className="w-full z-20 px-4 pt-2 pb-5 bg-gradient-to-t from-black via-black/95 to-transparent space-y-3">
        {/* Caption Input */}
        <div className="max-w-md mx-auto w-full">
          <input
            type="text"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Add a caption..."
            maxLength={180}
            className="w-full bg-[#1C1C1E]/90 border border-white/10 rounded-full px-4 py-2 text-sm text-white placeholder-neutral-400 focus:outline-none focus:border-white/30 backdrop-blur-md transition-colors"
          />
        </div>

        {/* View Count / Mode Selector Bar (Instagram Direct Style) */}
        <div className="max-w-md mx-auto w-full flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11.5px] font-semibold text-neutral-400 uppercase tracking-wider">
              Viewing Options
            </span>
            <span className="text-[11px] text-neutral-400">
              {currentMode.description}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 p-1 bg-[#1C1C1E] border border-white/10 rounded-2xl backdrop-blur-md">
            {modes.map((mode) => {
              const isSelected = viewLimit === mode.limit;
              const IconComp = mode.icon;

              return (
                <button
                  key={mode.limit}
                  type="button"
                  onClick={() => setViewLimit(mode.limit)}
                  className={`flex flex-col items-center justify-center py-2 px-1.5 rounded-xl transition-all cursor-pointer relative ${
                    isSelected
                      ? `${mode.activeBg} text-white shadow-md font-semibold`
                      : 'text-neutral-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <IconComp className="w-3.5 h-3.5 shrink-0" />
                    <span className="text-[11.5px] tracking-tight">{mode.title}</span>
                  </div>
                  <span
                    className={`text-[9.5px] leading-tight ${
                      isSelected ? 'text-white/90' : 'text-neutral-500'
                    }`}
                  >
                    {mode.limit === 1
                      ? '1 time'
                      : mode.limit === 2
                      ? '2 times'
                      : 'Unlimited'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Send Action Row */}
        <div className="max-w-md mx-auto w-full flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={isSending}
            className="px-4 py-2.5 rounded-full text-xs font-medium text-neutral-400 hover:text-white transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleSendClick}
            disabled={isSending}
            className={`px-6 py-2.5 rounded-full font-bold text-xs flex items-center gap-2 transition-all active:scale-95 shadow-lg cursor-pointer ${
              viewLimit === 1
                ? 'bg-gradient-to-r from-[#D91A8E] to-[#C026D3] text-white hover:opacity-95'
                : viewLimit === 2
                ? 'bg-[#3797F0] text-white hover:bg-[#2884db]'
                : 'bg-gradient-to-r from-[#6366F1] to-[#8B5CF6] text-white hover:opacity-95'
            } disabled:opacity-50`}
          >
            {isSending ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Sending...</span>
              </>
            ) : (
              <>
                <span>
                  {viewLimit === 1
                    ? 'Send View Once'
                    : viewLimit === 2
                    ? 'Send (Allow Replay)'
                    : 'Send to Chat'}
                </span>
                <Send className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
