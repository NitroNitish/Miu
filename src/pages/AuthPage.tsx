import React, { useState, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { Sun, Moon, AlertCircle, User, Lock, Sparkles, Camera, Check } from 'lucide-react';
import { processProfilePicture } from '../utils/imageUtils';

export const AuthPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { isDark, setThemeMode } = useTheme();
  const { login, register, isConfigured } = useAuth();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberBrowser, setRememberBrowser] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const avatarPickerRef = useRef<HTMLInputElement>(null);

  const fromLocation = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
  const targetRoute = fromLocation && fromLocation !== '/login' ? fromLocation : '/chat';

  const handleAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { dataUrl } = await processProfilePicture(file, 256, 0.85);
      setAvatarPreview(dataUrl);
    } catch {
      // ignore
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setIsLoading(true);

    if (mode === 'login') {
      const res = await login(username, password, rememberBrowser);
      setIsLoading(false);
      if (res.success) {
        navigate(targetRoute, { replace: true });
      } else {
        setErrorMessage(res.error || 'Invalid username or password.');
      }
    } else {
      const res = await register(
        username,
        password,
        displayName.trim() || username.trim(),
        avatarPreview || undefined,
        rememberBrowser
      );
      setIsLoading(false);
      if (res.success) {
        navigate(targetRoute, { replace: true });
      } else {
        setErrorMessage(res.error || 'Registration failed.');
      }
    }
  };

  return (
    <div className="miu fixed inset-0 z-50 flex items-center justify-center bg-[#FAF9F7] dark:bg-[#343541] text-[#171717] dark:text-[#ECECF1] select-none animate-fade-in transition-colors duration-200">
      <div className="relative w-full max-w-[385px] h-full max-h-[812px] overflow-hidden bg-[#FAF9F7] dark:bg-[#343541] text-[#171717] dark:text-[#ECECF1] flex flex-col justify-between p-6">
        {/* Top Header with Theme Switcher */}
        <div className="w-full flex items-center justify-between pt-2 z-20">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium tracking-wider uppercase text-[#8E8EA0]">
              Private Session
            </span>
            {!isConfigured && (
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-[#EBA13A]/15 text-[#EBA13A] font-semibold border border-[#EBA13A]/30">
                Demo Mode
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setThemeMode(isDark ? 'light' : 'dark')}
            className="p-2 rounded-full text-neutral-600 hover:text-neutral-900 dark:text-[#C5C5D2] dark:hover:text-[#ECECF1] hover:bg-neutral-200/50 dark:hover:bg-[#444654] transition-colors cursor-pointer"
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        {/* Login / Register Content Section */}
        <div className="px-2 my-auto">
          <h1 className="text-[50px] font-bold tracking-[-2px] leading-none text-[#171717] dark:text-[#ECECF1]">
            miu<span className="text-[#10A37F] dark:text-[#36C9A7]">.</span>
          </h1>

          <div className="mt-8 flex items-center p-1 rounded-xl bg-neutral-200/60 dark:bg-[#202123] border border-neutral-300/40 dark:border-[#3E3F4B]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMessage(null);
              }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#444654] text-[#171717] dark:text-[#ECECF1] shadow-xs'
                  : 'text-[#8E8EA0] hover:text-[#171717] dark:hover:text-[#ECECF1]'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMessage(null);
              }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-[#444654] text-[#171717] dark:text-[#ECECF1] shadow-xs'
                  : 'text-[#8E8EA0] hover:text-[#171717] dark:hover:text-[#ECECF1]'
              }`}
            >
              Create account
            </button>
          </div>

          <h2 className="mt-6 text-[22px] font-semibold tracking-[-0.4px] text-[#171717] dark:text-[#ECECF1]">
            {mode === 'login' ? 'Welcome back' : 'Create your username'}
          </h2>

          <p className="mt-[4px] text-[13px] text-[#8E8EA0] dark:text-[#C5C5D2]">
            {mode === 'login'
              ? 'Sign in to access your private messages'
              : 'Private space for two. No email or phone needed.'}
          </p>

          {errorMessage && (
            <div className="mt-4 p-3 rounded-xl bg-[#D93A49]/10 border border-[#D93A49]/40 text-[#D93A49] text-xs flex items-center gap-2 animate-fade-in">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-3.5">
            {/* Avatar selector in register mode */}
            {mode === 'register' && (
              <div className="flex flex-col items-center justify-center gap-1.5 py-1 animate-fade-in">
                <div
                  onClick={() => avatarPickerRef.current?.click()}
                  className="relative w-16 h-16 rounded-full overflow-hidden border-2 border-dashed border-[#10A37F] dark:border-[#36C9A7] flex items-center justify-center cursor-pointer hover:opacity-90 transition-opacity bg-white/50 dark:bg-[#202123] group shadow-xs"
                >
                  {avatarPreview ? (
                    <img src={avatarPreview} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <div className="flex flex-col items-center justify-center text-[#8E8EA0] group-hover:text-[#36C9A7]">
                      <Camera className="w-5 h-5 mb-0.5" />
                      <span className="text-[9px] font-medium leading-none">Photo</span>
                    </div>
                  )}
                </div>
                <input
                  type="file"
                  ref={avatarPickerRef}
                  onChange={handleAvatarSelect}
                  accept="image/*"
                  className="hidden"
                />
              </div>
            )}

            {/* Username field (No email asked) */}
            <label className="flex items-center gap-[12px] h-[54px] px-[16px] bg-white dark:bg-[#444654] border border-[#EAE5DE] dark:border-[#3E3F4B] rounded-[16px] transition-colors focus-within:border-[#10A37F] dark:focus-within:border-[#36C9A7]">
              <span className="text-[#8E8EA0] text-sm font-semibold select-none">@</span>
              <input
                className="flex-1 bg-transparent outline-none text-[14px] text-[#171717] dark:text-[#ECECF1] placeholder-[#8E8EA0]"
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                placeholder="Username (e.g. alexander)"
                required
                autoCapitalize="none"
              />
            </label>

            {/* Display Name field in register mode */}
            {mode === 'register' && (
              <label className="flex items-center gap-[12px] h-[54px] px-[16px] bg-white dark:bg-[#444654] border border-[#EAE5DE] dark:border-[#3E3F4B] rounded-[16px] transition-colors focus-within:border-[#10A37F] dark:focus-within:border-[#36C9A7] animate-fade-in">
                <User className="w-4 h-4 text-[#8E8EA0] shrink-0" />
                <input
                  className="flex-1 bg-transparent outline-none text-[14px] text-[#171717] dark:text-[#ECECF1] placeholder-[#8E8EA0]"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Display name (e.g. Alexander)"
                />
              </label>
            )}

            {/* Password field */}
            <label className="flex items-center gap-[12px] h-[54px] px-[16px] bg-white dark:bg-[#444654] border border-[#EAE5DE] dark:border-[#3E3F4B] rounded-[16px] transition-colors focus-within:border-[#10A37F] dark:focus-within:border-[#36C9A7]">
              <Lock className="w-4 h-4 text-[#8E8EA0] shrink-0" />
              <input
                className="flex-1 bg-transparent outline-none text-[14px] text-[#171717] dark:text-[#ECECF1] placeholder-[#8E8EA0]"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                required
                minLength={6}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="text-[18px] leading-none text-[#8E8EA0] hover:text-[#171717] dark:hover:text-[#ECECF1] cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                <i className={`ph ${showPassword ? 'ph-eye' : 'ph-eye-slash'}`} />
              </button>
            </label>

            {/* Remember Browser Toggle */}
            <div className="flex items-center justify-between pt-1 px-1">
              <button
                type="button"
                onClick={() => setRememberBrowser(!rememberBrowser)}
                className="flex items-center gap-2 text-xs text-[#8E8EA0] dark:text-[#C5C5D2] hover:text-[#171717] dark:hover:text-[#ECECF1] transition-colors cursor-pointer select-none"
              >
                <span
                  className={`w-4 h-4 rounded-md flex items-center justify-center border transition-colors ${
                    rememberBrowser
                      ? 'bg-[#10A37F] border-[#10A37F] text-white'
                      : 'border-[#3E3F4B] bg-transparent'
                  }`}
                >
                  {rememberBrowser && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
                <span>Remember this browser</span>
              </button>
            </div>

            {/* Primary Submit Button */}
            <button
              type="submit"
              disabled={isLoading}
              className="mt-4 w-full h-[52px] rounded-[16px] bg-[#10A37F] hover:bg-[#36C9A7] active:scale-[0.99] text-white text-[15px] font-semibold transition-all cursor-pointer shadow-xs flex items-center justify-center gap-2"
            >
              {isLoading ? (
                mode === 'login' ? 'Signing in...' : 'Creating space...'
              ) : (
                <>
                  <span>{mode === 'login' ? 'Log in' : 'Create Account'}</span>
                  {mode === 'register' && <Sparkles className="w-4 h-4" />}
                </>
              )}
            </button>
          </form>
        </div>

        {/* Home Indicator Bar */}
        <div className="relative h-8 w-full flex items-center justify-center">
          <div className="w-[134px] h-[5px] rounded-full bg-[#171717] dark:bg-[#ECECF1]/40" />
        </div>
      </div>
    </div>
  );
};

export default AuthPage;
