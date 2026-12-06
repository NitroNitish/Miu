import React, { useState, useEffect } from 'react';
import { Heart, Sparkles, X, Loader2 } from 'lucide-react';
import { ConversationSurprise } from '../../types';

interface MonthsarySurpriseModalProps {
  isOpen: boolean;
  surprise: ConversationSurprise | null;
  partnerName: string;
  isSubmitting?: boolean;
  onOpenSurprise: () => Promise<boolean>;
  onDismiss: () => Promise<void>;
}

export const MonthsarySurpriseModal: React.FC<MonthsarySurpriseModalProps> = ({
  isOpen,
  surprise,
  partnerName,
  isSubmitting = false,
  onOpenSurprise,
  onDismiss,
}) => {
  const [isClosing, setIsClosing] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsClosing(false);
    }
  }, [isOpen]);

  if (!isOpen || !surprise) return null;

  const handleOpen = async () => {
    if (isSubmitting || isClosing) return;
    setIsClosing(true);
    await new Promise((resolve) => setTimeout(resolve, 260));
    await onOpenSurprise();
  };

  const handleClose = async () => {
    if (isSubmitting || isClosing) return;
    setIsClosing(true);
    await new Promise((resolve) => setTimeout(resolve, 240));
    await onDismiss();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="monthsary-surprise-title"
      className={`fixed inset-0 z-[100] flex items-center justify-center p-5 select-none monthsary-heart-wallpaper ${
        isClosing ? 'animate-surprise-out' : 'animate-surprise-in'
      }`}
    >
      {/* Rich Velvet Vignette & Calm Floating Hearts */}
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[3px] overflow-hidden pointer-events-none">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[360px] h-[360px] rounded-full bg-[#6B1224]/30 blur-3xl" />
        <Heart
          className="absolute top-[16%] left-[14%] w-5 h-5 text-[#D88498] fill-[#6B1426] animate-monthsary-float"
          style={{ animationDelay: '0s' }}
        />
        <Heart
          className="absolute top-[22%] right-[16%] w-4 h-4 text-[#F2B6C4] fill-[#8A1B33] animate-monthsary-float"
          style={{ animationDelay: '1.8s' }}
        />
        <Heart
          className="absolute bottom-[18%] left-[20%] w-4 h-4 text-[#F2B6C4] fill-[#8A1B33] animate-monthsary-float"
          style={{ animationDelay: '3.1s' }}
        />
        <Heart
          className="absolute bottom-[15%] right-[15%] w-5 h-5 text-[#D88498] fill-[#6B1426] animate-monthsary-float"
          style={{ animationDelay: '0.9s' }}
        />
      </div>

      {/* Main Dark Velvet Burgundy Card */}
      <div
        className={`relative w-full max-w-[380px] rounded-[28px] bg-[#24050D]/95 border border-[#5D1829] shadow-[0_24px_70px_rgba(0,0,0,0.85)] p-2 z-10 ${
          isClosing ? 'animate-surprise-card-out' : 'animate-surprise-card-in'
        }`}
      >
        <div className="relative rounded-[22px] border border-[#47101E] bg-gradient-to-b from-[#2A0610] via-[#20040B] to-[#170207] px-6 py-7 flex flex-col items-center text-center overflow-hidden">
          {/* Subtle Close / Dismiss Button */}
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label="Dismiss surprise"
            title="Close"
            className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full flex items-center justify-center text-[#C48292] hover:text-[#FFF0F3] hover:bg-[#3E0D19] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Romantic Intertwined Hearts Artwork */}
          <div className="relative mb-5 mt-1 flex items-center justify-center">
            <div className="w-24 h-24 rounded-full bg-[#380A16] border border-[#6E1F32] flex items-center justify-center shadow-[inset_0_0_24px_rgba(0,0,0,0.5)]">
              <svg
                viewBox="0 0 96 96"
                className="w-16 h-16"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <circle
                  cx="48"
                  cy="48"
                  r="38"
                  stroke="#9E3952"
                  strokeWidth="1"
                  strokeDasharray="3 4"
                  opacity="0.7"
                />
                {/* Back blush heart */}
                <path
                  d="M54 31c-4.2 0-7.7 2.4-9.3 5.8C43.1 33.4 39.6 31 35.4 31 29.5 31 25 35.7 25 41.6c0 10.1 13.7 18.8 19.7 24.4 6-5.6 19.7-14.3 19.7-24.4C64.4 35.7 59.9 31 54 31z"
                  fill="#F3B8C8"
                  fillOpacity="0.88"
                  transform="translate(8, -2) rotate(8 48 48)"
                />
                {/* Front rich crimson burgundy heart */}
                <path
                  d="M48 34.5c-3.4-4-9.8-3.8-13.1.4-2.8 3.6-2.4 8.9 1.2 12.6L48 59.6l11.9-12.1c3.6-3.7 4-9 1.2-12.6-3.3-4.2-9.7-4.4-13.1-.4z"
                  fill="#8C1832"
                  stroke="#F7CFD9"
                  strokeOpacity="0.35"
                  strokeWidth="1"
                />
                <path
                  d="M39.5 39.5c-1.2 1.1-1.8 2.6-1.5 4.2"
                  stroke="#FFF3F5"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  opacity="0.85"
                />
                <circle cx="24" cy="30" r="1.8" fill="#F2B6C4" />
                <circle cx="72" cy="33" r="1.5" fill="#D86A85" />
                <circle cx="68" cy="66" r="1.8" fill="#F2B6C4" />
              </svg>
            </div>
            <span className="absolute -bottom-1.5 px-2.5 py-0.5 rounded-full bg-[#7A152C] border border-[#A6334D]/60 text-[#FFF2F4] text-[9.5px] font-semibold tracking-[0.14em] uppercase shadow-sm flex items-center gap-1">
              <Sparkles className="w-2.5 h-2.5 text-[#F6D6DE]" />
              <span>3 Months</span>
            </span>
          </div>

          {/* Serif Anniversary Heading */}
          <h2
            id="monthsary-surprise-title"
            style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
            className="text-[26px] sm:text-[28px] font-bold tracking-tight text-[#FFF2F4] leading-tight mt-1"
          >
            {surprise.title || 'Happy 3 Months of Us'}
          </h2>

          {/* Delicate Divider */}
          <div className="flex items-center justify-center gap-2 my-3 w-32">
            <div className="h-[1px] flex-1 bg-[#6E2235]" />
            <Heart className="w-3 h-3 text-[#E26D89] fill-[#E26D89]" />
            <div className="h-[1px] flex-1 bg-[#6E2235]" />
          </div>

          {/* Warm Romantic Note */}
          <p className="text-[13.5px] leading-relaxed text-[#E7BAC6] max-w-[290px]">
            {surprise.subtitle ||
              'Ninety days of little laughs, quiet moments, and choosing each other every single day.'}
          </p>

          <p className="mt-2.5 text-[11.5px] font-medium text-[#B87788] italic">
            A 24-hour romantic space just for you &amp; {partnerName}
          </p>

          {/* Primary Open Surprise Button */}
          <button
            type="button"
            onClick={handleOpen}
            disabled={isSubmitting || isClosing}
            className="mt-6 w-full py-3.5 px-5 rounded-2xl bg-[#841830] hover:bg-[#991F3B] active:scale-[0.98] border border-[#C9516D]/45 text-[#FFF5F7] font-semibold text-sm tracking-wide shadow-[0_10px_28px_rgba(132,24,48,0.45)] transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Opening...</span>
              </>
            ) : (
              <>
                <Heart className="w-4 h-4 fill-[#F9D0DA] text-[#F9D0DA]" />
                <span>Open Your Surprise</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default MonthsarySurpriseModal;
