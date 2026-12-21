import React, { useState, useRef, useEffect } from 'react';
import { ArrowLeft, Menu, Trash2, Sun, Moon, Shield, LogOut, Heart, Images, Phone, Video } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useChat } from '../../context/ChatContext';
import { useCall } from '../../context/CallContext';
import { useTheme } from '../../context/ThemeContext';

interface ChatHeaderProps {
  onSearchClick?: () => void;
  onExit?: () => void;
  onOpenPrivacySettings?: () => void;
  onOpenSharedMedia?: () => void;
  sharePresence?: boolean;
  shareLastSeen?: boolean;
  isMonthsaryTheme?: boolean;
  themeExpiresAt?: string | null;
}

export const ChatHeader: React.FC<ChatHeaderProps> = ({
  onExit,
  onOpenPrivacySettings,
  onOpenSharedMedia,
  sharePresence = true,
  shareLastSeen = true,
  isMonthsaryTheme = false,
  themeExpiresAt = null,
}) => {
  const navigate = useNavigate();
  const { partner, clearChat } = useChat();
  const { initiateCall, callStatus } = useCall();
  const { isDark, setThemeMode } = useTheme();
  const [showMenu, setShowMenu] = useState(false);
  const lastTapRef = useRef<number>(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
      }
    };
  }, []);

  // Single-tap header opens Shared Media Gallery; double-tap exits to AI Chatbot
  const handleHeaderTap = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input')) return;

    const now = Date.now();
    if (now - lastTapRef.current < 260) {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapRef.current = 0;
      if (onExit) {
        onExit();
      }
      return;
    }

    lastTapRef.current = now;
    if (onOpenSharedMedia) {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
      }
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        onOpenSharedMedia();
      }, 260);
    }
  };

  const handleBack = () => {
    if (onExit) {
      onExit();
    } else {
      navigate('/chat');
    }
  };

  const getStatusText = () => {
    if (!sharePresence && !shareLastSeen) {
      return 'Encrypted';
    }
    if (sharePresence && partner.status === 'online') {
      return 'Active now';
    }
    if (shareLastSeen && partner.lastActive) {
      return partner.lastActive;
    }
    return 'Offline';
  };

  const getExpiryHint = () => {
    if (!themeExpiresAt) return '24h celebration theme active';
    const msLeft = Date.parse(themeExpiresAt) - Date.now();
    if (isNaN(msLeft) || msLeft <= 0) return 'Ending soon';
    const hoursLeft = Math.floor(msLeft / (1000 * 60 * 60));
    const minsLeft = Math.floor((msLeft % (1000 * 60 * 60)) / (1000 * 60));
    return hoursLeft > 0 ? `${hoursLeft}h ${minsLeft}m left` : `${minsLeft}m left`;
  };

  return (
    <header
      onClick={handleHeaderTap}
      title="Double-tap to return to AI Chatbot"
      className={`shrink-0 w-full px-3.5 py-2.5 flex items-center justify-between select-none z-50 cursor-default transition-colors duration-300 border-b ${
        isMonthsaryTheme
          ? 'bg-[#170308]/92 backdrop-blur-md border-[#3F0E19]'
          : 'bg-[#000000] border-[#1A1A1A]'
      }`}
    >
      {/* Left: Discreet exit back button & Partner Info */}
      <div className="flex items-center gap-3 min-w-0">
        {/* Back arrow - returns directly to AI Chatbot */}
        <button
          onClick={handleBack}
          aria-label="Return to AI Chatbot"
          title="Return to AI Chatbot (Esc)"
          className={`hover:opacity-80 active:scale-95 transition-all cursor-pointer -ml-1 p-1 rounded-full ${
            isMonthsaryTheme ? 'text-[#FCECEF] hover:bg-[#330913]' : 'text-white'
          }`}
        >
          <ArrowLeft className="w-5.5 h-5.5 stroke-[2]" />
        </button>

        {/* Circular profile picture & contact info -> tap to open Shared Media Gallery */}
        <button
          type="button"
          onClick={() => onOpenSharedMedia?.()}
          aria-label="Open Shared Media Gallery"
          title="Tap to view Shared Media"
          className="flex items-center gap-3 min-w-0 text-left cursor-pointer hover:opacity-85 active:scale-[0.99] transition-all focus:outline-none"
        >
          <div className="relative group shrink-0">
            <div
              className={`w-[40px] h-[40px] rounded-full overflow-hidden border-2 transition-colors ${
                isMonthsaryTheme ? 'border-[#9E324B]' : 'border-neutral-800 border'
              }`}
            >
              <img
                src={partner.avatar}
                alt={partner.name}
                className="w-full h-full object-cover"
              />
            </div>
            {isMonthsaryTheme && !(sharePresence && partner.status === 'online') && (
              <span
                className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#7D192E] border border-[#170308] flex items-center justify-center shadow-xs"
                title="3 Months of Us"
              >
                <Heart className="w-2.5 h-2.5 text-[#F6D6DE] fill-[#F6D6DE]" />
              </span>
            )}
            {sharePresence && partner.status === 'online' && (
              <span
                className={`absolute bottom-0 right-0 w-3 h-3 bg-[#35B779] rounded-full ring-2 ${
                  isMonthsaryTheme ? 'ring-[#170308]' : 'ring-black'
                }`}
                title="Online"
              />
            )}
          </div>

          {/* Contact username & privacy-controlled status */}
          <div className="min-w-0 flex flex-col justify-center">
            <div className="flex items-center gap-1.5 min-w-0">
              <h2
                className={`text-[15.5px] font-semibold truncate leading-tight tracking-tight ${
                  isMonthsaryTheme ? 'text-[#FFF1F3]' : 'text-white'
                }`}
              >
                {partner.name}
              </h2>
              {isMonthsaryTheme && (
                <span
                  title={`Monthsary theme active (${getExpiryHint()})`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#3A0C18] border border-[#6E1F32] text-[#F7C6D2] text-[10px] font-semibold tracking-tight shrink-0"
                >
                  <Heart className="w-2.5 h-2.5 fill-[#E57391] text-[#E57391]" />
                  <span>3 Months</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <p
                className={`text-[12px] leading-tight truncate font-normal ${
                  isMonthsaryTheme ? 'text-[#C98C9B]' : 'text-[#737373]'
                }`}
              >
                {getStatusText()}
              </p>
              {onOpenSharedMedia && (
                <Images
                  className={`w-3 h-3 shrink-0 opacity-65 ${
                    isMonthsaryTheme ? 'text-[#D696A6]' : 'text-[#737373]'
                  }`}
                />
              )}
            </div>
          </div>
        </button>
      </div>

      {/* Right: Privacy Shield & Menu */}
      <div className={`relative flex items-center gap-0.5 sm:gap-1 ${isMonthsaryTheme ? 'text-[#FCECEF]' : 'text-white'}`}>
        {/* Quick Privacy Settings Pill Button */}
        {onOpenPrivacySettings && (
          <button
            type="button"
            onClick={onOpenPrivacySettings}
            title="Magic Layer Privacy & Lock"
            className={`p-1.5 rounded-full active:scale-95 transition-all cursor-pointer ${
              isMonthsaryTheme
                ? 'text-[#D696A6] hover:text-[#FFF1F3] hover:bg-[#330913]'
                : 'text-neutral-400 hover:text-[#B6A4DC] hover:bg-[#1A1A1A]'
            }`}
            aria-label="Privacy settings"
          >
            <Shield className="w-[19px] h-[19px] stroke-[1.8]" />
          </button>
        )}

        {/* Hamburger Menu */}
        <button
          onClick={() => setShowMenu(!showMenu)}
          aria-label="Menu"
          className={`p-1.5 rounded-full active:scale-95 transition-all cursor-pointer ${
            isMonthsaryTheme ? 'text-[#FCECEF] hover:bg-[#330913]' : 'text-white hover:bg-[#1A1A1A]'
          }`}
          title="Menu options"
        >
          <Menu className="w-[21px] h-[21px] stroke-[2]" />
        </button>

        {showMenu && (
          <>
            <div
              className="fixed inset-0 z-50"
              onClick={() => setShowMenu(false)}
            />
            <div
              className={`absolute right-0 top-11 w-56 rounded-2xl shadow-2xl py-2 z-50 animate-slide-up text-sm font-medium border ${
                isMonthsaryTheme
                  ? 'bg-[#21050C] border-[#541625] text-[#FBECEF]'
                  : 'bg-[#1A1A1A] border-[#2E2E2E] text-neutral-200'
              }`}
            >
              {isMonthsaryTheme && (
                <div className="px-4 py-2 mb-1 border-b border-[#44111E] flex items-center justify-between text-[11px] text-[#C98C9B]">
                  <span className="font-semibold text-[#F7C6D2] flex items-center gap-1">
                    <Heart className="w-3 h-3 fill-[#E57391] text-[#E57391]" />
                    3 Months of Us
                  </span>
                  <span>{getExpiryHint()}</span>
                </div>
              )}

              {/* Silent Voice & Video Call Actions */}
              <button
                type="button"
                disabled={callStatus !== 'idle'}
                onClick={() => {
                  setShowMenu(false);
                  void initiateCall('audio');
                }}
                className={`w-full flex items-center gap-3 px-4 py-2.5 transition-colors text-left cursor-pointer disabled:opacity-40 ${
                  isMonthsaryTheme ? 'text-[#FBECEF] hover:bg-[#330913]' : 'text-neutral-200 hover:bg-[#262626]'
                }`}
              >
                <Phone className={`w-4 h-4 ${isMonthsaryTheme ? 'text-[#E57391]' : 'text-emerald-400'}`} />
                <span>Voice Call</span>
              </button>

              <button
                type="button"
                disabled={callStatus !== 'idle'}
                onClick={() => {
                  setShowMenu(false);
                  void initiateCall('video');
                }}
                className={`w-full flex items-center gap-3 px-4 py-2.5 transition-colors text-left cursor-pointer disabled:opacity-40 ${
                  isMonthsaryTheme ? 'text-[#FBECEF] hover:bg-[#330913]' : 'text-neutral-200 hover:bg-[#262626]'
                }`}
              >
                <Video className={`w-4 h-4 ${isMonthsaryTheme ? 'text-[#E57391]' : 'text-sky-400'}`} />
                <span>Video Call</span>
              </button>

              <div className={`my-1 border-t ${isMonthsaryTheme ? 'border-[#44111E]' : 'border-[#2E2E2E]'}`} />

              {/* Instant Return to AI Chatbot */}
              <button
                onClick={() => {
                  setShowMenu(false);
                  if (onExit) onExit();
                }}
                className={`w-full flex items-center gap-3 px-4 py-2.5 transition-colors text-left cursor-pointer ${
                  isMonthsaryTheme ? 'text-[#FBECEF] hover:bg-[#330913]' : 'text-neutral-200 hover:bg-[#262626]'
                }`}
              >
                <LogOut className={`w-4 h-4 ${isMonthsaryTheme ? 'text-[#E57391]' : 'text-[#B6A4DC]'}`} />
                <span>Return to AI Chatbot (Esc)</span>
              </button>

              {/* Privacy Settings */}
              {onOpenPrivacySettings && (
                <button
                  onClick={() => {
                    setShowMenu(false);
                    onOpenPrivacySettings();
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 transition-colors text-left cursor-pointer ${
                    isMonthsaryTheme ? 'text-[#FBECEF] hover:bg-[#330913]' : 'text-neutral-200 hover:bg-[#262626]'
                  }`}
                >
                  <Shield className={`w-4 h-4 ${isMonthsaryTheme ? 'text-[#F2B6C4]' : 'text-emerald-400'}`} />
                  <span>Privacy & Lock Settings</span>
                </button>
              )}

              <button
                onClick={() => {
                  setShowMenu(false);
                  setThemeMode(isDark ? 'light' : 'dark');
                }}
                className={`w-full flex items-center gap-3 px-4 py-2.5 transition-colors text-left cursor-pointer ${
                  isMonthsaryTheme ? 'text-[#FBECEF] hover:bg-[#330913]' : 'text-neutral-200 hover:bg-[#262626]'
                }`}
              >
                {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-purple-400" />}
                <span>{isDark ? 'Switch to Light' : 'Switch to Dark'}</span>
              </button>

              <div className={`my-1.5 border-t ${isMonthsaryTheme ? 'border-[#44111E]' : 'border-[#2E2E2E]'}`} />

              <button
                onClick={() => {
                  setShowMenu(false);
                  if (window.confirm('Clear all messages in this conversation?')) {
                    clearChat();
                  }
                }}
                className={`w-full flex items-center gap-3 px-4 py-2.5 transition-colors text-left cursor-pointer ${
                  isMonthsaryTheme
                    ? 'text-[#F38BA3] hover:bg-[#3A0B16]'
                    : 'text-red-400 hover:bg-red-950/30'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                <span>Clear Chat</span>
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
};
