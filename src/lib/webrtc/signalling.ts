import { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { SignallingEventType, SignallingMessage, SignallingPayload } from '../../types/calling';

const VALID_EVENT_TYPES: ReadonlySet<string> = new Set<SignallingEventType>([
  'CALL_INVITE',
  'CALL_ACCEPT',
  'CALL_REJECT',
  'CALL_CANCEL',
  'CALL_END',
  'SDP_OFFER',
  'SDP_ANSWER',
  'ICE_CANDIDATE',
  'CALL_BUSY',
  'CALL_TIMEOUT',
]);

export function createSignallingEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Strictly validates an incoming Supabase Realtime signalling payload before processing.
 */
export function validateSignallingMessage(
  raw: unknown,
  expected: {
    currentUserId: string;
    partnerId: string;
    conversationId: string;
    callId?: string;
  }
): SignallingMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as Partial<SignallingMessage>;

  if (
    typeof msg.event_id !== 'string' ||
    typeof msg.call_id !== 'string' ||
    typeof msg.sender_id !== 'string' ||
    typeof msg.receiver_id !== 'string' ||
    typeof msg.conversation_id !== 'string' ||
    typeof msg.event_type !== 'string' ||
    typeof msg.timestamp !== 'string'
  ) {
    return null;
  }

  if (!VALID_EVENT_TYPES.has(msg.event_type)) return null;
  if (msg.conversation_id !== expected.conversationId) return null;
  if (msg.sender_id !== expected.partnerId || msg.sender_id === expected.currentUserId) return null;
  if (msg.receiver_id !== expected.currentUserId) return null;
  if (expected.callId && msg.call_id !== expected.callId) return null;

  return {
    event_id: msg.event_id,
    call_id: msg.call_id,
    sender_id: msg.sender_id,
    receiver_id: msg.receiver_id,
    conversation_id: msg.conversation_id,
    event_type: msg.event_type as SignallingEventType,
    timestamp: msg.timestamp,
    payload: (msg.payload && typeof msg.payload === 'object' ? msg.payload : {}) as SignallingPayload,
  };
}

/**
 * Ephemeral per-call Supabase Realtime broadcast signalling channel.
 * Subscribed strictly for the active call lifetime and removed immediately on cleanup.
 */
export class CallSignallingChannel {
  private channel: RealtimeChannel | null = null;
  private processedEventIds = new Set<string>();
  private isDestroyed = false;
  private isSubscribed = false;
  private pendingOutbound: SignallingMessage[] = [];

  private readonly callId: string;
  private readonly currentUserId: string;
  private readonly partnerId: string;
  private readonly conversationId: string;
  private readonly onMessage: (msg: SignallingMessage) => void;

  constructor(
    callId: string,
    currentUserId: string,
    partnerId: string,
    conversationId: string,
    onMessage: (msg: SignallingMessage) => void
  ) {
    this.callId = callId;
    this.currentUserId = currentUserId;
    this.partnerId = partnerId;
    this.conversationId = conversationId;
    this.onMessage = onMessage;
  }

  async subscribe(): Promise<void> {
    if (this.isDestroyed || this.channel) return;

    const channelName = `call_session_${this.callId}`;
    const channel = supabase.channel(channelName, {
      config: { broadcast: { self: false, ack: false } },
    });

    channel.on('broadcast', { event: 'call_signal' }, ({ payload }) => {
      if (this.isDestroyed) return;
      const valid = validateSignallingMessage(payload, {
        currentUserId: this.currentUserId,
        partnerId: this.partnerId,
        conversationId: this.conversationId,
        callId: this.callId,
      });
      if (!valid) return;
      if (this.processedEventIds.has(valid.event_id)) return;
      this.processedEventIds.add(valid.event_id);
      this.onMessage(valid);
    });

    this.channel = channel;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Signalling channel subscription timed out'));
        }
      }, 8000);

      channel.subscribe((status) => {
        if (settled) return;
        if (status === 'SUBSCRIBED') {
          settled = true;
          clearTimeout(timeout);
          this.isSubscribed = true;
          this.flushPendingOutbound();
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          settled = true;
          clearTimeout(timeout);
          reject(new Error(`Signalling channel error: ${status}`));
        }
      });
    });
  }

  private async flushPendingOutbound(): Promise<void> {
    if (!this.channel || !this.isSubscribed || this.isDestroyed) return;
    const queue = this.pendingOutbound.splice(0, this.pendingOutbound.length);
    for (const msg of queue) {
      await this.dispatch(msg);
    }
  }

  private async dispatch(message: SignallingMessage): Promise<void> {
    if (!this.channel || this.isDestroyed) return;
    try {
      await this.channel.send({
        type: 'broadcast',
        event: 'call_signal',
        payload: message,
      });
    } catch (err) {
      console.error('Failed to send signalling event:', message.event_type, err);
    }
  }

  async send(eventType: SignallingEventType, payload: SignallingPayload = {}): Promise<void> {
    if (this.isDestroyed) return;
    const message: SignallingMessage = {
      event_id: createSignallingEventId(),
      call_id: this.callId,
      sender_id: this.currentUserId,
      receiver_id: this.partnerId,
      conversation_id: this.conversationId,
      event_type: eventType,
      timestamp: new Date().toISOString(),
      payload,
    };

    if (!this.channel || !this.isSubscribed) {
      this.pendingOutbound.push(message);
      return;
    }

    await this.dispatch(message);
  }

  destroy(): void {
    this.isDestroyed = true;
    this.isSubscribed = false;
    this.pendingOutbound = [];
    this.processedEventIds.clear();
    if (this.channel) {
      try {
        supabase.removeChannel(this.channel);
      } catch {
        // ignore channel teardown errors
      }
      this.channel = null;
    }
  }
}
