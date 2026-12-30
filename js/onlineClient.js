/**
 * Browser client for 放置めくり online rooms (Cloudflare Workers + Durable Objects).
 */

const CLIENT_ID_KEY = 'hcsj_online_client_id';
const PING_INTERVAL_MS = 25000;
const MAX_RECONNECT_ATTEMPTS = 5;

export function getOrCreateClientId() {
  try {
    let existing = window.sessionStorage.getItem(CLIENT_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    existing = `c-${randomPart}`;
    window.sessionStorage.setItem(CLIENT_ID_KEY, existing);
    return existing;
  } catch {
    return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export async function detectOnlineBackend(baseUrl = '') {
  const prefix = String(baseUrl || '').replace(/\/+$/, '');
  if (
    !prefix &&
    typeof window !== 'undefined' &&
    window.location.hostname.toLowerCase().endsWith('.github.io')
  ) {
    return { available: false };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2200);
  try {
    const res = await fetch(`${prefix}/api/health`, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return { available: false };
    const data = await res.json().catch(() => null);
    if (data && data.ok === true) {
      return {
        available: true,
        mode: data.mode || 'workers',
        maxPlayers: data.maxPlayers || 8,
      };
    }
    return { available: false };
  } catch {
    return { available: false };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function createOnlineRoom({ maxPlayers = 4, deckSize = 100, rules } = {}) {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ maxPlayers, deckSize, rules }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !data.roomCode) {
    throw new Error(data.error || 'ルームの作成に失敗しました');
  }
  return data.roomCode;
}

export async function lookupOnlineRoom(roomCode) {
  const clean = String(roomCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  if (clean.length !== 6) {
    throw new Error('6文字のルームコードを入力してください');
  }
  const res = await fetch(`/api/rooms/${encodeURIComponent(clean)}`, {
    method: 'GET',
    cache: 'no-store',
  });
  if (res.status === 404) {
    throw new Error('ルームが見つかりません。コードを確認してください');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.exists) {
    throw new Error(data.error || 'ルーム情報を取得できませんでした');
  }
  return data;
}

export class OnlineRoomClient {
  constructor(roomCode, { profile, onState, onDrawEvent, onStamp, onStatus, onError }) {
    this.roomCode = String(roomCode || '').toUpperCase();
    this.clientId = getOrCreateClientId();
    this.profile = profile || {};
    this.onState = onState || (() => {});
    this.onDrawEvent = onDrawEvent || (() => {});
    this.onStamp = onStamp || (() => {});
    this.onStatus = onStatus || (() => {});
    this.onError = onError || (() => {});

    this.ws = null;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.closedByUser = false;
  }

  connect() {
    this.closedByUser = false;
    this._openSocket();
  }

  _buildWsUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/rooms/${encodeURIComponent(this.roomCode)}`;
  }

  _openSocket() {
    this._clearTimers();
    this.onStatus(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const ws = new WebSocket(this._buildWsUrl());
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.reconnectAttempts = 0;
      this.onStatus('connected');
      this.send({
        type: 'join',
        clientId: this.clientId,
        name: this.profile.name,
        character: this.profile.character,
        colorIndex: this.profile.colorIndex,
      });
      this.pingTimer = window.setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send('ping');
        }
      }, PING_INTERVAL_MS);
    });

    ws.addEventListener('message', (evt) => {
      if (evt.data === 'pong') return;
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === 'state') {
        this.onState(msg);
      } else if (msg.type === 'draw_event' && msg.action) {
        this.onDrawEvent(msg.action);
      } else if (msg.type === 'stamp') {
        this.onStamp(msg);
      } else if (msg.type === 'error') {
        this.onError(msg.message || '通信エラーが発生しました');
      }
    });

    ws.addEventListener('close', (evt) => {
      this._clearPing();
      if (evt && evt.code === 1000 && evt.reason === 'room_timeout') {
        this.closedByUser = true;
        this.onStatus('closed');
        return;
      }
      if (this.closedByUser) {
        this.onStatus('closed');
        return;
      }
      if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        this.reconnectAttempts += 1;
        const waitMs = Math.min(8000, 600 * Math.pow(1.6, this.reconnectAttempts));
        this.onStatus('reconnecting');
        this.reconnectTimer = window.setTimeout(() => {
          if (!this.closedByUser) this._openSocket();
        }, waitMs);
      } else {
        this.onStatus('disconnected');
        this.onError('サーバーとの接続が切れました。もう一度入り直してください');
      }
    });

    ws.addEventListener('error', () => {
      // close event handles retry logic
    });
  }

  _clearPing() {
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  _clearTimers() {
    this._clearPing();
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  updateLocalProfile(profile) {
    this.profile = { ...this.profile, ...profile };
  }

  send(payload) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  close() {
    this.closedByUser = true;
    this._clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'user_leave');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
