import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  supabase,
  isSupabaseConfigured,
  normalizeUsername,
  usernameToSyntheticEmail,
  hashToken,
  generateInvitationSecret,
  extractInvitationSecret,
  resolveLookupSecret,
} from '../lib/supabase';
import { Profile, Connection, PartnerProfile } from '../types';
import { initialPartnerProfile, initialUserProfile } from '../data/mockData';
import { processProfilePicture } from '../utils/imageUtils';

const KNOWN_BROWSER_KEY = 'miu_known_browser';
const SESSION_ACTIVE_KEY = 'miu_session_active';

const isBrowserRecognizedForUser = (userId?: string | null): boolean => {
  if (!userId) return false;
  try {
    const activeTabUserId = sessionStorage.getItem(SESSION_ACTIVE_KEY);
    if (activeTabUserId === userId) return true;

    const raw = localStorage.getItem(KNOWN_BROWSER_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return parsed?.userId === userId;
  } catch {
    return false;
  }
};

const hasPersistentKnownBrowser = (userId?: string | null): boolean => {
  if (!userId) return false;
  try {
    const raw = localStorage.getItem(KNOWN_BROWSER_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return parsed?.userId === userId;
  } catch {
    return false;
  }
};

interface AuthContextType {
  user: Profile | null;
  connection: Connection | null;
  partner: PartnerProfile;
  isLoading: boolean;
  isConfigured: boolean;
  isKnownBrowser: boolean;
  login: (
    username: string,
    password: string,
    rememberBrowser?: boolean
  ) => Promise<{ success: boolean; error?: string }>;
  register: (
    username: string,
    password: string,
    displayName: string,
    avatarUrl?: string,
    rememberBrowser?: boolean
  ) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  createInvitation: () => Promise<{
    success: boolean;
    token?: string;
    shortCode?: string;
    link?: string;
    error?: string;
  }>;
  validateInvitation: (
    token: string
  ) => Promise<{ valid: boolean; creatorName?: string; creatorUsername?: string; error?: string }>;
  acceptInvitation: (
    token: string
  ) => Promise<{ success: boolean; connectionId?: string; error?: string }>;
  disconnectConnection: () => Promise<{ success: boolean; error?: string }>;
  refreshConnection: () => Promise<void>;
  updatePartnerStatus: (status: 'online' | 'offline', lastActive?: string) => void;
  uploadAvatar: (file: File | Blob) => Promise<{ success: boolean; url?: string; error?: string }>;
  updateProfile: (updates: {
    displayName?: string;
    bio?: string;
    avatarUrl?: string;
  }) => Promise<{ success: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<Profile | null>(() => {
    const saved = localStorage.getItem('miu_auth_user');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (
          parsed.id === 'user-demo-1' ||
          parsed.username === 'alexander' ||
          !isBrowserRecognizedForUser(parsed.id)
        ) {
          localStorage.removeItem('miu_auth_user');
          localStorage.removeItem('miu_connection');
          return null;
        }
        return parsed;
      } catch {
        return null;
      }
    }
    return null;
  });

  const [connection, setConnection] = useState<Connection | null>(() => {
    const saved = localStorage.getItem('miu_connection');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.id === 'mock-conn-1' || parsed.id === 'conn-demo-new') {
          localStorage.removeItem('miu_connection');
          return null;
        }
        return parsed;
      } catch {
        return null;
      }
    }
    return null;
  });

  const [partner, setPartner] = useState<PartnerProfile>(initialPartnerProfile);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isKnownBrowser, setIsKnownBrowser] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('miu_auth_user');
      if (!saved) return false;
      const parsed = JSON.parse(saved);
      return hasPersistentKnownBrowser(parsed?.id);
    } catch {
      return false;
    }
  });

  const isAuthActionRef = useRef<boolean>(false);
  const pendingRememberRef = useRef<boolean>(true);

  const recordBrowserTrust = useCallback((profile: Profile, rememberBrowser: boolean) => {
    try {
      sessionStorage.setItem(SESSION_ACTIVE_KEY, profile.id);
      if (rememberBrowser) {
        localStorage.setItem(
          KNOWN_BROWSER_KEY,
          JSON.stringify({
            userId: profile.id,
            username: profile.username,
            trustedAt: new Date().toISOString(),
          })
        );
        setIsKnownBrowser(true);
      } else {
        localStorage.removeItem(KNOWN_BROWSER_KEY);
        setIsKnownBrowser(false);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const clearBrowserAuthState = useCallback(() => {
    setUser(null);
    setConnection(null);
    setPartner(initialPartnerProfile);
    setIsKnownBrowser(false);
    try {
      localStorage.removeItem('miu_auth_user');
      localStorage.removeItem('miu_connection');
      localStorage.removeItem(KNOWN_BROWSER_KEY);
      sessionStorage.removeItem(SESSION_ACTIVE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Helper to construct PartnerProfile from DB Profile
  const buildPartnerProfile = useCallback((dbPartner: Partial<Profile>): PartnerProfile => {
    return {
      id: dbPartner.id || 'partner-1',
      name: dbPartner.display_name || dbPartner.username || 'Partner',
      handle: dbPartner.username ? `@${dbPartner.username}` : '@partner',
      avatar:
        dbPartner.avatar_url ||
        'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80',
      status: 'offline',
      lastActive: 'Offline',
      bio: dbPartner.bio || 'Private by design.',
      relationshipDate: 'Connected on Miu',
      timezone: 'GMT+2 (Vienna)',
    };
  }, []);

  const updatePartnerStatus = useCallback((status: 'online' | 'offline', lastActive?: string) => {
    setPartner((prev) => {
      const newLastActive =
        lastActive ||
        (status === 'online'
          ? 'Active now'
          : prev.status === 'online'
            ? 'Offline'
            : prev.lastActive || 'Offline');
      if (prev.status === status && prev.lastActive === newLastActive) return prev;
      return {
        ...prev,
        status,
        lastActive: newLastActive,
      };
    });
  }, []);

  // Fetch connection & partner for the given user ID
  const fetchConnection = useCallback(
    async (userId: string) => {
      if (!isSupabaseConfigured) {
        setConnection(null);
        setPartner(initialPartnerProfile);
        localStorage.removeItem('miu_connection');
        return;
      }

      try {
        const { data: connData, error: connError } = await supabase
          .from('connections')
          .select('*')
          .or(`user_one_id.eq.${userId},user_two_id.eq.${userId}`)
          .eq('status', 'accepted')
          .maybeSingle();

        if (connError || !connData) {
          setConnection(null);
          localStorage.removeItem('miu_connection');
          return;
        }

        const partnerId =
          connData.user_one_id === userId ? connData.user_two_id : connData.user_one_id;

        // Fetch partner profile & conversation id
        const [{ data: partnerData }, { data: convData }] = await Promise.all([
          supabase.from('profiles').select('*').eq('id', partnerId).maybeSingle(),
          supabase.from('conversations').select('id').eq('connection_id', connData.id).maybeSingle(),
        ]);

        const fullConnection: Connection = {
          ...connData,
          conversation_id: convData?.id,
          partner: partnerData || undefined,
        };

        setConnection(fullConnection);
        localStorage.setItem('miu_connection', JSON.stringify(fullConnection));

        if (partnerData) {
          setPartner(buildPartnerProfile(partnerData));
        }
      } catch (err) {
        console.error('Error fetching connection:', err);
      }
    },
    [buildPartnerProfile]
  );

  // Initialize auth session on load
  useEffect(() => {
    const initAuth = async () => {
      setIsLoading(true);

      if (!isSupabaseConfigured) {
        if (user && isBrowserRecognizedForUser(user.id)) {
          try {
            sessionStorage.setItem(SESSION_ACTIVE_KEY, user.id);
          } catch {}
          setIsKnownBrowser(hasPersistentKnownBrowser(user.id));
        } else {
          clearBrowserAuthState();
        }
        setIsLoading(false);
        return;
      }

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (session?.user) {
          // Only bypass login if this browser is recognized (known browser or active tab session)
          if (!isBrowserRecognizedForUser(session.user.id)) {
            await supabase.auth.signOut();
            clearBrowserAuthState();
            return;
          }

          const { data: profile } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', session.user.id)
            .maybeSingle();

          if (profile) {
            try {
              sessionStorage.setItem(SESSION_ACTIVE_KEY, profile.id);
            } catch {}
            setUser(profile);
            setIsKnownBrowser(hasPersistentKnownBrowser(profile.id));
            localStorage.setItem('miu_auth_user', JSON.stringify(profile));
            await fetchConnection(profile.id);
          } else {
            clearBrowserAuthState();
          }
        } else {
          clearBrowserAuthState();
        }
      } catch (err) {
        console.error('Session init error:', err);
        clearBrowserAuthState();
      } finally {
        setIsLoading(false);
      }
    };

    initAuth();

    // Listen to Supabase auth changes
    if (isSupabaseConfigured) {
      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange(async (event, session) => {
        if (session?.user) {
          const allowed =
            isAuthActionRef.current ||
            (event !== 'INITIAL_SESSION' && isBrowserRecognizedForUser(session.user.id)) ||
            isBrowserRecognizedForUser(session.user.id);

          if (!allowed) {
            return;
          }

          const { data: profile } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', session.user.id)
            .maybeSingle();

          if (profile) {
            if (isAuthActionRef.current) {
              recordBrowserTrust(profile, pendingRememberRef.current);
            }
            setUser(profile);
            localStorage.setItem('miu_auth_user', JSON.stringify(profile));
            fetchConnection(profile.id);
          }
        } else if (event === 'SIGNED_OUT') {
          clearBrowserAuthState();
        }
      });

      return () => {
        subscription.unsubscribe();
      };
    }
  }, [fetchConnection, clearBrowserAuthState, recordBrowserTrust]);

  // Keep connection in sync on window focus and via realtime channel
  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured) return;

    const onFocus = () => {
      fetchConnection(user.id);
    };
    window.addEventListener('focus', onFocus);

    const channel = supabase
      .channel(`user_connections_${user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'connections',
        },
        () => {
          fetchConnection(user.id);
        }
      )
      .subscribe();

    return () => {
      window.removeEventListener('focus', onFocus);
      supabase.removeChannel(channel);
    };
  }, [user?.id, fetchConnection]);

  // LOGIN (Username + Password)
  const login = async (
    username: string,
    password: string,
    rememberBrowser = true
  ): Promise<{ success: boolean; error?: string }> => {
    const cleanUsername = username.trim();
    if (!cleanUsername || !password) {
      return { success: false, error: 'Please enter both username and password.' };
    }

    if (!isSupabaseConfigured) {
      // Local demo mode
      const demoUser: Profile = {
        id: `user-${normalizeUsername(cleanUsername)}`,
        username: cleanUsername,
        normalized_username: normalizeUsername(cleanUsername),
        display_name: cleanUsername,
        avatar_url: initialUserProfile.avatar,
        bio: 'Private by design.',
      };
      recordBrowserTrust(demoUser, rememberBrowser);
      setUser(demoUser);
      localStorage.setItem('miu_auth_user', JSON.stringify(demoUser));
      fetchConnection(demoUser.id);
      return { success: true };
    }

    isAuthActionRef.current = true;
    pendingRememberRef.current = rememberBrowser;

    try {
      const syntheticEmail = usernameToSyntheticEmail(cleanUsername);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: syntheticEmail,
        password,
      });

      if (error || !data.user) {
        if (error?.message?.toLowerCase().includes('not confirmed')) {
          return {
            success: false,
            error:
              "Account unconfirmed. In Supabase Dashboard → Authentication → Providers → Email, turn OFF 'Confirm email'.",
          };
        }
        return { success: false, error: error?.message || 'Incorrect username or password.' };
      }

      const { data: profile, error: profileErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', data.user.id)
        .maybeSingle();

      if (profileErr || !profile) {
        return { success: false, error: 'Could not load profile for this account.' };
      }

      recordBrowserTrust(profile, rememberBrowser);
      setUser(profile);
      localStorage.setItem('miu_auth_user', JSON.stringify(profile));
      await fetchConnection(profile.id);

      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Login failed';
      return { success: false, error: msg };
    } finally {
      isAuthActionRef.current = false;
    }
  };

  // REGISTER (Username, Password, Display Name)
  const register = async (
    username: string,
    password: string,
    displayName: string,
    avatarUrl?: string,
    rememberBrowser = true
  ): Promise<{ success: boolean; error?: string }> => {
    const cleanUsername = username.trim();
    const normalized = normalizeUsername(cleanUsername);

    if (normalized.length < 3 || normalized.length > 20) {
      return { success: false, error: 'Username must be between 3 and 20 characters.' };
    }
    if (!/^[a-z0-9_]+$/.test(normalized)) {
      return { success: false, error: 'Usernames can only contain letters, numbers, and underscores.' };
    }
    if (password.length < 6) {
      return { success: false, error: 'Password must be at least 6 characters.' };
    }

    if (!isSupabaseConfigured) {
      // Local demo registration
      const demoUser: Profile = {
        id: `user-${normalized}`,
        username: cleanUsername,
        normalized_username: normalized,
        display_name: displayName.trim() || cleanUsername,
        avatar_url: avatarUrl || initialUserProfile.avatar,
        bio: 'Private by design.',
      };
      recordBrowserTrust(demoUser, rememberBrowser);
      setUser(demoUser);
      localStorage.setItem('miu_auth_user', JSON.stringify(demoUser));
      fetchConnection(demoUser.id);
      return { success: true };
    }

    isAuthActionRef.current = true;
    pendingRememberRef.current = rememberBrowser;

    try {
      // 1. Check if username is already taken
      const { data: existingUser } = await supabase
        .from('profiles')
        .select('id')
        .eq('normalized_username', normalized)
        .maybeSingle();

      if (existingUser) {
        return { success: false, error: 'This username is already taken. Please choose another.' };
      }

      // 2. Try direct RPC registration (bypasses GoTrue email limits and auto-confirms user)
      const { data: rpcData, error: rpcErr } = await supabase.rpc('register_username_account', {
        p_username: cleanUsername,
        p_password: password,
        p_display_name: displayName.trim() || cleanUsername,
      });

      if (!rpcErr && rpcData?.success) {
        // Automatically sign in now that user is in auth.users
        const loginRes = await login(cleanUsername, password, rememberBrowser);
        if (loginRes.success && avatarUrl) {
          await supabase
            .from('profiles')
            .update({ avatar_url: avatarUrl })
            .eq('normalized_username', normalized);
          setUser((prev) => {
            if (!prev) return prev;
            const updated = { ...prev, avatar_url: avatarUrl };
            localStorage.setItem('miu_auth_user', JSON.stringify(updated));
            return updated;
          });
        }
        return loginRes;
      }

      // 3. Fallback: Standard Supabase Auth SignUp if RPC is not yet in database
      const syntheticEmail = usernameToSyntheticEmail(cleanUsername);
      const { data: authData, error: authErr } = await supabase.auth.signUp({
        email: syntheticEmail,
        password,
        options: {
          data: {
            username: cleanUsername,
            display_name: displayName.trim() || cleanUsername,
          },
        },
      });

      if (authErr || !authData.user) {
        if (authErr?.message?.toLowerCase().includes('rate limit')) {
          return {
            success: false,
            error:
              "Email rate limit reached: In Supabase Dashboard → Authentication → Providers → Email, please turn OFF 'Confirm email', or run the latest SQL update.",
          };
        }
        return { success: false, error: authErr?.message || 'Registration failed.' };
      }

      // 4. Insert profile record
      const newProfile: Profile = {
        id: authData.user.id,
        username: cleanUsername,
        normalized_username: normalized,
        display_name: displayName.trim() || cleanUsername,
        avatar_url: avatarUrl || undefined,
        bio: 'Private by design.',
      };

      const { error: insertErr } = await supabase.from('profiles').insert([newProfile]);
      if (insertErr) {
        console.error('Profile insertion error:', insertErr);
      }

      recordBrowserTrust(newProfile, rememberBrowser);
      setUser(newProfile);
      localStorage.setItem('miu_auth_user', JSON.stringify(newProfile));

      // Sign in to establish active session
      await login(cleanUsername, password, rememberBrowser);

      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Registration failed';
      return { success: false, error: msg };
    } finally {
      isAuthActionRef.current = false;
    }
  };

  // LOGOUT
  const logout = async () => {
    if (isSupabaseConfigured) {
      await supabase.auth.signOut();
    }
    clearBrowserAuthState();
    // Clear temporary local chat cache
    localStorage.removeItem('miu_messages');
  };

  // CREATE INVITATION
  const createInvitation = async () => {
    let currentUserId = user?.id;
    if (isSupabaseConfigured && !currentUserId) {
      const { data: sessionData } = await supabase.auth.getSession();
      currentUserId = sessionData.session?.user?.id;
    }

    if (!currentUserId && !user) {
      return { success: false, error: 'You must be logged in to create an invitation.' };
    }

    if (!isSupabaseConfigured) {
      // Mock invitation generator
      const mockToken = `demo_token_${Date.now()}`;
      const mockCode = 'MIU999';
      return {
        success: true,
        token: mockToken,
        shortCode: mockCode,
        link: `${window.location.origin}/join/${mockToken}`,
      };
    }

    try {
      const { token, shortCode, tokenHash } = await generateInvitationSecret();

      const { data, error } = await supabase.rpc('create_invitation', {
        p_token_hash: tokenHash,
        p_short_code: shortCode,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      return {
        success: true,
        token,
        shortCode,
        link: `${window.location.origin}/join/${token}`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not generate invitation';
      return { success: false, error: msg };
    }
  };

  // VALIDATE INVITATION
  const validateInvitation = async (tokenOrCode: string) => {
    const rawSecret = extractInvitationSecret(tokenOrCode);
    if (!rawSecret) return { valid: false, error: 'No invitation link or code provided.' };

    if (!isSupabaseConfigured) {
      return {
        valid: true,
        creatorName: 'Alexander',
        creatorUsername: 'alexander',
        shortCode: 'DEMO99',
      };
    }

    try {
      const lookupSecret = await resolveLookupSecret(rawSecret);
      const { data, error } = await supabase.rpc('validate_invitation', {
        p_token_hash: lookupSecret,
      });

      if (error || !data || !data.valid) {
        return { valid: false, error: data?.error || error?.message || 'Invalid or expired invitation.' };
      }

      return {
        valid: true,
        creatorName: data.creator_name,
        creatorUsername: data.creator_username,
        shortCode: data.short_code,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Validation failed';
      return { valid: false, error: msg };
    }
  };

  // ACCEPT INVITATION (Atomic Pairing)
  const acceptInvitation = async (tokenOrCode: string) => {
    let currentUserId = user?.id;
    if (isSupabaseConfigured) {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData.session?.user) {
        currentUserId = sessionData.session.user.id;
        if (!user) {
          const { data: profile } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', currentUserId)
            .maybeSingle();
          if (profile) {
            setUser(profile);
            localStorage.setItem('miu_auth_user', JSON.stringify(profile));
          }
        }
      }
    }

    if (!currentUserId && !user) {
      return { success: false, error: 'You must create an account first to accept an invitation.' };
    }

    if (!isSupabaseConfigured) {
      const mockConn: Connection = {
        id: 'conn-demo-new',
        user_one_id: 'partner-1',
        user_two_id: currentUserId || user?.id || 'partner-2',
        status: 'accepted',
        created_at: new Date().toISOString(),
        conversation_id: 'conv-demo-new',
      };
      setConnection(mockConn);
      localStorage.setItem('miu_connection', JSON.stringify(mockConn));
      return { success: true, connectionId: mockConn.id };
    }

    try {
      const lookupSecret = await resolveLookupSecret(tokenOrCode);
      const { data, error } = await supabase.rpc('accept_invitation', {
        p_token_hash: lookupSecret,
      });

      if (error || !data || !data.success) {
        return { success: false, error: data?.error || error?.message || 'Failed to accept invitation.' };
      }

      if (currentUserId) {
        await fetchConnection(currentUserId);
      }
      return { success: true, connectionId: data.connection_id };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Acceptance failed';
      return { success: false, error: msg };
    }
  };

  // DISCONNECT CONNECTION
  const disconnectConnection = async () => {
    if (!connection) {
      return { success: false, error: 'No active connection to disconnect.' };
    }

    if (!isSupabaseConfigured) {
      setConnection(null);
      localStorage.removeItem('miu_connection');
      return { success: true };
    }

    try {
      const { error } = await supabase.rpc('disconnect_connection', {
        p_connection_id: connection.id,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      setConnection(null);
      localStorage.removeItem('miu_connection');
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Disconnection failed';
      return { success: false, error: msg };
    }
  };

  const refreshConnection = async () => {
    if (user) {
      await fetchConnection(user.id);
    }
  };

  // Upload and set user profile avatar
  const uploadAvatar = useCallback(
    async (file: File | Blob): Promise<{ success: boolean; url?: string; error?: string }> => {
      if (!user) return { success: false, error: 'User not authenticated' };

      try {
        const { blob, dataUrl } = await processProfilePicture(file, 512, 0.88);
        let finalUrl = dataUrl;

        if (isSupabaseConfigured) {
          const path = `avatars/${user.id}/${Date.now()}.jpg`;
          const { error: uploadErr } = await supabase.storage.from('chat-media').upload(path, blob, {
            contentType: 'image/jpeg',
            upsert: true,
          });

          if (!uploadErr) {
            const { data } = supabase.storage.from('chat-media').getPublicUrl(path);
            if (data?.publicUrl) {
              finalUrl = data.publicUrl;
            }
          } else {
            console.warn('Storage upload fallback to optimized data URL:', uploadErr);
          }

          const { error: dbErr } = await supabase
            .from('profiles')
            .update({ avatar_url: finalUrl, updated_at: new Date().toISOString() })
            .eq('id', user.id);

          if (dbErr) {
            console.error('Error updating profile avatar in database:', dbErr);
          }
        }

        const updatedUser: Profile = {
          ...user,
          avatar_url: finalUrl,
          updated_at: new Date().toISOString(),
        };
        setUser(updatedUser);
        localStorage.setItem('miu_auth_user', JSON.stringify(updatedUser));

        return { success: true, url: finalUrl };
      } catch (err: unknown) {
        console.error('Failed to process avatar:', err);
        return { success: false, error: 'Failed to process avatar image.' };
      }
    },
    [user]
  );

  // Update profile details (Display name, Bio, Avatar URL)
  const updateProfile = useCallback(
    async ({
      displayName,
      bio,
      avatarUrl,
    }: {
      displayName?: string;
      bio?: string;
      avatarUrl?: string;
    }): Promise<{ success: boolean; error?: string }> => {
      if (!user) return { success: false, error: 'User not authenticated' };

      const newDisplayName = displayName !== undefined ? displayName.trim() : user.display_name;
      const newBio = bio !== undefined ? bio.trim() : user.bio;
      const newAvatar = avatarUrl !== undefined ? avatarUrl : user.avatar_url;

      const updatedUser: Profile = {
        ...user,
        display_name: newDisplayName || user.username,
        bio: newBio,
        avatar_url: newAvatar,
        updated_at: new Date().toISOString(),
      };

      setUser(updatedUser);
      localStorage.setItem('miu_auth_user', JSON.stringify(updatedUser));

      if (isSupabaseConfigured) {
        try {
          const { error } = await supabase
            .from('profiles')
            .update({
              display_name: newDisplayName || user.username,
              bio: newBio,
              avatar_url: newAvatar,
              updated_at: new Date().toISOString(),
            })
            .eq('id', user.id);

          if (error) {
            console.error('Error updating profile in Supabase:', error);
            return { success: false, error: error.message };
          }
        } catch (err) {
          console.error('Failed to update profile:', err);
          return { success: false, error: 'Database update failed.' };
        }
      }

      return { success: true };
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        connection,
        partner,
        isLoading,
        isConfigured: isSupabaseConfigured,
        isKnownBrowser,
        login,
        register,
        logout,
        createInvitation,
        validateInvitation,
        acceptInvitation,
        disconnectConnection,
        refreshConnection,
        updatePartnerStatus,
        uploadAvatar,
        updateProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
