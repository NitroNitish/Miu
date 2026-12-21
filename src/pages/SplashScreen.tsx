import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { Sun, Moon } from 'lucide-react';

interface SplashScreenProps {
  onFinish?: () => void;
  autoRedirect?: boolean;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  onFinish,
  autoRedirect = true,
}) => {
  const navigate = useNavigate();
  const { isDark, setThemeMode } = useTheme();
  const { user, isLoading } = useAuth();

  useEffect(() => {
    // Check if URL has invite parameters (e.g. from redirect or query string)
    const params = new URLSearchParams(window.location.search);
    const inviteParam = params.get('join') || params.get('token') || params.get('code');
    if (inviteParam) {
      navigate(`/join/${encodeURIComponent(inviteParam)}`, { replace: true });
      return;
    }

    if (!autoRedirect || isLoading) return;
    const timer = setTimeout(() => {
      if (onFinish) {
        onFinish();
      } else {
        // If user is authenticated (known browser), open Miu chatbot directly; otherwise Auth page first
        if (user) {
          navigate('/chat', { replace: true });
        } else {
          navigate('/login', { replace: true });
        }
      }
    }, 1200);

    return () => clearTimeout(timer);
  }, [autoRedirect, navigate, onFinish, user, isLoading]);

  const handleSkip = () => {
    if (isLoading) return;
    if (onFinish) {
      onFinish();
    } else {
      if (user) {
        navigate('/chat', { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
    }
  };

  return (
    <div
      onClick={handleSkip}
      className="miu fixed inset-0 z-50 flex items-center justify-center bg-[#FAF9F7] dark:bg-[#343541] text-[#171717] dark:text-[#ECECF1] select-none cursor-pointer transition-colors duration-200"
    >
      <div className="relative w-full max-w-[375px] h-full max-h-[812px] bg-[#FAF9F7] dark:bg-[#343541] overflow-hidden flex flex-col justify-between p-6">
        {/* Top subtle theme toggle button */}
        <div className="w-full flex justify-end pt-2 z-20">
          <button
            onClick={(e) => {
              e.stopPropagation();
              setThemeMode(isDark ? 'light' : 'dark');
            }}
            className="p-2 rounded-full text-neutral-500 hover:text-neutral-800 dark:text-[#8E8EA0] dark:hover:text-[#ECECF1] transition-colors cursor-pointer"
            aria-label="Toggle theme"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        {/* Logo Centering Wrapper */}
        <div className="absolute inset-0 flex items-center justify-center pb-[30px] pointer-events-none">
          <h1 className="text-[58px] font-bold tracking-[-2.5px] leading-none select-none text-[#171717] dark:text-[#ECECF1]">
            miu<span className="text-[#10A37F] dark:text-[#36C9A7]">.</span>
          </h1>
        </div>

        {/* Tagline Text */}
        <p className="absolute left-0 right-0 bottom-[112px] text-center text-[13px] text-[#8E8EA0] dark:text-[#C5C5D2]">
          AI Assistant & Workspace
        </p>

        {/* Home Indicator Bar */}
        <div className="absolute bottom-[9px] left-1/2 -translate-x-1/2 w-[134px] h-[5px] rounded-full bg-[#171717] dark:bg-[#ECECF1]/40" />
      </div>
    </div>
  );
};
