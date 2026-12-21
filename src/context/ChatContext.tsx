import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Message, PartnerProfile, UserProfile, ChatThemeKey, ConversationSurprise, MediaItem } from '../types';
import { initialPartnerProfile, initialUserProfile } from '../data/mockData';
import { useAuth } from './AuthContext';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { RealtimeChannel } from '@supabase/supabase-js';
import {
  MAX_MEDIA_FILE_SIZE_BYTES,
  MAX_MEDIA_FILE_SIZE_MB,
  MediaUploadResult,
  resolveStorageUploadMeta,
} from '../utils/mediaUpload';

const PAGE_SIZE = 30;
const MONTHSARY_EVENT_KEY = '3_month_monthsary';

interface ChatContextType {
  messages: Message[];
  hasMoreMessages: boolean;
  isLoadingOlder: boolean;
  isInitialLoading: boolean;
  loadOlderMessages: () => Promise<boolean>;
  partner: PartnerProfile;
  user: UserProfile;
  isPartnerTyping: boolean;
  unreadCount: number;
  callState: { isInCall: boolean; type: 'audio' | 'video' | null };
  sendMessage: (data: {
    content: string;
    type?: Message['type'];
    mediaUrl?: string;
    isViewOnce?: boolean;
    viewLimit?: number;
    viewCount?: number;
    replyTo?: Message['replyTo'];
    interactionType?: Message['interactionType'];
    interactionData?: Message['interactionData'];
    duration?: number;
  }) => void;
  deleteMessage: (id: string) => void;
  deleteForEveryone: (id: string) => void;
  editMessage: (id: string, newContent: string) => void;
  addReaction: (messageId: string, emoji: string) => void;
  markViewOnceAsViewed: (messageId: string) => void;
  markAllAsRead: () => void;
  clearChat: () => void;
  sendQuickInteraction: (type: 'nudge' | 'pulse' | 'music' | 'weather', data?: Record<string, string>) => void;
  startCall: (type: 'audio' | 'video') => void;
  endCall: () => void;
  registerCallSignalListener: (listener: ((raw: unknown) => void) | null) => void;
  sendCallInviteSignal: (payload: unknown) => Promise<boolean>;
  triggerPartnerResponse: (triggerText?: string) => void;
  activeViewOnceMedia: { messageId: string; url: string; viewLimit?: number; viewCount?: number } | null;
  setActiveViewOnceMedia: (media: { messageId: string; url: string; viewLimit?: number; viewCount?: number } | null) => void;
  broadcastTyping: (isTyping: boolean) => void;
  uploadMediaFile: (file: File | Blob, bucket?: 'chat-media' | 'voice-messages') => Promise<string | null>;
  uploadMediaWithResult: (file: File | Blob, bucket?: 'chat-media' | 'voice-messages') => Promise<MediaUploadResult>;
  fetchConversationMediaPage: (
    cursor?: string,
    limit?: number
  ) => Promise<{ items: MediaItem[]; hasMore: boolean; nextCursor: string | null }>;
  markChatAsSeen: () => Promise<void>;
  activeChatTheme: ChatThemeKey;
  activeSurprise: ConversationSurprise | null;
  shouldShowSurprisePopup: boolean;
  themeExpiresAt: string | null;
  isOpeningSurprise: boolean;
  openMonthsarySurprise: () => Promise<boolean>;
  dismissMonthsarySurprise: () => Promise<void>;
  checkAndExpireThemeIfDue: () => Promise<void>;
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user: authUser, connection, partner: authPartner, updatePartnerStatus } = useAuth();

  // Supabase is the single source of truth.
  // We do not cache or restore messages from localStorage to avoid stale deleted ghost messages.
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState<boolean>(true);
  const [isLoadingOlder, setIsLoadingOlder] = useState<boolean>(false);
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);

  const [isPartnerTyping, setIsPartnerTyping] = useState<boolean>(false);

  // Unread count is reactively calculated from unseen incoming partner messages
  const unreadCount = useMemo(() => {
    return messages.filter((m) => m.sender === 'partner' && m.status !== 'seen').length;
  }, [messages]);

  const [callState, setCallState] = useState<{ isInCall: boolean; type: 'audio' | 'video' | null }>({
    isInCall: false,
    type: null,
  });

  const [activeViewOnceMedia, setActiveViewOnceMedia] = useState<{
    messageId: string;
    url: string;
    viewLimit?: number;
    viewCount?: number;
  } | null>(null);

  // Monthsary Surprise & Shared Temporary Theme State
  const [activeChatTheme, setActiveChatTheme] = useState<ChatThemeKey>('default');
  const [activeSurprise, setActiveSurprise] = useState<ConversationSurprise | null>(null);
  const [shouldShowSurprisePopup, setShouldShowSurprisePopup] = useState<boolean>(false);
  const [themeExpiresAt, setThemeExpiresAt] = useState<string | null>(null);
  const [isOpeningSurprise, setIsOpeningSurprise] = useState<boolean>(false);

  const presenceChannelRef = useRef<RealtimeChannel | null>(null);
  const callSignalListenerRef = useRef<((raw: unknown) => void) | null>(null);
  const messageChannelRef = useRef<RealtimeChannel | null>(null);
  const themeChannelRef = useRef<RealtimeChannel | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const serverClockOffsetRef = useRef<number>(0);

  // Refs for tracking active state during async operations
  const activeConversationIdRef = useRef<string | null>(null);
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;
  const locallyDeletedIdsRef = useRef<Set<string>>(new Set());

  const activeSurpriseRef = useRef<ConversationSurprise | null>(activeSurprise);
  activeSurpriseRef.current = activeSurprise;

  const hasMoreRef = useRef<boolean>(hasMoreMessages);
  hasMoreRef.current = hasMoreMessages;

  const isLoadingOlderRef = useRef<boolean>(isLoadingOlder);
  isLoadingOlderRef.current = isLoadingOlder;

  const getServerNowMs = useCallback(() => {
    return Date.now() + serverClockOffsetRef.current;
  }, []);

  // Clean up legacy localStorage key once on mount
  useEffect(() => {
    try {
      localStorage.removeItem('miu_messages');
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, []);

  const getCurrentTime = () => {
    const now = new Date();
    return now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };

  // Convert Database Message to UI Message model
  const dbMessageToUI = useCallback(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (m: any): Message => {
      const isSender = authUser ? m.sender_id === authUser.id : m.sender_id === 'user';
      const isoCreated = m.created_at || new Date().toISOString();
      const createdDate = new Date(isoCreated);
      const timeStr = createdDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

      // Extract metadata stored in reactions JSONB
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rawReactions = (m.reactions || {}) as Record<string, any>;
      const meta = rawReactions._meta;
      const cleanReactions = { ...rawReactions };
      delete cleanReactions._meta;

      const interactionType = meta?.interactionType || (m.message_type === 'interaction' ? 'ai' : undefined);
      const interactionData = meta?.interactionData;
      const isAi = interactionType === 'ai';

      const viewLimit = typeof meta?.viewLimit === 'number'
        ? meta.viewLimit
        : (m.is_view_once ? 1 : undefined);
      const viewCount = typeof meta?.viewCount === 'number'
        ? meta.viewCount
        : (m.is_viewed ? (viewLimit || 1) : 0);

      return {
        id: m.id,
        sender: isAi ? 'partner' : isSender ? 'user' : 'partner',
        type: m.message_type || 'text',
        content: m.content || '',
        mediaUrl: m.media_path,
        duration: m.duration,
        timestamp: timeStr,
        date: 'Today',
        createdAt: isoCreated,
        status: m.seen_at ? 'seen' : m.delivered_at ? 'delivered' : 'sent',
        replyTo: m.reply_to_id
          ? {
              id: m.reply_to_id,
              sender: isSender ? 'partner' : 'user',
              text: 'Original message',
            }
          : undefined,
        reactions: cleanReactions,
        isViewOnce: m.is_view_once,
        isViewed: m.is_viewed,
        viewLimit,
        viewCount,
        isDeletedForEveryone: m.deleted_for_everyone,
        isEdited: !!m.edited_at,
        interactionType,
        interactionData,
      };
    },
    [authUser]
  );

  // Helper to apply authoritative surprise/theme payload from server or realtime
  const applySurprisePayload = useCallback(
    (payload: {
      surprise?: ConversationSurprise | null;
      has_viewed_popup?: boolean;
      active_theme?: string;
      theme_expires_at?: string | null;
      server_now?: string;
    }) => {
      if (payload.server_now) {
        const parsedServerMs = Date.parse(payload.server_now);
        if (!isNaN(parsedServerMs)) {
          serverClockOffsetRef.current = parsedServerMs - Date.now();
        }
      }

      const surprise = payload.surprise || null;
      const expiresAt = payload.theme_expires_at ?? surprise?.expires_at ?? null;
      const serverNow = getServerNowMs();
      const isAlreadyExpired =
        surprise?.status === 'expired' ||
        (Boolean(expiresAt) && Date.parse(expiresAt!) <= serverNow);

      if (surprise) {
        setActiveSurprise(isAlreadyExpired ? { ...surprise, status: 'expired' } : surprise);
      }

      if (isAlreadyExpired) {
        const prevTheme = (surprise?.previous_theme as ChatThemeKey) || 'default';
        setActiveChatTheme(prevTheme);
        setThemeExpiresAt(null);
        setShouldShowSurprisePopup(false);
        return;
      }

      const nextTheme = (payload.active_theme as ChatThemeKey) || 'default';
      setActiveChatTheme(nextTheme);
      setThemeExpiresAt(nextTheme === 'monthsary_rose' ? expiresAt : null);

      if (typeof payload.has_viewed_popup === 'boolean') {
        const shouldShow =
          !payload.has_viewed_popup &&
          Boolean(surprise) &&
          surprise?.status !== 'expired';
        setShouldShowSurprisePopup(shouldShow);
      }
    },
    [getServerNowMs]
  );

  // Authoritative expiry check (callable by watchdog timer or visibility resume)
  const checkAndExpireThemeIfDue = useCallback(async () => {
    const convId = connection?.conversation_id;
    if (!convId || !authUser) return;

    if (!isSupabaseConfigured) {
      try {
        const raw = localStorage.getItem(`miu_demo_surprise_${convId}`);
        if (!raw) return;
        const parsed = JSON.parse(raw) as ConversationSurprise;
        if (parsed.status === 'active' && parsed.expires_at && Date.parse(parsed.expires_at) <= Date.now()) {
          const expired: ConversationSurprise = { ...parsed, status: 'expired' };
          localStorage.setItem(`miu_demo_surprise_${convId}`, JSON.stringify(expired));
          setActiveSurprise(expired);
          setActiveChatTheme(parsed.previous_theme || 'default');
          setThemeExpiresAt(null);
          setShouldShowSurprisePopup(false);
        }
      } catch {
        // Ignore storage errors
      }
      return;
    }

    try {
      // If surprise state wasn't loaded yet, hydrate via get_conversation_surprise_state first
      if (!activeSurpriseRef.current) {
        const { data: stateData, error: stateErr } = await supabase.rpc('get_conversation_surprise_state', {
          p_conversation_id: convId,
          p_event_key: MONTHSARY_EVENT_KEY,
        });
        if (!stateErr && stateData && activeConversationIdRef.current === convId) {
          applySurprisePayload(stateData);
        }
        return;
      }

      const { data, error } = await supabase.rpc('expire_conversation_surprise_if_needed', {
        p_conversation_id: convId,
      });
      if (!error && data && activeConversationIdRef.current === convId) {
        const nextTheme = (data.active_theme as ChatThemeKey) || 'default';
        setActiveChatTheme(nextTheme);
        setThemeExpiresAt(data.theme_expires_at || null);
        // Only hide popup / transition to expired if an active surprise actually expired!
        // Never hide a 'pending' surprise whose active_theme is naturally 'default'.
        if (data.expired_count > 0) {
          setShouldShowSurprisePopup(false);
          setActiveSurprise((prev) => (prev ? { ...prev, status: 'expired' } : prev));
          if (presenceChannelRef.current) {
            presenceChannelRef.current.send({
              type: 'broadcast',
              event: 'theme_sync',
              payload: {
                conversationId: convId,
                activeTheme: nextTheme,
                expiresAt: null,
                status: 'expired',
              },
            });
          }
        }
      }
    } catch (err) {
      console.warn('Could not check surprise expiry:', err);
    }
  }, [connection?.conversation_id, authUser, applySurprisePayload]);

  // Load Initial Messages and Setup Realtime for the Active Conversation
  useEffect(() => {
    if (!authUser) {
      setMessages([]);
      setIsInitialLoading(false);
      setHasMoreMessages(false);
      setActiveChatTheme('default');
      setActiveSurprise(null);
      setShouldShowSurprisePopup(false);
      setThemeExpiresAt(null);
      return;
    }

    // Demo / Offline Fallback Mode
    if (!isSupabaseConfigured) {
      const demoConvId = connection?.conversation_id || 'demo-conversation';
      activeConversationIdRef.current = demoConvId;
      setMessages([]);
      setIsInitialLoading(false);
      setHasMoreMessages(false);

      try {
        const storageKey = `miu_demo_surprise_${demoConvId}`;
        const viewKey = `miu_demo_surprise_view_${demoConvId}_${authUser.id}`;
        const existingRaw = localStorage.getItem(storageKey);
        const viewed = Boolean(localStorage.getItem(viewKey));

        let surprise: ConversationSurprise;
        if (existingRaw) {
          surprise = JSON.parse(existingRaw) as ConversationSurprise;
        } else {
          surprise = {
            id: `demo-surprise-${demoConvId}`,
            conversation_id: demoConvId,
            event_key: MONTHSARY_EVENT_KEY,
            title: 'Happy 3 Months of Us',
            subtitle:
              'Ninety days of little laughs, quiet moments, and choosing each other every single day.',
            theme_key: 'monthsary_rose',
            previous_theme: 'default',
            status: 'pending',
          };
          localStorage.setItem(storageKey, JSON.stringify(surprise));
        }

        if (surprise.status === 'active' && surprise.expires_at && Date.parse(surprise.expires_at) <= Date.now()) {
          surprise = { ...surprise, status: 'expired' };
          localStorage.setItem(storageKey, JSON.stringify(surprise));
        }

        setActiveSurprise(surprise);
        setActiveChatTheme(surprise.status === 'active' ? surprise.theme_key : surprise.previous_theme || 'default');
        setThemeExpiresAt(surprise.status === 'active' ? surprise.expires_at || null : null);
        setShouldShowSurprisePopup(!viewed && surprise.status !== 'expired');
      } catch {
        // Ignore storage errors
      }
      return;
    }

    if (!connection?.conversation_id) {
      setMessages([]);
      setIsInitialLoading(false);
      setHasMoreMessages(false);
      setActiveChatTheme('default');
      setActiveSurprise(null);
      setShouldShowSurprisePopup(false);
      setThemeExpiresAt(null);
      return;
    }

    const conversationId = connection.conversation_id;
    activeConversationIdRef.current = conversationId;

    // Immediately reset state for conversation switching so old messages/themes never bleed through
    setMessages([]);
    setIsInitialLoading(true);
    setHasMoreMessages(true);
    setActiveChatTheme('default');
    setActiveSurprise(null);
    setShouldShowSurprisePopup(false);
    setThemeExpiresAt(null);

    // 1. Fetch initial message history (latest 30 messages) + Monthsary surprise/theme state in parallel
    const loadInitialConversation = async () => {
      try {
        const [messagesResult, surpriseResult] = await Promise.all([
          supabase
            .from('messages')
            .select('*')
            .eq('conversation_id', conversationId)
            .order('created_at', { ascending: false })
            .limit(PAGE_SIZE),
          supabase.rpc('get_conversation_surprise_state', {
            p_conversation_id: conversationId,
            p_event_key: MONTHSARY_EVENT_KEY,
          }),
        ]);

        // Guard against race conditions if conversation switched while requests were in-flight
        if (activeConversationIdRef.current !== conversationId) return;

        // Hydrate surprise & shared theme state cleanly without interrupting messaging
        if (!surpriseResult.error && surpriseResult.data) {
          applySurprisePayload(surpriseResult.data);
        } else if (surpriseResult.error) {
          console.warn('Monthsary surprise RPC unavailable (run migrate_monthsary_surprise.sql):', surpriseResult.error.message);
        }

        const { data: dbMessages, error } = messagesResult;

        if (error) {
          console.error('Error loading messages from Supabase:', error);
          setMessages([]);
          setIsInitialLoading(false);
          setHasMoreMessages(false);
          return;
        }

        // Supabase is single source of truth: if database has 0 rows, UI has 0 messages
        if (!dbMessages || dbMessages.length === 0) {
          setMessages([]);
          setHasMoreMessages(false);
          setIsInitialLoading(false);
          return;
        }

        // Reverse latest 30 to chronological ascending order (oldest -> newest)
        const chronological = dbMessages.slice().reverse();

        // Build reply map for quick lookup
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const msgMap = new Map<string, any>();
        chronological.forEach((m) => msgMap.set(m.id, m));

        const uiMsgs = chronological.map((m) => {
          const ui = dbMessageToUI(m);
          if (m.reply_to_id && msgMap.has(m.reply_to_id)) {
            const orig = msgMap.get(m.reply_to_id);
            const origIsSender = authUser ? orig.sender_id === authUser.id : orig.sender_id === 'user';
            let origText = orig.content || '';
            if (orig.message_type === 'voice') origText = `🎤 Voice note (${orig.duration || 0}s)`;
            else if (orig.message_type === 'image') origText = '📷 Photo';
            else if (orig.message_type === 'video') origText = '🎥 Video';
            else if (orig.message_type === 'view_once') origText = '👁️ View once photo';

            ui.replyTo = {
              id: orig.id,
              sender: origIsSender ? 'user' : 'partner',
              text: origText || 'Original message',
              mediaUrl: orig.media_path,
              type: orig.message_type,
            };
          }
          return ui;
        });

        setMessages(uiMsgs);
        setHasMoreMessages(dbMessages.length === PAGE_SIZE);
        setIsInitialLoading(false);
      } catch (err) {
        console.error('Unexpected error loading conversation:', err);
        if (activeConversationIdRef.current === conversationId) {
          setMessages([]);
          setIsInitialLoading(false);
          setHasMoreMessages(false);
        }
      }
    };

    loadInitialConversation();

    // 2. Setup Postgres Changes Realtime Subscription for incremental updates
    const messageChannel = supabase
      .channel(`chat_messages_${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (activeConversationIdRef.current !== conversationId) return;

          if (payload.eventType === 'INSERT') {
            const incoming = dbMessageToUI(payload.new);
            setMessages((prev) => {
              // Deduplicate by message ID
              const existingIdx = prev.findIndex((x) => x.id === incoming.id);
              if (existingIdx >= 0) {
                const next = [...prev];
                next[existingIdx] = incoming;
                return next;
              }

              // Resolve reply if available in existing messages
              if (payload.new.reply_to_id) {
                const orig = prev.find((m) => m.id === payload.new.reply_to_id);
                if (orig) {
                  incoming.replyTo = {
                    id: orig.id,
                    sender: orig.sender,
                    text: orig.content || (orig.type === 'voice' ? 'Voice note' : 'Photo'),
                    mediaUrl: orig.mediaUrl,
                    type: orig.type,
                  };
                }
              }
              return [...prev, incoming];
            });
          } else if (payload.eventType === 'UPDATE') {
            const updated = dbMessageToUI(payload.new);
            setMessages((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          } else if (payload.eventType === 'DELETE') {
            setMessages((prev) => prev.filter((x) => x.id !== payload.old.id));
          }
        }
      )
      .subscribe();

    messageChannelRef.current = messageChannel;

    const partnerId = connection
      ? connection.user_one_id === authUser.id
        ? connection.user_two_id
        : connection.user_one_id
      : null;

    // Helper to evaluate partner online presence
    const checkPartnerInPresence = () => {
      if (!presenceChannelRef.current || !partnerId) return;
      const state = presenceChannelRef.current.presenceState();
      let isPartnerOnline = false;
      for (const key of Object.keys(state)) {
        if (key === partnerId) {
          isPartnerOnline = true;
          break;
        }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const entries = (state[key] || []) as any[];
        if (Array.isArray(entries) && entries.some((e: any) => e.user_id === partnerId)) {
          isPartnerOnline = true;
          break;
        }
      }
      if (isPartnerOnline) {
        updatePartnerStatus('online', 'Active now');
      } else {
        updatePartnerStatus('offline', 'Offline');
      }
    };

    // 3. Setup Broadcast & Presence Channel
    const presenceChannel = supabase.channel(`chat_presence_${conversationId}`, {
      config: { presence: { key: authUser.id } },
    });
    presenceChannelRef.current = presenceChannel;

    presenceChannel
      .on('presence', { event: 'sync' }, () => {
        checkPartnerInPresence();
      })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .on('presence', { event: 'join' }, ({ key, newPresences }: { key: string; newPresences: any[] }) => {
        const isPartner =
          key === partnerId ||
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          newPresences?.some((p: any) => p.user_id === partnerId);
        if (isPartner) {
          updatePartnerStatus('online', 'Active now');
        }
      })
      .on('presence', { event: 'leave' }, () => {
        checkPartnerInPresence();
      })
      .on('broadcast', { event: 'typing' }, (payload) => {
        if (payload.payload?.userId !== authUser.id) {
          setIsPartnerTyping(Boolean(payload.payload?.isTyping));
          if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
          if (payload.payload?.isTyping) {
            typingTimeoutRef.current = setTimeout(() => {
              setIsPartnerTyping(false);
            }, 3000);
          }
        }
      })
      .on('broadcast', { event: 'messages_seen' }, (payload) => {
        if (payload.payload?.seenBy !== authUser.id) {
          setMessages((prev) =>
            prev.map((m) => (m.sender === 'user' ? { ...m, status: 'seen' } : m))
          );
        }
      })
      .on('broadcast', { event: 'call_invite_signal' }, ({ payload }) => {
        callSignalListenerRef.current?.(payload);
      })
      .on('broadcast', { event: 'theme_sync' }, (payload) => {
        if (payload.payload?.conversationId !== conversationId) return;
        const incomingTheme = (payload.payload?.activeTheme as ChatThemeKey) || 'default';
        const incomingExpiresAt = (payload.payload?.expiresAt as string | null) || null;
        if (payload.payload?.serverNow) {
          const parsed = Date.parse(payload.payload.serverNow);
          if (!isNaN(parsed)) {
            serverClockOffsetRef.current = parsed - Date.now();
          }
        }
        const isExpired =
          payload.payload?.status === 'expired' ||
          (incomingExpiresAt && Date.parse(incomingExpiresAt) <= getServerNowMs());
        if (isExpired || incomingTheme === 'default') {
          setActiveChatTheme('default');
          setThemeExpiresAt(null);
          setShouldShowSurprisePopup(false);
          setActiveSurprise((prev) => (prev ? { ...prev, status: 'expired' } : prev));
        } else {
          setActiveChatTheme(incomingTheme);
          setThemeExpiresAt(incomingExpiresAt);
          if (payload.payload?.surprise) {
            setActiveSurprise(payload.payload.surprise);
          }
        }
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await presenceChannel.track({
            online_at: new Date().toISOString(),
            user_id: authUser.id,
            username: authUser.username,
          });
        }
      });

    // 4. Setup Realtime Subscription for shared conversation theme & surprise updates
    const themeChannel = supabase
      .channel(`chat_theme_${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'conversations',
          filter: `id=eq.${conversationId}`,
        },
        (payload) => {
          if (activeConversationIdRef.current !== conversationId) return;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const updatedConv = payload.new as any;
          const nextTheme = (updatedConv?.active_theme as ChatThemeKey) || 'default';
          const expiresAt = (updatedConv?.theme_expires_at as string | null) || null;
          const isExpired =
            nextTheme === 'default' ||
            (Boolean(expiresAt) && Date.parse(expiresAt!) <= getServerNowMs());

          if (isExpired) {
            setActiveChatTheme((updatedConv?.previous_theme as ChatThemeKey) || 'default');
            setThemeExpiresAt(null);
            setShouldShowSurprisePopup(false);
          } else {
            setActiveChatTheme(nextTheme);
            setThemeExpiresAt(expiresAt);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'conversation_surprises',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          if (activeConversationIdRef.current !== conversationId) return;
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const s = payload.new as ConversationSurprise;
            if (s.event_key !== MONTHSARY_EVENT_KEY) return;
            const isExpired =
              s.status === 'expired' ||
              (Boolean(s.expires_at) && Date.parse(s.expires_at!) <= getServerNowMs());

            setActiveSurprise(isExpired ? { ...s, status: 'expired' } : s);
            if (s.status === 'active' && !isExpired) {
              setActiveChatTheme(s.theme_key || 'monthsary_rose');
              setThemeExpiresAt(s.expires_at || null);
            } else if (isExpired) {
              setActiveChatTheme(s.previous_theme || 'default');
              setThemeExpiresAt(null);
              setShouldShowSurprisePopup(false);
            }
          }
        }
      )
      .subscribe();

    themeChannelRef.current = themeChannel;

    // Untrack presence when tab is hidden or page is closed, re-track & re-check expiry when visible
    const handleVisibilityChange = async () => {
      if (!presenceChannelRef.current) return;
      if (document.hidden) {
        try {
          await presenceChannelRef.current.untrack();
        } catch (err) {
          console.error('Error untracking presence:', err);
        }
      } else {
        checkAndExpireThemeIfDue();
        try {
          await presenceChannelRef.current.track({
            online_at: new Date().toISOString(),
            user_id: authUser.id,
            username: authUser.username,
          });
        } catch (err) {
          console.error('Error tracking presence:', err);
        }
      }
    };

    const handleBeforeUnload = () => {
      if (presenceChannelRef.current) {
        presenceChannelRef.current.untrack();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      supabase.removeChannel(messageChannel);
      if (themeChannelRef.current) {
        supabase.removeChannel(themeChannelRef.current);
        themeChannelRef.current = null;
      }
      if (presenceChannelRef.current) {
        presenceChannelRef.current.untrack();
        supabase.removeChannel(presenceChannelRef.current);
        presenceChannelRef.current = null;
      }
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, [
    connection?.conversation_id,
    authUser,
    dbMessageToUI,
    updatePartnerStatus,
    applySurprisePayload,
    checkAndExpireThemeIfDue,
    getServerNowMs,
  ]);

  // Paginated Shared Media Gallery Fetcher (newest-first, respects deletions & view-once privacy)
  const fetchConversationMediaPage = useCallback(
    async (
      cursor?: string,
      limit = 24
    ): Promise<{ items: MediaItem[]; hasMore: boolean; nextCursor: string | null }> => {
      const formatMediaDate = (iso?: string) => {
        if (!iso) return 'Today';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return 'Today';
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
        const diffDays = Math.round((startOfToday - startOfTarget) / (1000 * 60 * 60 * 24));
        if (diffDays === 0) return 'Today';
        if (diffDays === 1) return 'Yesterday';
        return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
      };

      const resolveMediaUrl = (rawPath: string) => {
        if (
          rawPath.startsWith('http://') ||
          rawPath.startsWith('https://') ||
          rawPath.startsWith('data:')
        ) {
          return rawPath;
        }
        const { data } = supabase.storage.from('chat-media').getPublicUrl(rawPath);
        return data.publicUrl;
      };

      if (!isSupabaseConfigured || !connection?.conversation_id || !authUser) {
        const localMedia = messagesRef.current
          .filter(
            (m) =>
              !m.isDeletedForEveryone &&
              !m.isViewOnce &&
              !locallyDeletedIdsRef.current.has(m.id) &&
              (m.type === 'image' || m.type === 'video') &&
              Boolean(m.mediaUrl)
          )
          .slice()
          .reverse();

        const filtered = cursor
          ? localMedia.filter((m) => (m.createdAt || '') < cursor)
          : localMedia;
        const page = filtered.slice(0, limit);
        const items: MediaItem[] = page.map((m) => ({
          id: m.id,
          url: m.mediaUrl!,
          type: m.type,
          caption: m.content || undefined,
          date: formatMediaDate(m.createdAt),
          createdAt: m.createdAt,
          duration: m.duration,
          sender: m.sender,
        }));
        const nextCursor = page.length > 0 ? page[page.length - 1].createdAt || null : null;
        return { items, hasMore: filtered.length > limit, nextCursor };
      }

      const conversationId = connection.conversation_id;

      try {
        let query = supabase
          .from('messages')
          .select(
            'id, sender_id, message_type, content, media_path, duration, is_view_once, deleted_for_everyone, deleted_for_users, deleted_at, created_at'
          )
          .eq('conversation_id', conversationId)
          .in('message_type', ['image', 'video'])
          .eq('is_view_once', false)
          .eq('deleted_for_everyone', false)
          .is('deleted_at', null)
          .not('media_path', 'is', null)
          .order('created_at', { ascending: false })
          .limit(limit);

        if (cursor) {
          query = query.lt('created_at', cursor);
        }

        const { data, error } = await query;
        if (error || !data) {
          console.error('Error fetching shared media:', error);
          return { items: [], hasMore: false, nextCursor: null };
        }

        if (activeConversationIdRef.current !== conversationId) {
          return { items: [], hasMore: false, nextCursor: null };
        }

        const visibleRows = data.filter((row) => {
          if (row.deleted_for_everyone || row.deleted_at) return false;
          if (locallyDeletedIdsRef.current.has(row.id)) return false;
          if (Array.isArray(row.deleted_for_users) && row.deleted_for_users.includes(authUser.id)) {
            return false;
          }
          return Boolean(row.media_path);
        });

        const items: MediaItem[] = visibleRows.map((row) => ({
          id: row.id,
          url: resolveMediaUrl(row.media_path as string),
          type: row.message_type,
          caption: row.content || undefined,
          date: formatMediaDate(row.created_at),
          createdAt: row.created_at,
          duration: typeof row.duration === 'number' ? row.duration : undefined,
          sender: row.sender_id === authUser.id ? 'user' : 'partner',
        }));

        const nextCursor =
          data.length > 0 ? (data[data.length - 1].created_at as string | null) : null;

        return {
          items,
          hasMore: data.length === limit,
          nextCursor,
        };
      } catch (err) {
        console.error('Unexpected error fetching shared media:', err);
        return { items: [], hasMore: false, nextCursor: null };
      }
    },
    [connection?.conversation_id, authUser]
  );

  // Cursor-based Pagination: Fetch 30 older messages when scrolling to top
  const loadOlderMessages = useCallback(async (): Promise<boolean> => {
    if (!isSupabaseConfigured || !connection?.conversation_id || !authUser) return false;
    if (isLoadingOlderRef.current || !hasMoreRef.current) return false;

    const conversationId = connection.conversation_id;
    const currentMsgs = messagesRef.current;

    // Find the earliest createdAt in the currently loaded list
    const oldestMsg = currentMsgs.find((m) => !!m.createdAt);
    if (!oldestMsg?.createdAt) {
      setHasMoreMessages(false);
      return false;
    }

    isLoadingOlderRef.current = true;
    setIsLoadingOlder(true);

    try {
      const { data: olderDbMessages, error } = await supabase
        .from('messages')
        .select('*')
        .eq('conversation_id', conversationId)
        .lt('created_at', oldestMsg.createdAt)
        .order('created_at', { ascending: false })
        .limit(PAGE_SIZE);

      // Check if conversation switched while fetching
      if (activeConversationIdRef.current !== conversationId) {
        return false;
      }

      if (error) {
        console.error('Error fetching older messages from Supabase:', error);
        return false;
      }

      if (!olderDbMessages || olderDbMessages.length === 0) {
        setHasMoreMessages(false);
        return false;
      }

      if (olderDbMessages.length < PAGE_SIZE) {
        setHasMoreMessages(false);
      }

      // Reverse older messages so they are chronological
      const chronologicalOlder = olderDbMessages.slice().reverse();
      const olderUiMsgs = chronologicalOlder.map((m) => dbMessageToUI(m));

      // Resolve replies
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const allMsgsMap = new Map<string, any>();
      [...olderDbMessages, ...messagesRef.current].forEach((m) => allMsgsMap.set(m.id, m));
      olderUiMsgs.forEach((ui) => {
        if (ui.replyTo?.id && allMsgsMap.has(ui.replyTo.id)) {
          const orig = allMsgsMap.get(ui.replyTo.id);
          ui.replyTo.text = orig.content || (orig.message_type === 'voice' ? 'Voice note' : 'Photo');
          ui.replyTo.mediaUrl = orig.media_path || orig.mediaUrl;
        }
      });

      // Deduplicate and prepend to current message list
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const uniqueOlder = olderUiMsgs.filter((m) => !existingIds.has(m.id));
        if (uniqueOlder.length === 0) return prev;
        return [...uniqueOlder, ...prev];
      });

      return true;
    } catch (err) {
      console.error('Failed to load older messages:', err);
      return false;
    } finally {
      isLoadingOlderRef.current = false;
      setIsLoadingOlder(false);
    }
  }, [connection?.conversation_id, authUser, dbMessageToUI]);

  // Broadcast typing status
  const broadcastTyping = (isTyping: boolean) => {
    if (!presenceChannelRef.current || !authUser) return;
    presenceChannelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: authUser.id, isTyping },
    });
  };

  // Upload media to Supabase Storage (up to 50 MB raw uncompressed bytes with explicit MIME metadata)
  const uploadMediaWithResult = async (
    file: File | Blob,
    bucket: 'chat-media' | 'voice-messages' = 'chat-media'
  ): Promise<MediaUploadResult> => {
    if (!isSupabaseConfigured || !authUser) {
      return { url: null, error: 'Not signed in or Supabase is not configured' };
    }

    if (file.size > MAX_MEDIA_FILE_SIZE_BYTES) {
      return { url: null, error: `File exceeds the ${MAX_MEDIA_FILE_SIZE_MB} MB limit` };
    }

    try {
      const { ext, contentType } = resolveStorageUploadMeta(file);
      const path = `${authUser.id}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(path, file, {
          ...(contentType ? { contentType } : {}),
          cacheControl: '31536000',
          upsert: false,
        });
      if (uploadError) {
        console.error('Storage upload error:', uploadError);
        return { url: null, error: uploadError.message };
      }

      const { data } = supabase.storage.from(bucket).getPublicUrl(path);
      return { url: data.publicUrl };
    } catch (err) {
      console.error('File upload error:', err);
      return { url: null, error: err instanceof Error ? err.message : 'Upload failed' };
    }
  };

  const uploadMediaFile = async (
    file: File | Blob,
    bucket: 'chat-media' | 'voice-messages' = 'chat-media'
  ): Promise<string | null> => {
    const result = await uploadMediaWithResult(file, bucket);
    return result.url;
  };

  // SEND MESSAGE
  const sendMessage = async ({
    content,
    type = 'text',
    mediaUrl,
    isViewOnce = false,
    viewLimit,
    viewCount = 0,
    replyTo,
    duration,
    interactionType,
    interactionData,
  }: {
    content: string;
    type?: Message['type'];
    mediaUrl?: string;
    isViewOnce?: boolean;
    viewLimit?: number;
    viewCount?: number;
    replyTo?: Message['replyTo'];
    interactionType?: Message['interactionType'];
    interactionData?: Message['interactionData'];
    duration?: number;
  }) => {
    const tempId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const nowIso = new Date().toISOString();
    const isAi = interactionType === 'ai';
    const newMsg: Message = {
      id: tempId,
      sender: isAi ? 'partner' : 'user',
      type: interactionType ? 'interaction' : type,
      content,
      mediaUrl,
      duration,
      isViewOnce,
      isViewed: false,
      viewLimit,
      viewCount,
      timestamp: getCurrentTime(),
      date: 'Today',
      createdAt: nowIso,
      status: 'sending',
      replyTo,
      interactionType,
      interactionData,
    };

    // 1. Optimistic UI insertion
    setMessages((prev) => [...prev, newMsg]);

    // 2. Persist to Supabase if configured and connected
    if (isSupabaseConfigured && connection?.conversation_id && authUser) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const metaPayload: Record<string, any> = {};
        if (interactionType) {
          metaPayload.interactionType = interactionType;
          metaPayload.interactionData = interactionData;
        }
        if (typeof viewLimit === 'number') {
          metaPayload.viewLimit = viewLimit;
          metaPayload.viewCount = viewCount;
        }

        const reactionsPayload = Object.keys(metaPayload).length > 0
          ? { _meta: metaPayload }
          : null;

        const dbMessageType = interactionType ? 'text' : type;

        const { data: inserted, error } = await supabase
          .from('messages')
          .insert([
            {
              conversation_id: connection.conversation_id,
              sender_id: authUser.id,
              message_type: dbMessageType,
              content,
              media_path: mediaUrl,
              duration,
              is_view_once: isViewOnce,
              reply_to_id: replyTo?.id,
              reactions: reactionsPayload,
            },
          ])
          .select()
          .single();

        if (!error && inserted) {
          // Replace tempId with server authoritative message
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempId ? { ...dbMessageToUI(inserted), status: 'sent', replyTo } : m
            )
          );
          return;
        }
      } catch (err) {
        console.error('Failed to insert message to Supabase:', err);
      }
    }

    // Local fallback transition
    setTimeout(() => {
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, status: 'sent' } : m))
      );
    }, 300);
  };

  // EDIT MESSAGE
  const editMessage = async (id: string, newContent: string) => {
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === id ? { ...msg, content: newContent, isEdited: true } : msg
      )
    );

    if (isSupabaseConfigured && authUser) {
      await supabase
        .from('messages')
        .update({ content: newContent, edited_at: new Date().toISOString() })
        .eq('id', id)
        .eq('sender_id', authUser.id);
    }
  };

  // DELETE FOR ME (Synchronize immediately in UI)
  const deleteMessage = async (id: string) => {
    locallyDeletedIdsRef.current.add(id);
    setMessages((prev) => prev.filter((msg) => msg.id !== id));
  };

  // DELETE FOR EVERYONE (Synchronize immediately in UI & Supabase)
  const deleteForEveryone = async (id: string) => {
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === id
          ? {
              ...msg,
              isDeletedForEveryone: true,
              content: 'This message was deleted',
              mediaUrl: undefined,
            }
          : msg
      )
    );

    if (isSupabaseConfigured && authUser) {
      await supabase
        .from('messages')
        .update({
          deleted_for_everyone: true,
          deleted_at: new Date().toISOString(),
          content: 'This message was deleted',
          media_path: null,
        })
        .eq('id', id)
        .eq('sender_id', authUser.id);
    }
  };

  // ADD REACTION
  const addReaction = async (messageId: string, emoji: string) => {
    let updatedReactions: { [key: string]: number } = {};

    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id === messageId) {
          const current = { ...(msg.reactions || {}) };
          if (current[emoji]) {
            current[emoji] += 1;
          } else {
            current[emoji] = 1;
          }
          updatedReactions = current;
          return { ...msg, reactions: current };
        }
        return msg;
      })
    );

    if (isSupabaseConfigured) {
      await supabase
        .from('messages')
        .update({ reactions: updatedReactions })
        .eq('id', messageId);
    }
  };

  // VIEW ONCE ATOMIC CONSUMPTION
  const markViewOnceAsViewed = async (messageId: string) => {
    let nextViewCount = 1;
    let nextIsViewed = true;

    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id === messageId) {
          const limit = typeof msg.viewLimit === 'number' ? msg.viewLimit : 1;
          const currentCount = msg.viewCount || 0;
          nextViewCount = currentCount + 1;
          nextIsViewed = limit > 0 ? nextViewCount >= limit : false;
          return {
            ...msg,
            viewCount: nextViewCount,
            isViewed: nextIsViewed,
          };
        }
        return msg;
      })
    );

    if (isSupabaseConfigured) {
      try {
        const { data: currentMsg } = await supabase
          .from('messages')
          .select('reactions')
          .eq('id', messageId)
          .single();

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rawReactions = (currentMsg?.reactions || {}) as Record<string, any>;
        const currentMeta = rawReactions._meta || {};
        const updatedMeta = {
          ...currentMeta,
          viewCount: nextViewCount,
        };
        const updatedReactions = {
          ...rawReactions,
          _meta: updatedMeta,
        };

        await supabase
          .from('messages')
          .update({
            is_viewed: nextIsViewed,
            viewed_at: nextIsViewed ? new Date().toISOString() : null,
            reactions: updatedReactions,
          })
          .eq('id', messageId);
      } catch (err) {
        console.error('Error updating view-once media:', err);
      }
    }
  };

  // MARK CHAT AS SEEN (Only when partner opens and views the chat)
  const markChatAsSeen = useCallback(async () => {
    // 1. Mark incoming partner messages as seen locally
    setMessages((prev) => {
      let changed = false;
      const next = prev.map((msg) => {
        if (msg.sender === 'partner' && msg.status !== 'seen') {
          changed = true;
          return { ...msg, status: 'seen' as const };
        }
        return msg;
      });
      return changed ? next : prev;
    });

    // 2. Broadcast and persist seen state if Supabase is configured
    if (isSupabaseConfigured && connection?.conversation_id && authUser) {
      if (presenceChannelRef.current) {
        presenceChannelRef.current.send({
          type: 'broadcast',
          event: 'messages_seen',
          payload: {
            conversationId: connection.conversation_id,
            seenBy: authUser.id,
            seenAt: new Date().toISOString(),
          },
        });
      }

      try {
        await supabase
          .from('messages')
          .update({ seen_at: new Date().toISOString() })
          .eq('conversation_id', connection.conversation_id)
          .neq('sender_id', authUser.id)
          .is('seen_at', null);
      } catch (err) {
        console.error('Error updating seen_at in Supabase:', err);
      }
    }
  }, [connection?.conversation_id, authUser]);

  const markAllAsRead = () => {
    markChatAsSeen();
  };

  const clearChat = () => {
    setMessages([]);
    try {
      localStorage.removeItem('miu_messages');
    } catch {
      // Ignore
    }
  };

  const sendQuickInteraction = (
    type: 'nudge' | 'pulse' | 'music' | 'weather',
    data?: Record<string, string>
  ) => {
    let content = 'Sent an interaction';
    if (type === 'pulse') content = 'Sent a gentle pulse heartbeat ❤️';
    if (type === 'nudge') content = 'Sent a gentle tap: Thinking of you.';
    if (type === 'music') content = `Listening to ${data?.title || 'a quiet track'} together`;
    if (type === 'weather') content = `Current local weather: ${data?.temp || '21°C, Overcast'}`;

    sendMessage({
      content,
      type: 'interaction',
      interactionType: type,
      interactionData: data,
    });
  };

  const startCall = (type: 'audio' | 'video') => {
    setCallState({ isInCall: true, type });
  };

  const endCall = () => {
    setCallState({ isInCall: false, type: null });
  };

  const registerCallSignalListener = useCallback((listener: ((raw: unknown) => void) | null) => {
    callSignalListenerRef.current = listener;
  }, []);

  const sendCallInviteSignal = useCallback(async (payload: unknown): Promise<boolean> => {
    if (!presenceChannelRef.current) return false;
    try {
      await presenceChannelRef.current.send({
        type: 'broadcast',
        event: 'call_invite_signal',
        payload,
      });
      return true;
    } catch (err) {
      console.error('Failed to broadcast call invite signal:', err);
      return false;
    }
  }, []);

  const triggerPartnerResponse = (triggerText?: string) => {
    setIsPartnerTyping(true);
    setTimeout(() => {
      setIsPartnerTyping(false);
      const reply = triggerText ? `Got your note: "${triggerText}".` : 'I am here with you.';
      const newMsg: Message = {
        id: `msg-${Date.now()}`,
        sender: 'partner',
        type: 'text',
        content: reply,
        timestamp: getCurrentTime(),
        date: 'Today',
        createdAt: new Date().toISOString(),
        status: 'seen',
      };
      setMessages((prev) => [...prev, newMsg]);
    }, 1500);
  };

  // Automatic 24-Hour Expiry Watchdog while conversation is loaded
  useEffect(() => {
    if (expiryTimerRef.current) {
      clearTimeout(expiryTimerRef.current);
      expiryTimerRef.current = null;
    }

    if (activeChatTheme === 'default' || !themeExpiresAt) return;

    const expiresMs = Date.parse(themeExpiresAt);
    if (isNaN(expiresMs)) return;

    const remainingMs = expiresMs - getServerNowMs();
    if (remainingMs <= 0) {
      checkAndExpireThemeIfDue();
      return;
    }

    // Clamp timeout to JS 32-bit timer max; re-check cleanly if near 24h boundary
    const waitMs = Math.min(remainingMs + 350, 2147483647);
    expiryTimerRef.current = setTimeout(() => {
      checkAndExpireThemeIfDue();
    }, waitMs);

    return () => {
      if (expiryTimerRef.current) {
        clearTimeout(expiryTimerRef.current);
        expiryTimerRef.current = null;
      }
    };
  }, [activeChatTheme, themeExpiresAt, getServerNowMs, checkAndExpireThemeIfDue]);

  // Open Surprise -> records per-user view & activates 24h shared romantic theme
  const openMonthsarySurprise = useCallback(async (): Promise<boolean> => {
    const currentSurprise = activeSurpriseRef.current;
    if (!authUser || !currentSurprise) {
      setShouldShowSurprisePopup(false);
      return false;
    }

    setIsOpeningSurprise(true);

    if (!isSupabaseConfigured) {
      const demoConvId = connection?.conversation_id || 'demo-conversation';
      const storageKey = `miu_demo_surprise_${demoConvId}`;
      const viewKey = `miu_demo_surprise_view_${demoConvId}_${authUser.id}`;
      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      const updated: ConversationSurprise =
        currentSurprise.status === 'pending'
          ? {
              ...currentSurprise,
              status: 'active',
              activated_by: authUser.id,
              activated_at: nowIso,
              expires_at: expiresIso,
            }
          : currentSurprise;

      try {
        localStorage.setItem(storageKey, JSON.stringify(updated));
        localStorage.setItem(viewKey, nowIso);
      } catch {
        // Ignore storage errors
      }

      setActiveSurprise(updated);
      if (updated.status === 'active') {
        setActiveChatTheme(updated.theme_key || 'monthsary_rose');
        setThemeExpiresAt(updated.expires_at || expiresIso);
      }
      setShouldShowSurprisePopup(false);
      setIsOpeningSurprise(false);
      return true;
    }

    try {
      const { data, error } = await supabase.rpc('open_conversation_surprise', {
        p_surprise_id: currentSurprise.id,
      });

      if (error || !data) {
        console.error('Error opening monthsary surprise:', error);
        setShouldShowSurprisePopup(false);
        return false;
      }

      applySurprisePayload(data);
      setShouldShowSurprisePopup(false);

      // Broadcast instant theme sync to partner's active device
      if (presenceChannelRef.current && connection?.conversation_id) {
        presenceChannelRef.current.send({
          type: 'broadcast',
          event: 'theme_sync',
          payload: {
            conversationId: connection.conversation_id,
            activeTheme: data.active_theme,
            expiresAt: data.theme_expires_at,
            surprise: data.surprise,
            status: data.surprise?.status,
            serverNow: data.server_now,
          },
        });
      }

      return true;
    } catch (err) {
      console.error('Failed to open monthsary surprise:', err);
      setShouldShowSurprisePopup(false);
      return false;
    } finally {
      setIsOpeningSurprise(false);
    }
  }, [authUser, connection?.conversation_id, applySurprisePayload]);

  // Dismiss Surprise Popup without resetting or disturbing partner's popup state
  const dismissMonthsarySurprise = useCallback(async () => {
    const currentSurprise = activeSurpriseRef.current;
    setShouldShowSurprisePopup(false);
    if (!authUser || !currentSurprise) return;

    if (!isSupabaseConfigured) {
      const demoConvId = connection?.conversation_id || 'demo-conversation';
      try {
        localStorage.setItem(
          `miu_demo_surprise_view_${demoConvId}_${authUser.id}`,
          new Date().toISOString()
        );
      } catch {
        // Ignore
      }
      return;
    }

    try {
      await supabase.rpc('dismiss_conversation_surprise', {
        p_surprise_id: currentSurprise.id,
      });
    } catch (err) {
      console.warn('Error dismissing monthsary surprise:', err);
    }
  }, [authUser, connection?.conversation_id]);

  // Compute active user profile for UI
  const activeUserProfile: UserProfile = {
    name: authUser?.display_name || initialUserProfile.name,
    handle: authUser?.username ? `@${authUser.username}` : initialUserProfile.handle,
    avatar: authUser?.avatar_url || initialUserProfile.avatar,
    bio: authUser?.bio || initialUserProfile.bio,
    phone: '',
  };

  return (
    <ChatContext.Provider
      value={{
        messages,
        hasMoreMessages,
        isLoadingOlder,
        isInitialLoading,
        loadOlderMessages,
        partner: authPartner || initialPartnerProfile,
        user: activeUserProfile,
        isPartnerTyping,
        unreadCount,
        callState,
        sendMessage,
        deleteMessage,
        deleteForEveryone,
        editMessage,
        addReaction,
        markViewOnceAsViewed,
        markAllAsRead,
        clearChat,
        sendQuickInteraction,
        startCall,
        endCall,
        registerCallSignalListener,
        sendCallInviteSignal,
        triggerPartnerResponse,
        activeViewOnceMedia,
        setActiveViewOnceMedia,
        broadcastTyping,
        uploadMediaFile,
        uploadMediaWithResult,
        fetchConversationMediaPage,
        markChatAsSeen,
        activeChatTheme,
        activeSurprise,
        shouldShowSurprisePopup,
        themeExpiresAt,
        isOpeningSurprise,
        openMonthsarySurprise,
        dismissMonthsarySurprise,
        checkAndExpireThemeIfDue,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
};

export const useChat = () => {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error('useChat must be used within a ChatProvider');
  }
  return context;
};
