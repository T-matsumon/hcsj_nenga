/**
 * Cloudflare Durable Object for a single 放置めくり online room.
 * Uses SQLite storage + WebSocket Hibernation API (Workers Free plan compatible).
 */

import { DurableObject } from 'cloudflare:workers';
import poems from '../data/hyakunin_isshu.json';
import { RoomCore } from './roomLogic.js';

const BOT_STEP_DELAY_MS = 1050;
const IDLE_CLEANUP_MS = 2 * 60 * 60 * 1000;
const STALE_ROOM_MS = 6 * 60 * 60 * 1000;

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async ensureRoom(fallbackCode = 'ROOM00') {
    if (this.room) return this.room;
    const saved = await this.ctx.storage.get('room');
    if (saved) {
      this.room = RoomCore.fromJSON(saved, poems);
    } else {
      this.room = new RoomCore(fallbackCode, poems);
    }
    return this.room;
  }

  async saveRoom() {
    if (!this.room) return;
    await this.ctx.storage.put('room', this.room.toJSON());
  }

  async scheduleNextAlarm() {
    const room = await this.ensureRoom();
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) {
      await this.ctx.storage.setAlarm(Date.now() + IDLE_CLEANUP_MS);
      return;
    }
    if (room.isBotTurn()) {
      await this.ctx.storage.setAlarm(Date.now() + BOT_STEP_DELAY_MS);
      return;
    }
    await this.ctx.storage.setAlarm(room.updatedAt + STALE_ROOM_MS);
  }

  sendToSocket(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // socket may already be closed
    }
  }

  broadcastShared(payload) {
    const encoded = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(encoded);
      } catch {
        // ignore broken sockets
      }
    }
  }

  broadcastState() {
    if (!this.room) return;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() || {};
      const snapshot = this.room.getPublicSnapshot(att.clientId || null);
      this.sendToSocket(ws, snapshot);
    }
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname.endsWith('/init')) {
      const body = await request.json().catch(() => ({}));
      const roomCode = body.roomCode || 'ROOM00';
      const existing = await this.ctx.storage.get('room');
      if (existing) {
        return Response.json({ exists: true, roomCode: existing.roomCode }, { status: 409 });
      }
      this.room = new RoomCore(roomCode, poems, {
        maxPlayers: body.maxPlayers ?? 4,
        deckSize: body.deckSize ?? 100,
        rules: body.rules ?? undefined,
      });
      await this.saveRoom();
      await this.ctx.storage.setAlarm(Date.now() + IDLE_CLEANUP_MS);
      return Response.json({ ok: true, roomCode: this.room.roomCode });
    }

    if (request.method === 'GET' && url.pathname.endsWith('/summary')) {
      const existing = await this.ctx.storage.get('room');
      if (!existing) {
        return Response.json({ exists: false }, { status: 404 });
      }
      const room = await this.ensureRoom(existing.roomCode);
      return Response.json({ exists: true, ...room.getSummary() });
    }

    const upgrade = request.headers.get('Upgrade');
    if (upgrade && upgrade.toLowerCase() === 'websocket') {
      const parts = url.pathname.split('/').filter(Boolean);
      const codeFromUrl = parts[parts.length - 1] || 'ROOM00';
      await this.ensureRoom(codeFromUrl);

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ clientId: null });

      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws, rawMessage) {
    if (rawMessage === 'ping') {
      ws.send('pong');
      return;
    }

    let msg;
    try {
      msg = JSON.parse(typeof rawMessage === 'string' ? rawMessage : new TextDecoder().decode(rawMessage));
    } catch {
      this.sendToSocket(ws, { type: 'error', message: 'Invalid JSON payload' });
      return;
    }

    const room = await this.ensureRoom();
    const att = ws.deserializeAttachment() || {};
    const clientId = att.clientId;

    if (msg.type === 'join') {
      const joinId = String(msg.clientId || '').trim().slice(0, 64);
      if (!joinId) {
        this.sendToSocket(ws, { type: 'error', message: 'clientIdが必要です' });
        return;
      }
      ws.serializeAttachment({ clientId: joinId });
      const res = room.joinClient({
        clientId: joinId,
        name: msg.name,
        character: msg.character,
        colorIndex: msg.colorIndex,
      });
      if (!res.ok) {
        this.sendToSocket(ws, { type: 'error', message: res.error });
        return;
      }
      await this.saveRoom();
      this.broadcastState();
      await this.scheduleNextAlarm();
      return;
    }

    if (!clientId) {
      this.sendToSocket(ws, { type: 'error', message: '先にルームへ参加してください' });
      return;
    }

    let res = { ok: false, error: '未対応の操作です' };
    let emitDrawAction = null;
    let emitStampEvent = null;

    switch (msg.type) {
      case 'update_profile':
        res = room.updateProfile(clientId, {
          name: msg.name,
          character: msg.character,
          colorIndex: msg.colorIndex,
        });
        break;
      case 'update_settings':
        res = room.updateSettings(clientId, {
          maxPlayers: msg.maxPlayers,
          deckSize: msg.deckSize,
          rules: msg.rules,
        });
        break;
      case 'add_bot':
        res = room.addBot(clientId, { character: msg.character });
        break;
      case 'remove_seat':
        res = room.removeSeat(clientId, msg.targetId);
        break;
      case 'start_game':
        res = room.startGame(clientId);
        break;
      case 'draw':
        res = room.performDraw(clientId);
        if (res.ok) emitDrawAction = res.action;
        break;
      case 'force_draw':
        res = room.performDraw(clientId, { isForceDraw: true });
        if (res.ok) emitDrawAction = res.action;
        break;
      case 'stamp':
        res = room.sendStamp(clientId, msg.stampId);
        if (res.ok) emitStampEvent = res.event;
        break;
      case 'rematch':
        res = room.rematch(clientId);
        break;
      case 'back_to_lobby':
        res = room.backToLobby(clientId);
        break;
      default:
        break;
    }

    if (!res.ok) {
      if (!res.cooldown) {
        this.sendToSocket(ws, { type: 'error', message: res.error });
      }
      return;
    }

    await this.saveRoom();

    if (emitStampEvent) {
      this.broadcastShared(emitStampEvent);
      return;
    }

    if (emitDrawAction) {
      this.broadcastShared({ type: 'draw_event', action: emitDrawAction });
    }
    this.broadcastState();
    await this.scheduleNextAlarm();
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment() || {};
    if (!att.clientId) return;

    // Only mark disconnected if no other active socket carries this same clientId
    const otherLive = this.ctx.getWebSockets().some((s) => {
      if (s === ws) return false;
      const otherAtt = s.deserializeAttachment() || {};
      return otherAtt.clientId === att.clientId;
    });
    if (otherLive) return;

    const room = await this.ensureRoom();
    if (room.disconnectClient(att.clientId)) {
      await this.saveRoom();
      this.broadcastState();
    }
    await this.scheduleNextAlarm();
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }

  async alarm() {
    const room = await this.ensureRoom();
    const sockets = this.ctx.getWebSockets();

    if (sockets.length === 0) {
      if (Date.now() - room.updatedAt >= IDLE_CLEANUP_MS) {
        await this.ctx.storage.deleteAll();
        this.room = null;
        return;
      }
      await this.ctx.storage.setAlarm(Date.now() + IDLE_CLEANUP_MS);
      return;
    }

    if (room.isBotTurn()) {
      const res = room.performDraw(null, { isBotStep: true });
      if (res.ok) {
        await this.saveRoom();
        this.broadcastShared({ type: 'draw_event', action: res.action });
        this.broadcastState();
      }
      await this.scheduleNextAlarm();
      return;
    }

    if (Date.now() - room.updatedAt >= STALE_ROOM_MS) {
      this.broadcastShared({
        type: 'error',
        message: '長時間操作がなかったためルームを終了しました',
      });
      for (const ws of sockets) {
        try {
          ws.close(1000, 'room_timeout');
        } catch {
          // ignore already closed socket
        }
      }
      await this.ctx.storage.deleteAll();
      this.room = null;
      return;
    }

    await this.scheduleNextAlarm();
  }
}
