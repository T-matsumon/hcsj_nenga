/**
 * Zero-dependency local HTTP + RFC-6455 WebSocket dev/test server.
 * Shares the exact same worker/roomLogic.js used in Cloudflare Durable Objects.
 * Pass --static-only to simulate GitHub Pages (no /api/health endpoint).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoomCore, generateRoomCode, normalizeRoomCode } from '../worker/roomLogic.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const STATIC_ONLY = process.argv.includes('--static-only');
const PORT_ARG_IDX = process.argv.indexOf('--port');
const PORT = PORT_ARG_IDX >= 0 ? Number(process.argv[PORT_ARG_IDX + 1]) : Number(process.env.PORT || 8787);

const poems = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'hyakunin_isshu.json'), 'utf8'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const rooms = new Map(); // code -> { core, sockets: Set<{ socket, clientId }>, botTimer }

function encodeWsFrame(text, opcode = 0x1) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendJson(socket, obj) {
  if (socket.destroyed) return;
  try {
    socket.write(encodeWsFrame(JSON.stringify(obj)));
  } catch {
    // ignore closed socket
  }
}

function getOrCreateRoomEntry(code) {
  const clean = normalizeRoomCode(code);
  if (!rooms.has(clean)) {
    rooms.set(clean, {
      core: new RoomCore(clean, poems),
      sockets: new Set(),
      botTimer: null,
    });
  }
  return rooms.get(clean);
}

function broadcastRoomState(entry) {
  for (const client of entry.sockets) {
    sendJson(client.socket, entry.core.getPublicSnapshot(client.clientId));
  }
}

function broadcastShared(entry, payload) {
  for (const client of entry.sockets) {
    sendJson(client.socket, payload);
  }
}

function scheduleBotStep(entry) {
  if (entry.botTimer) {
    clearTimeout(entry.botTimer);
    entry.botTimer = null;
  }
  if (entry.sockets.size === 0 || !entry.core.isBotTurn()) return;
  entry.botTimer = setTimeout(() => {
    entry.botTimer = null;
    if (!entry.core.isBotTurn()) return;
    const res = entry.core.performDraw(null, { isBotStep: true });
    if (res.ok) {
      broadcastShared(entry, { type: 'draw_event', action: res.action });
      broadcastRoomState(entry);
      scheduleBotStep(entry);
    }
  }, 850);
}

function handleRoomMessage(entry, client, rawText) {
  if (rawText === 'ping') {
    if (!client.socket.destroyed) client.socket.write(encodeWsFrame('pong'));
    return;
  }
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch {
    sendJson(client.socket, { type: 'error', message: 'Invalid JSON' });
    return;
  }

  const room = entry.core;
  if (msg.type === 'join') {
    const joinId = String(msg.clientId || '').trim().slice(0, 64);
    if (!joinId) {
      sendJson(client.socket, { type: 'error', message: 'clientId required' });
      return;
    }
    client.clientId = joinId;
    room.joinClient({
      clientId: joinId,
      name: msg.name,
      character: msg.character,
      colorIndex: msg.colorIndex,
    });
    broadcastRoomState(entry);
    scheduleBotStep(entry);
    return;
  }

  if (!client.clientId) return;

  let res = { ok: false, error: '未対応の操作です' };
  let emitDraw = null;
  let emitStamp = null;

  switch (msg.type) {
    case 'update_profile':
      res = room.updateProfile(client.clientId, {
        name: msg.name,
        character: msg.character,
        colorIndex: msg.colorIndex,
      });
      break;
    case 'update_settings':
      res = room.updateSettings(client.clientId, {
        maxPlayers: msg.maxPlayers,
        deckSize: msg.deckSize,
        rules: msg.rules,
      });
      break;
    case 'add_bot':
      res = room.addBot(client.clientId, { character: msg.character });
      break;
    case 'remove_seat':
      res = room.removeSeat(client.clientId, msg.targetId);
      break;
    case 'start_game':
      res = room.startGame(client.clientId);
      break;
    case 'draw':
      res = room.performDraw(client.clientId);
      if (res.ok) emitDraw = res.action;
      break;
    case 'force_draw':
      res = room.performDraw(client.clientId, { isForceDraw: true });
      if (res.ok) emitDraw = res.action;
      break;
    case 'stamp':
      res = room.sendStamp(client.clientId, msg.stampId);
      if (res.ok) emitStamp = res.event;
      break;
    case 'rematch':
      res = room.rematch(client.clientId);
      break;
    case 'back_to_lobby':
      res = room.backToLobby(client.clientId);
      break;
    default:
      break;
  }

  if (!res.ok) {
    if (!res.cooldown) sendJson(client.socket, { type: 'error', message: res.error });
    return;
  }
  if (emitStamp) {
    broadcastShared(entry, emitStamp);
    return;
  }
  if (emitDraw) {
    broadcastShared(entry, { type: 'draw_event', action: emitDraw });
  }
  broadcastRoomState(entry);
  scheduleBotStep(entry);
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function respondJson(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const { pathname } = url;

  if (!STATIC_ONLY && pathname === '/api/health' && req.method === 'GET') {
    respondJson(res, { ok: true, mode: 'local-dev', maxPlayers: 8 });
    return;
  }

  if (!STATIC_ONLY && pathname === '/api/rooms' && req.method === 'POST') {
    const body = await readJsonBody(req);
    let code = generateRoomCode();
    while (rooms.has(code)) code = generateRoomCode();
    rooms.set(code, {
      core: new RoomCore(code, poems, {
        maxPlayers: body.maxPlayers ?? 4,
        deckSize: body.deckSize ?? 100,
        rules: body.rules ?? undefined,
      }),
      sockets: new Set(),
      botTimer: null,
    });
    respondJson(res, { ok: true, roomCode: code });
    return;
  }

  const roomInfoMatch = !STATIC_ONLY && pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,8})$/);
  if (roomInfoMatch && req.method === 'GET') {
    const code = normalizeRoomCode(roomInfoMatch[1]);
    const entry = rooms.get(code);
    if (!entry) {
      respondJson(res, { exists: false }, 404);
      return;
    }
    respondJson(res, { exists: true, ...entry.core.getSummary() });
    return;
  }

  // Static files
  let relPath = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  if (relPath.includes('..')) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const filePath = path.join(ROOT, relPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.webp' ? 'public, max-age=3600' : 'no-store',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.on('upgrade', (req, socket) => {
  if (STATIC_ONLY) {
    socket.destroy();
    return;
  }
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const match = url.pathname.match(/^\/ws\/rooms\/([A-Za-z0-9]{4,8})$/);
  const key = req.headers['sec-websocket-key'];
  if (!match || !key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n'),
  );

  const entry = getOrCreateRoomEntry(match[1]);
  const client = { socket, clientId: null };
  entry.sockets.add(client);

  let buf = Buffer.alloc(0);

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const byte0 = buf[0];
      const byte1 = buf[1];
      const opcode = byte0 & 0x0f;
      const masked = (byte1 & 0x80) !== 0;
      let payloadLen = byte1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        payloadLen = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + payloadLen) return;

      const maskKey = masked ? buf.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const payload = Buffer.from(buf.subarray(offset, offset + payloadLen));
      buf = buf.subarray(offset + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i += 1) {
          payload[i] ^= maskKey[i % 4];
        }
      }

      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        socket.write(encodeWsFrame(payload.toString('utf8'), 0xA));
        continue;
      }
      if (opcode === 0x1) {
        handleRoomMessage(entry, client, payload.toString('utf8'));
      }
    }
  });

  const onClose = () => {
    entry.sockets.delete(client);
    if (client.clientId) {
      const stillOpen = Array.from(entry.sockets).some((c) => c.clientId === client.clientId);
      if (!stillOpen && entry.core.disconnectClient(client.clientId)) {
        broadcastRoomState(entry);
        scheduleBotStep(entry);
      }
    }
  };
  socket.on('close', onClose);
  socket.on('error', onClose);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Houchi Mekuri server listening on http://127.0.0.1:${PORT} (staticOnly=${STATIC_ONLY})`);
});
