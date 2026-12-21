import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { Shield, Sparkles, AlertCircle, ArrowRight, Sun, Moon, KeyRound, Copy, LogOut } from 'lucide-react';
import { extractInvitationSecret } from '../lib/supabase';

export const JoinPage: React.FC = () => {
  const { token: urlToken } = useParams<{ token?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, connection, validateInvitation, acceptInvitation, register, logout } = useAuth();
  const { isDark, setThemeMode } = useTheme();

  const queryToken = searchParams.get('token') || searchParams.get('code') || searchParams.get('join') || '';
  const rawParam = urlToken || queryToken || '';

  const [activeToken, setActiveToken] = useState<string>(extractInvitationSecret(rawParam));
  const [inputCode, setInputCode] = useState<string>('');
  const [isValidating, setIsValidating] = useState<boolean>(Boolean(rawParam));
  const [isValid, setIsValid] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [inviterName, setInviterName] = useState<string>('Your partner');
  const [inviterUsername, setInviterUsername] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);

  // Registration state if user doesn't have an account
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Validate token or code
  const runValidation = async (secret: string) => {
    const clean = extractInvitationSecret(secret);
    if (!clean) return;

    setIsValidating(true);
    setErrorMessage(null);
    setFormError(null);

    const res = await validateInvitation(clean);
    setIsValidating(false);

    if (res.valid) {
      setIsValid(true);
      setActiveToken(clean);
      if (res.creatorName) setInviterName(res.creatorName);
      if (res.creatorUsername) setInviterUsername(res.creatorUsername);
    } else {
      setIsValid(false);
      setErrorMessage(res.error || 'This invitation has expired or is invalid.');
    }
  };

  useEffect(() => {
    const clean = extractInvitationSecret(rawParam);
    if (clean) {
      runValidation(clean);
    } else {
      setIsValidating(false);
    }
  }, [rawParam]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const extracted = extractInvitationSecret(raw);
    if (extracted.length <= 8) {
      setInputCode(extracted.toUpperCase());
    } else {
      setInputCode(extracted);
    }
  };

  const handleManualCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = extractInvitationSecret(inputCode);
    if (!clean) return;
    await runValidation(clean);
  };

  const handleAcceptLoggedIn = async () => {
    if (!activeToken) return;
    setIsSubmitting(true);
    setFormError(null);

    const res = await acceptInvitation(activeToken);
    setIsSubmitting(false);

    if (res.success) {
      navigate('/chat');
    } else {
      setFormError(res.error || 'Failed to accept invitation.');
    }
  };

  const handleRegisterAndAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeToken) return;

    if (!username.trim() || !password) {
      setFormError('Please enter both a username and password.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    // 1. Register account
    const regRes = await register(
      username.trim(),
      password,
      displayName.trim() || username.trim()
    );

    if (!regRes.success) {
      setIsSubmitting(false);
      setFormError(regRes.error || 'Could not create account.');
      return;
    }

    // 2. Accept invitation atomically
    const acceptRes = await acceptInvitation(activeToken);
    setIsSubmitting(false);

    if (acceptRes.success) {
      navigate('/chat');
    } else {
      setFormError(acceptRes.error || 'Account created, but could not link connection.');
    }
  };

  const isCreatorOfInvitation = Boolean(
    user &&
    inviterUsername &&
    user.username.toLowerCase() === inviterUsername.toLowerCase()
  );

  const hasActiveConnection = Boolean(connection && connection.status === 'accepted');

  const handleCopyInviteLink = () => {
    const url = window.location.href;
    navigator.clipboard?.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  return (
    <div className="miu min-h-screen flex items-center justify-center bg-[#FAF9F7] dark:bg-[#343541] text-[#171717] dark:text-[#ECECF1] p-4 transition-colors select-none">
      <div className="w-full max-w-[420px] bg-white dark:bg-[#202123] border border-[#EAE5DE] dark:border-[#3E3F4B] rounded-[24px] p-6 sm:p-8 shadow-xl flex flex-col relative overflow-hidden animate-fade-in">
        {/* Top Header */}
        <div className="flex items-center justify-between pb-6 border-b border-[#EEEEEC] dark:border-[#3E3F4B]">
          <div className="flex items-baseline gap-1">
            <h1 className="text-[28px] font-bold tracking-tight text-[#171717] dark:text-[#ECECF1]">
              miu<span className="text-[#10A37F] dark:text-[#36C9A7]">.</span>
            </h1>
            <span className="text-[11px] text-[#8E8EA0] uppercase tracking-wider font-semibold">
              Invitation
            </span>
          </div>

          <button
            type="button"
            onClick={() => setThemeMode(isDark ? 'light' : 'dark')}
            className="p-2 rounded-full text-neutral-600 dark:text-[#C5C5D2] hover:bg-neutral-100 dark:hover:bg-[#444654] transition-colors cursor-pointer"
            aria-label="Toggle theme"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        {/* Content Body */}
        {isValidating ? (
          <div className="py-16 flex flex-col items-center justify-center text-center space-y-3">
            <div className="w-10 h-10 rounded-full border-2 border-[#36C9A7] border-t-transparent animate-spin" />
            <p className="text-sm text-[#8E8EA0] dark:text-[#C5C5D2]">
              Verifying private invitation link...
            </p>
          </div>
        ) : !isValid ? (
          /* Enter Code or Error Screen */
          <div className="py-8 flex flex-col items-center text-center space-y-4">
            <div className="w-14 h-14 rounded-full bg-[#10A37F]/15 text-[#36C9A7] flex items-center justify-center">
              <KeyRound className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold text-[#171717] dark:text-[#ECECF1]">
              {errorMessage ? 'Invitation Unavailable' : 'Private Invitation'}
            </h2>
            <p className="text-xs text-[#8E8EA0] dark:text-[#C5C5D2] max-w-xs leading-relaxed">
              {errorMessage || 'Enter the 6-character code or full invitation link from your partner.'}
            </p>

            <form onSubmit={handleManualCodeSubmit} className="w-full space-y-3 pt-2">
              <input
                type="text"
                placeholder="Code or Link (e.g. 7K9XY2)"
                value={inputCode}
                onChange={handleInputChange}
                className="w-full h-11 px-3.5 rounded-xl bg-[#FAF9F7] dark:bg-[#444654] border border-[#EAE5DE] dark:border-[#3E3F4B] text-sm text-center font-mono tracking-widest text-[#171717] dark:text-[#ECECF1] outline-none focus:border-[#36C9A7]"
                required
              />
              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-[#10A37F] hover:bg-[#36C9A7] text-white font-semibold text-xs active:scale-[0.99] transition-all cursor-pointer shadow-xs"
              >
                Validate Invitation
              </button>
            </form>

            <button
              onClick={() => navigate('/login')}
              className="text-xs text-[#8E8EA0] hover:underline pt-2 cursor-pointer"
            >
              Back to Login
            </button>
          </div>
        ) : (
          /* Valid Invitation Screen */
          <div className="py-6 flex flex-col space-y-6">
            <div className="flex flex-col items-center text-center space-y-2">
              <div className="w-14 h-14 rounded-full bg-[#10A37F]/15 text-[#36C9A7] flex items-center justify-center mb-1">
                <Sparkles className="w-7 h-7" />
              </div>
              <h2 className="text-2xl font-bold text-[#171717] dark:text-[#ECECF1] tracking-tight">
                You've been invited to Miu.
              </h2>
              <p className="text-sm text-[#8E8EA0] dark:text-[#C5C5D2]">
                A private, encrypted space for two.
              </p>

              <div className="mt-2 px-3.5 py-1.5 rounded-full bg-[#F3F2F0] dark:bg-[#444654] border border-[#EEEEEC] dark:border-[#3E3F4B] text-xs font-medium text-[#171717] dark:text-[#ECECF1] flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-[#21A366]" />
                <span>
                  Invited by <strong className="font-semibold">{inviterName}</strong>{' '}
                  {inviterUsername && `(@${inviterUsername})`}
                </span>
              </div>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-[#D93A49]/15 border border-[#D93A49]/40 text-[#D93A49] text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {isCreatorOfInvitation ? (
              /* Case A: User is the creator testing their own link in the same browser */
              <div className="p-4 rounded-2xl bg-[#EBA13A]/10 border border-[#EBA13A]/35 text-center space-y-3">
                <div className="w-9 h-9 mx-auto rounded-full bg-[#EBA13A]/15 text-[#EBA13A] flex items-center justify-center">
                  <Shield className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#ECECF1]">
                    You created this invitation link
                  </p>
                  <p className="text-[11px] text-[#C5C5D2] mt-1 leading-relaxed">
                    This link is for your partner. Open this page in an Incognito / private browsing window or share it directly with them.
                  </p>
                </div>
                <div className="pt-1 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={handleCopyInviteLink}
                    className="w-full h-10 rounded-xl bg-[#EBA13A] text-[#202123] text-xs font-semibold hover:opacity-90 active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedLink ? 'Link Copied!' : 'Copy Link for Partner'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await logout();
                    }}
                    className="w-full h-10 rounded-xl border border-[#EBA13A]/40 text-[#EBA13A] text-xs font-medium hover:bg-[#EBA13A]/10 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Log Out to Join as Partner</span>
                  </button>
                </div>
              </div>
            ) : hasActiveConnection ? (
              /* Case B: User already has an active connection */
              <div className="p-4 rounded-2xl bg-[#3A8BCD]/10 border border-[#3A8BCD]/35 text-center space-y-2">
                <p className="text-xs font-semibold text-[#3A8BCD]">
                  Already Connected
                </p>
                <p className="text-[11px] text-[#C5C5D2] leading-relaxed">
                  You already have an active private connection on Miu. Miu is designed exclusively for two.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/chat')}
                  className="mt-2 w-full h-11 rounded-xl bg-[#10A37F] hover:bg-[#36C9A7] text-white text-xs font-semibold active:scale-95 transition-all cursor-pointer"
                >
                  Return to Chat
                </button>
              </div>
            ) : user ? (
              /* Case C: Already logged in as partner: simple Accept button */
              <div className="space-y-3 pt-2">
                <p className="text-xs text-center text-[#8E8EA0] dark:text-[#C5C5D2]">
                  Logged in as <strong className="text-[#171717] dark:text-[#ECECF1]">@{user.username}</strong>
                </p>
                <button
                  onClick={handleAcceptLoggedIn}
                  disabled={isSubmitting}
                  className="w-full h-12 rounded-xl bg-[#10A37F] hover:bg-[#36C9A7] text-white font-semibold text-sm active:scale-[0.99] transition-all cursor-pointer flex items-center justify-center gap-2 shadow-xs"
                >
                  {isSubmitting ? (
                    'Connecting...'
                  ) : (
                    <>
                      <span>Accept & Establish Connection</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            ) : (
              /* Case D: Not logged in: Quick username + password form */
              <form onSubmit={handleRegisterAndAccept} className="space-y-3.5 pt-2">
                <div>
                  <label className="block text-xs font-semibold text-[#8E8EA0] uppercase tracking-wider mb-1">
                    Your Username
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                    placeholder="e.g. elena"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#FAF9F7] dark:bg-[#444654] border border-[#EAE5DE] dark:border-[#3E3F4B] text-sm text-[#171717] dark:text-[#ECECF1] outline-none focus:border-[#36C9A7]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#8E8EA0] uppercase tracking-wider mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Elena"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#FAF9F7] dark:bg-[#444654] border border-[#EAE5DE] dark:border-[#3E3F4B] text-sm text-[#171717] dark:text-[#ECECF1] outline-none focus:border-[#36C9A7]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#8E8EA0] uppercase tracking-wider mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#FAF9F7] dark:bg-[#444654] border border-[#EAE5DE] dark:border-[#3E3F4B] text-sm text-[#171717] dark:text-[#ECECF1] outline-none focus:border-[#36C9A7]"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full h-12 mt-2 rounded-xl bg-[#10A37F] hover:bg-[#36C9A7] text-white font-semibold text-sm active:scale-[0.99] transition-all cursor-pointer flex items-center justify-center gap-2 shadow-sm"
                >
                  {isSubmitting ? (
                    'Creating space...'
                  ) : (
                    <>
                      <span>Accept Invitation & Connect</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default JoinPage;
