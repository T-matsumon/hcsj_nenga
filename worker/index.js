/**
 * Cloudflare Workers entrypoint for 放置めくり.
 * Serves static assets via env.ASSETS and routes /api/* & /ws/* to Durable Objects.
 */

import { generateRoomCode, normalizeRoomCode } from './roomLogic.js';

export { GameRoom } from './room.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname.startsWith('/api/') && request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({
        ok: true,
        mode: 'cloudflare-workers',
        maxPlayers: 8,
      });
    }

    if (pathname === '/api/rooms' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const roomCode = generateRoomCode();
        const id = env.GAME_ROOM.idFromName(roomCode);
        const stub = env.GAME_ROOM.get(id, { locationHint: 'apac' });
        const initRes = await stub.fetch(
          new Request('https://room.internal/init', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              roomCode,
              maxPlayers: body.maxPlayers ?? 4,
              deckSize: body.deckSize ?? 100,
              rules: body.rules ?? undefined,
            }),
          }),
        );
        if (initRes.status === 200) {
          return jsonResponse({ ok: true, roomCode });
        }
      }
      return jsonResponse({ ok: false, error: 'ルームの作成に失敗しました' }, 500);
    }

    const roomInfoMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})$/);
    if (roomInfoMatch && request.method === 'GET') {
      const roomCode = normalizeRoomCode(roomInfoMatch[1]);
      if (roomCode.length !== 6) {
        return jsonResponse({ exists: false, error: '無効なルームコードです' }, 400);
      }
      const id = env.GAME_ROOM.idFromName(roomCode);
      const stub = env.GAME_ROOM.get(id, { locationHint: 'apac' });
      const sumRes = await stub.fetch(new Request('https://room.internal/summary'));
      const payload = await sumRes.json().catch(() => ({ exists: false }));
      return jsonResponse(payload, sumRes.status);
    }

    const wsMatch = pathname.match(/^\/ws\/rooms\/([A-Za-z0-9]{4,8})$/);
    if (wsMatch) {
      const upgrade = request.headers.get('Upgrade');
      if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
        return new Response('Expected Upgrade: websocket', { status: 426 });
      }
      const roomCode = normalizeRoomCode(wsMatch[1]);
      if (roomCode.length !== 6) {
        return new Response('Invalid room code', { status: 400 });
      }
      const id = env.GAME_ROOM.idFromName(roomCode);
      const stub = env.GAME_ROOM.get(id, { locationHint: 'apac' });
      // Return WebSocket 101 response directly without modifying immutable headers
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
};
