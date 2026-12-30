import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { MAX_PLAYERS, MIN_PLAYERS, STAMPS } from '../js/constants.js';
import { createGameState, drawCard, getRankings, shuffleDeck } from '../js/engine.js';
import { RoomCore, generateRoomCode, normalizeRoomCode } from '../worker/roomLogic.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const poems = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'hyakunin_isshu.json'), 'utf8'),
);

test('constants have exact 8 requested stamps including 圧勝〜♪ and どんまい', () => {
  assert.equal(STAMPS.length, 8);
  const labels = STAMPS.map((s) => s.label);
  assert.deepEqual(labels, [
    'よろしく！',
    'ナイス！',
    'ありがと！',
    'やばい…',
    '姫こい！！',
    'いただき♪',
    '圧勝〜♪',
    'どんまい',
  ]);
  assert.equal(MIN_PLAYERS, 2);
  assert.equal(MAX_PLAYERS, 8);
});

test('engine conserves all 100 cards and colorIndex across 2, 4, 6, 8 players', () => {
  for (const count of [2, 4, 6, 8]) {
    const players = Array.from({ length: count }, (_, i) => ({
      id: `p${i}`,
      name: `Player ${i + 1}`,
      isHuman: i === 0,
      colorIndex: i,
    }));
    const state = createGameState({
      players,
      deck: shuffleDeck(poems, () => 0.42),
      rules: { semimaruRule: true, himeExtraTurn: true, emperorExtraTurn: true },
    });

    while (!state.finished) {
      const action = drawCard(state);
      assert.ok(action);
      assert.equal(action.playerColorIndex, state.players[action.playerIndex].colorIndex);
      const total =
        state.deck.length +
        state.field.length +
        state.players.reduce((sum, p) => sum + p.hand.length, 0);
      assert.equal(total, 100);
    }

    const rankings = getRankings(state);
    assert.equal(rankings.length, count);
    assert.equal(rankings[0].rank, 1);
  }
});

test('RoomCore supports 2-8 players, unique colors, bots, reconnect, spectators, and host migration', () => {
  const code = generateRoomCode();
  assert.match(code, /^[A-Z0-9]{6}$/);
  assert.equal(normalizeRoomCode('ab-c 234!'), 'ABC234');

  const room = new RoomCore(code, poems, { maxPlayers: 8 });
  assert.equal(room.joinClient({ clientId: 'u1', name: 'Alice', colorIndex: 2 }).ok, true);
  assert.equal(room.hostId, 'u1');

  // u2 asks for same color 2 -> gets auto-assigned lowest free color (0)
  room.joinClient({ clientId: 'u2', name: 'Bob', colorIndex: 2 });
  assert.equal(room.seats[0].colorIndex, 2);
  assert.equal(room.seats[1].colorIndex, 0);

  // u2 cannot steal u1's color
  const badColor = room.updateProfile('u2', { colorIndex: 2 });
  assert.equal(badColor.ok, false);
  // u2 can switch to unused color 5
  assert.equal(room.updateProfile('u2', { colorIndex: 5 }).ok, true);
  assert.equal(room.seats[1].colorIndex, 5);

  // Non-host cannot add bot or change maxPlayers
  assert.equal(room.addBot('u2', {}).ok, false);
  assert.equal(room.updateSettings('u2', { maxPlayers: 6 }).ok, false);

  // Host adds 6 bots to fill 8 seats
  for (let i = 0; i < 6; i += 1) {
    const res = room.addBot('u1', {
      character: { id: `bot-${i}`, name: `副将${i}`, rarity: 'MR', job: '武将', icon: 'assets/characters/13431163.webp' },
    });
    assert.equal(res.ok, true);
  }
  assert.equal(room.seats.length, 8);
  assert.equal(new Set(room.seats.map((s) => s.colorIndex)).size, 8);

  // Cannot shrink maxPlayers below current seat count
  room.updateSettings('u1', { maxPlayers: 4 });
  assert.equal(room.maxPlayers, 8);

  // 9th client joins as spectator
  const specJoin = room.joinClient({ clientId: 'u9', name: 'Spectator' });
  assert.equal(specJoin.role, 'spectator');

  // Start game
  assert.equal(room.startGame('u1').ok, true);
  assert.equal(room.phase, 'playing');

  // Public snapshot MUST NOT expose deck array
  const pub = room.getPublicSnapshot('u1');
  assert.equal('deck' in pub.game, false);
  assert.equal(pub.game.deckCount, 100);
  assert.equal(pub.isHost, true);
  assert.equal(pub.isSpectator, false);
  assert.equal(room.getPublicSnapshot('u9').isSpectator, true);

  // Disconnect host u1 during game -> seat stays for reconnect, host migrates to u2
  room.disconnectClient('u1');
  assert.equal(room.seats.find((s) => s.id === 'u1').connected, false);
  assert.equal(room.hostId, 'u2');

  // Host u2 can force_draw for disconnected u1
  assert.equal(room.performDraw('u2', { isForceDraw: true }).ok, true);

  // Stamps: side alternates by seatIndex, cooldown enforced
  const s1 = room.sendStamp('u2', 'asshou', 10000);
  assert.equal(s1.ok, true);
  assert.equal(s1.event.label, '圧勝〜♪');
  assert.equal(s1.event.side, 'right'); // seatIndex 1 -> right
  assert.equal(s1.event.colorIndex, 5);
  assert.equal(room.sendStamp('u2', 'donmai', 10500).ok, false); // cooldown
  const s2 = room.sendStamp('u2', 'donmai', 11200);
  assert.equal(s2.ok, true);
  assert.equal(s2.event.label, 'どんまい');

  // Reconnect u1
  const recon = room.joinClient({ clientId: 'u1', name: 'Alice' });
  assert.equal(recon.reconnected, true);
  assert.equal(room.seats.find((s) => s.id === 'u1').connected, true);

  // Play to completion
  let guard = 0;
  while (room.phase === 'playing' && guard < 120) {
    guard += 1;
    const active = room.game.players[room.game.turnIndex];
    if (active.isHuman) {
      assert.equal(room.performDraw(active.id).ok, true);
    } else {
      assert.equal(room.performDraw(null, { isBotStep: true }).ok, true);
    }
  }
  assert.equal(room.phase, 'finished');
  const fin = room.getPublicSnapshot('u2');
  assert.equal(fin.game.deckCount, 0);
  assert.equal(fin.game.rankings.length, 8);

  // Rematch & backToLobby
  assert.equal(room.rematch('u2').ok, true);
  assert.equal(room.phase, 'playing');
  assert.equal(room.backToLobby('u2').ok, true);
  assert.equal(room.phase, 'lobby');
});

test('RoomCore enforces bot removal and serialization round-trip', () => {
  const room = new RoomCore('TEST99', poems, { maxPlayers: 3 });
  room.joinClient({ clientId: 'host', name: 'Host' });
  const botRes = room.addBot('host', {});
  assert.equal(botRes.ok, true);
  assert.equal(room.seats.length, 2);

  // Round-trip through JSON (simulates Durable Object SQLite storage)
  const restored = RoomCore.fromJSON(JSON.parse(JSON.stringify(room.toJSON())), poems);
  assert.equal(restored.roomCode, 'TEST99');
  assert.equal(restored.seats.length, 2);
  assert.equal(restored.removeSeat('host', botRes.bot.id).ok, true);
  assert.equal(restored.seats.length, 1);
  // Cannot start with only 1 player
  assert.equal(restored.startGame('host').ok, false);
});
