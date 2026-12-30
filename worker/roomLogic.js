/**
 * Pure room state & authoritative multiplayer game controller.
 * Zero Cloudflare runtime imports so it can be unit-tested directly in Node 22
 * and used by scripts/local_online_server.mjs.
 */

import {
  DEFAULT_DECK_SIZE,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  STAMP_COOLDOWN_MS,
  getStampById,
  getStampSide,
  normalizeDeckSize,
} from '../js/constants.js';
import { getEndReaction, getOpponentReaction } from '../js/dialogue.js';
import {
  DEFAULT_RULES,
  buildDeck,
  createGameState,
  drawCard,
  getMatchHighlights,
  getRankings,
} from '../js/engine.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_LOG_ENTRIES = 100;

export function generateRoomCode(rng = Math.random) {
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += ROOM_CODE_ALPHABET[Math.floor(rng() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

function sanitizeName(raw, fallback = '主将') {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
    .slice(0, 16);
  return cleaned || fallback;
}

function sanitizeCharacter(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const icon = typeof raw.icon === 'string' && raw.icon.startsWith('assets/characters/') ? raw.icon : null;
  if (!icon) return null;
  return {
    id: String(raw.id || '').slice(0, 32),
    name: String(raw.name || '副将').slice(0, 32),
    rarity: String(raw.rarity || '').slice(0, 16),
    job: String(raw.job || 'その他').slice(0, 16),
    icon,
  };
}

function clampMaxPlayers(val, minAllowed = MIN_PLAYERS) {
  const n = Math.round(Number(val));
  const safeMin = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, minAllowed));
  if (!Number.isFinite(n)) return Math.max(safeMin, 4);
  return Math.max(safeMin, Math.min(MAX_PLAYERS, n));
}

function formatOutcomeText(action) {
  const name = action.playerName;
  if (action.outcomeType === 'semimaru') {
    return `蝉丸！！全員の手札（計${action.totalDumped}枚）が場へ没収！`;
  }
  if (action.outcomeType === 'bozu') {
    return action.lostCount > 0
      ? `坊主… ${name}の手札 ${action.lostCount}枚 が場へ！`
      : `坊主！ ${name}は手札ゼロでセーフ`;
  }
  if (action.outcomeType === 'hime') {
    const extra = action.extraTurn ? '（もう1枚！）' : '';
    return action.fieldTaken > 0
      ? `姫！ ${name}が場の ${action.fieldTaken}枚＋姫 を総取り！${extra}`
      : `姫！ ${name}が 1枚 獲得！${extra}`;
  }
  if (action.outcomeType === 'emperor') {
    const extra = action.extraTurn ? '（帝でもう1枚！）' : '';
    return `帝（殿）！ ${name}が 1枚 獲得！${extra}`;
  }
  return `殿！ ${name}が 1枚 獲得`;
}

export class RoomCore {
  constructor(roomCode, poems, options = {}) {
    this.roomCode = normalizeRoomCode(roomCode) || generateRoomCode();
    this.poems = Array.isArray(poems) ? poems : [];
    const now = Date.now();
    this.createdAt = options.createdAt ?? now;
    this.updatedAt = options.updatedAt ?? now;
    this.phase = options.phase ?? 'lobby'; // 'lobby' | 'playing' | 'finished'
    this.hostId = options.hostId ?? null;
    this.maxPlayers = clampMaxPlayers(options.maxPlayers ?? 4, MIN_PLAYERS);
    this.deckSize = normalizeDeckSize(options.deckSize ?? DEFAULT_DECK_SIZE);
    this.rules = {
      semimaruRule: options.rules?.semimaruRule ?? DEFAULT_RULES.semimaruRule,
      himeExtraTurn: options.rules?.himeExtraTurn ?? DEFAULT_RULES.himeExtraTurn,
      emperorExtraTurn: options.rules?.emperorExtraTurn ?? DEFAULT_RULES.emperorExtraTurn,
    };
    this.seats = Array.isArray(options.seats) ? options.seats : [];
    this.spectators = Array.isArray(options.spectators) ? options.spectators : [];
    this.game = options.game ?? null;
    this.speechByPlayer = options.speechByPlayer ?? {};
    this.deltaByPlayer = options.deltaByPlayer ?? {};
    this.lastStampByPlayer = options.lastStampByPlayer ?? {};
    this.logHistory = Array.isArray(options.logHistory) ? options.logHistory : [];
    this.botCounter = Number.isInteger(options.botCounter) ? options.botCounter : 0;
  }

  toJSON() {
    return {
      roomCode: this.roomCode,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      phase: this.phase,
      hostId: this.hostId,
      maxPlayers: this.maxPlayers,
      deckSize: this.deckSize,
      rules: this.rules,
      seats: this.seats,
      spectators: this.spectators,
      game: this.game,
      speechByPlayer: this.speechByPlayer,
      deltaByPlayer: this.deltaByPlayer,
      lastStampByPlayer: this.lastStampByPlayer,
      logHistory: this.logHistory,
      botCounter: this.botCounter,
    };
  }

  static fromJSON(data, poems) {
    return new RoomCore(data.roomCode, poems, data);
  }

  touch() {
    this.updatedAt = Date.now();
  }

  ensureHost() {
    const current = this.seats.find((s) => s.id === this.hostId && s.isHuman && s.connected);
    if (current) return;
    const nextConnected = this.seats.find((s) => s.isHuman && s.connected);
    if (nextConnected) {
      this.hostId = nextConnected.id;
      return;
    }
    const nextHuman = this.seats.find((s) => s.isHuman);
    this.hostId = nextHuman ? nextHuman.id : null;
  }

  pickFreeColorIndex(preferred, excludeSeatId = null) {
    const used = new Set();
    for (const s of this.seats) {
      if (excludeSeatId && s.id === excludeSeatId) continue;
      used.add(s.colorIndex);
    }
    const pref = Number(preferred);
    if (Number.isInteger(pref) && pref >= 0 && pref < PLAYER_COLORS.length && !used.has(pref)) {
      return pref;
    }
    for (let i = 0; i < PLAYER_COLORS.length; i += 1) {
      if (!used.has(i)) return i;
    }
    return this.seats.length % PLAYER_COLORS.length;
  }

  findClientSeat(clientId) {
    return this.seats.find((s) => s.id === clientId) ?? null;
  }

  findSpectator(clientId) {
    return this.spectators.find((s) => s.id === clientId) ?? null;
  }

  joinClient({ clientId, name, character = null, colorIndex } = {}) {
    const id = String(clientId || '').trim().slice(0, 64);
    if (!id) return { ok: false, error: 'Invalid clientId' };

    const cleanName = sanitizeName(name);
    const cleanChar = sanitizeCharacter(character);

    // Reconnect existing seat
    const existingSeat = this.findClientSeat(id);
    if (existingSeat) {
      existingSeat.connected = true;
      if (name !== undefined) existingSeat.name = cleanName;
      if (character !== undefined) existingSeat.character = cleanChar;
      if (this.phase === 'lobby' && colorIndex !== undefined) {
        existingSeat.colorIndex = this.pickFreeColorIndex(colorIndex, existingSeat.id);
      }
      this.ensureHost();
      this.touch();
      return { ok: true, role: 'player', reconnected: true };
    }

    // Reconnect existing spectator
    const existingSpec = this.findSpectator(id);
    if (existingSpec) {
      existingSpec.connected = true;
      existingSpec.name = cleanName;
      if (character !== undefined) existingSpec.character = cleanChar;
      this.touch();
      return { ok: true, role: 'spectator', reconnected: true };
    }

    // New player joins seat if lobby has space
    if (this.phase === 'lobby' && this.seats.length < this.maxPlayers) {
      const seat = {
        id,
        name: cleanName,
        isHuman: true,
        isBot: false,
        connected: true,
        character: cleanChar,
        colorIndex: this.pickFreeColorIndex(colorIndex),
      };
      this.seats.push(seat);
      this.ensureHost();
      this.touch();
      return { ok: true, role: 'player', reconnected: false };
    }

    // Otherwise join as spectator
    this.spectators.push({
      id,
      name: cleanName,
      character: cleanChar,
      connected: true,
    });
    this.touch();
    return { ok: true, role: 'spectator', reconnected: false };
  }

  disconnectClient(clientId) {
    const id = String(clientId || '').trim();
    if (!id) return false;

    const seatIdx = this.seats.findIndex((s) => s.id === id);
    if (seatIdx >= 0) {
      if (this.phase === 'lobby') {
        this.seats.splice(seatIdx, 1);
      } else {
        this.seats[seatIdx].connected = false;
      }
      this.ensureHost();
      this.touch();
      return true;
    }

    const specIdx = this.spectators.findIndex((s) => s.id === id);
    if (specIdx >= 0) {
      this.spectators.splice(specIdx, 1);
      this.touch();
      return true;
    }
    return false;
  }

  updateProfile(clientId, { name, character, colorIndex } = {}) {
    const seat = this.findClientSeat(clientId);
    if (seat) {
      if (name !== undefined) seat.name = sanitizeName(name, seat.name);
      if (character !== undefined) seat.character = sanitizeCharacter(character);
      if (this.phase === 'lobby' && colorIndex !== undefined) {
        const pref = Number(colorIndex);
        if (Number.isInteger(pref) && pref >= 0 && pref < PLAYER_COLORS.length) {
          const takenByOther = this.seats.some((s) => s.id !== seat.id && s.colorIndex === pref);
          if (takenByOther) {
            return { ok: false, error: 'その色はほかのプレイヤーが使用中です' };
          }
          seat.colorIndex = pref;
        }
      }
      // Keep matching game player metadata fresh if playing/finished
      if (this.game) {
        const gp = this.game.players.find((p) => p.id === seat.id);
        if (gp) {
          gp.name = seat.name;
          gp.character = seat.character;
          gp.colorIndex = seat.colorIndex;
        }
      }
      this.touch();
      return { ok: true };
    }

    const spec = this.findSpectator(clientId);
    if (spec) {
      if (name !== undefined) spec.name = sanitizeName(name, spec.name);
      if (character !== undefined) spec.character = sanitizeCharacter(character);
      this.touch();
      return { ok: true };
    }

    return { ok: false, error: '参加者が見つかりません' };
  }

  updateSettings(clientId, { maxPlayers, deckSize, rules } = {}) {
    if (clientId !== this.hostId) return { ok: false, error: 'ホストのみ設定を変更できます' };
    if (this.phase !== 'lobby') return { ok: false, error: '対局中は設定を変更できません' };

    if (maxPlayers !== undefined) {
      this.maxPlayers = clampMaxPlayers(maxPlayers, Math.max(MIN_PLAYERS, this.seats.length));
    }
    if (deckSize !== undefined) {
      this.deckSize = normalizeDeckSize(deckSize);
    }
    if (rules && typeof rules === 'object') {
      if (typeof rules.semimaruRule === 'boolean') this.rules.semimaruRule = rules.semimaruRule;
      if (typeof rules.himeExtraTurn === 'boolean') this.rules.himeExtraTurn = rules.himeExtraTurn;
      if (typeof rules.emperorExtraTurn === 'boolean') this.rules.emperorExtraTurn = rules.emperorExtraTurn;
    }
    this.touch();
    return { ok: true };
  }

  addBot(clientId, { character } = {}) {
    if (clientId !== this.hostId) return { ok: false, error: 'ホストのみCPUを追加できます' };
    if (this.phase !== 'lobby') return { ok: false, error: '待機中のみCPUを追加できます' };
    if (this.seats.length >= this.maxPlayers) {
      return { ok: false, error: 'ルーム定員に達しています' };
    }

    const cleanChar = sanitizeCharacter(character);
    this.botCounter += 1;
    const botSeat = {
      id: `bot-${this.botCounter}`,
      name: cleanChar ? cleanChar.name : `CPU副将 ${this.botCounter}`,
      isHuman: false,
      isBot: true,
      connected: true,
      character: cleanChar,
      colorIndex: this.pickFreeColorIndex(undefined),
    };
    this.seats.push(botSeat);
    this.touch();
    return { ok: true, bot: botSeat };
  }

  removeSeat(clientId, targetId) {
    if (clientId !== this.hostId) return { ok: false, error: 'ホストのみ操作できます' };
    if (this.phase !== 'lobby') return { ok: false, error: '待機中のみ操作できます' };
    if (targetId === clientId) return { ok: false, error: 'ホスト自身は削除できません' };

    const idx = this.seats.findIndex((s) => s.id === targetId);
    if (idx < 0) return { ok: false, error: '対象が見つかりません' };
    const target = this.seats[idx];
    if (target.isHuman && target.connected) {
      return { ok: false, error: '接続中のプレイヤーは削除できません' };
    }
    this.seats.splice(idx, 1);
    this.ensureHost();
    this.touch();
    return { ok: true };
  }

  startGame(clientId, rng = Math.random) {
    if (clientId !== this.hostId) return { ok: false, error: 'ホストのみ対局を開始できます' };
    if (this.phase !== 'lobby') return { ok: false, error: 'すでに対局が始まっています' };
    if (this.seats.length < MIN_PLAYERS) {
      return { ok: false, error: `対局には最低${MIN_PLAYERS}人必要です（CPU追加も可）` };
    }

    const deck = buildDeck(this.poems, this.deckSize, this.rules, rng);
    this.game = createGameState({
      players: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        isHuman: s.isHuman,
        isBot: s.isBot,
        colorIndex: s.colorIndex,
        character: s.character,
      })),
      deck,
      rules: this.rules,
    });
    this.phase = 'playing';
    this.speechByPlayer = {};
    this.deltaByPlayer = {};
    this.logHistory = [];
    this.touch();
    return { ok: true };
  }

  performDraw(actorId = null, { isBotStep = false, isForceDraw = false } = {}) {
    if (this.phase !== 'playing' || !this.game || this.game.finished) {
      return { ok: false, error: '現在は札をめくれません' };
    }

    const active = this.game.players[this.game.turnIndex];
    const seat = this.findClientSeat(active.id);

    if (isBotStep) {
      if (active.isHuman) {
        return { ok: false, error: '人間のターンです' };
      }
    } else if (isForceDraw) {
      if (actorId !== this.hostId) {
        return { ok: false, error: 'ホストのみ代理めくりできます' };
      }
      if (seat && seat.isHuman && seat.connected) {
        return { ok: false, error: '接続中のプレイヤーの代理めくりはできません' };
      }
    } else {
      if (!active.isHuman || active.id !== actorId) {
        return { ok: false, error: 'あなたのターンではありません' };
      }
    }

    const action = drawCard(this.game);
    if (!action) {
      this.phase = 'finished';
      return { ok: false, error: '山札がありません' };
    }

    this.deltaByPlayer = action.playerDeltas;

    // Generate CPU speech reactions
    if (!action.isHuman) {
      const actorObj = this.game.players[action.playerIndex];
      this.speechByPlayer[actorObj.id] = getOpponentReaction(actorObj.character, action);
    } else if (action.outcomeType === 'semimaru') {
      for (const p of this.game.players) {
        if (!p.isHuman) {
          this.speechByPlayer[p.id] = getOpponentReaction(p.character, action);
        }
      }
    }

    const logEntry = {
      turn: action.turn,
      playerId: action.playerId,
      playerName: action.playerName,
      playerColorIndex: action.playerColorIndex,
      outcomeType: action.outcomeType,
      cardNumber: action.card.number,
      poet: action.card.poet,
      text: formatOutcomeText(action),
    };
    this.logHistory.unshift(logEntry);
    if (this.logHistory.length > MAX_LOG_ENTRIES) {
      this.logHistory.length = MAX_LOG_ENTRIES;
    }
    this.game.history = [];

    if (this.game.finished) {
      this.phase = 'finished';
    }

    this.touch();
    return { ok: true, action };
  }

  isBotTurn() {
    if (this.phase !== 'playing' || !this.game || this.game.finished) return false;
    const active = this.game.players[this.game.turnIndex];
    return Boolean(active && !active.isHuman);
  }

  sendStamp(clientId, stampId, nowMs = Date.now()) {
    const stamp = getStampById(stampId);
    if (!stamp) return { ok: false, error: '無効なスタンプです' };

    const seatIdx = this.seats.findIndex((s) => s.id === clientId);
    let sender = null;
    let colorIndex = 0;
    let side = 'left';

    if (seatIdx >= 0) {
      sender = this.seats[seatIdx];
      colorIndex = sender.colorIndex;
      side = getStampSide(seatIdx);
    } else {
      const specIdx = this.spectators.findIndex((s) => s.id === clientId);
      if (specIdx >= 0) {
        sender = this.spectators[specIdx];
        colorIndex = (this.seats.length + specIdx) % PLAYER_COLORS.length;
        side = getStampSide(this.seats.length + specIdx);
      }
    }

    if (!sender) return { ok: false, error: 'ルームに参加していません' };

    const lastTs = this.lastStampByPlayer[clientId] ?? 0;
    if (nowMs - lastTs < STAMP_COOLDOWN_MS) {
      return { ok: false, error: '少し待ってから押してください', cooldown: true };
    }

    this.lastStampByPlayer[clientId] = nowMs;
    this.touch();

    return {
      ok: true,
      event: {
        type: 'stamp',
        stampId: stamp.id,
        label: stamp.label,
        icon: stamp.icon,
        tone: stamp.tone,
        playerId: sender.id,
        playerName: sender.name,
        character: sender.character ?? null,
        colorIndex,
        side,
        ts: nowMs,
      },
    };
  }

  rematch(clientId, rng = Math.random) {
    if (clientId !== this.hostId) return { ok: false, error: 'ホストのみ再戦できます' };
    if (this.phase !== 'finished') return { ok: false, error: 'まだ終局していません' };
    if (this.seats.length < MIN_PLAYERS) {
      return { ok: false, error: `再戦には最低${MIN_PLAYERS}人必要です` };
    }

    // Reuse lobby start logic directly on current seats
    this.phase = 'lobby';
    return this.startGame(clientId, rng);
  }

  backToLobby(clientId) {
    if (clientId !== this.hostId) return { ok: false, error: 'ホストのみ待機画面に戻せます' };
    this.phase = 'lobby';
    this.game = null;
    this.speechByPlayer = {};
    this.deltaByPlayer = {};
    this.logHistory = [];

    // Drop disconnected humans and promote waiting spectators into free seats
    this.seats = this.seats.filter((s) => s.isBot || s.connected);
    const remainingSpecs = [];
    for (const spec of this.spectators) {
      if (spec.connected && this.seats.length < this.maxPlayers) {
        this.seats.push({
          id: spec.id,
          name: spec.name,
          isHuman: true,
          isBot: false,
          connected: true,
          character: spec.character,
          colorIndex: this.pickFreeColorIndex(undefined),
        });
      } else if (spec.connected) {
        remainingSpecs.push(spec);
      }
    }
    this.spectators = remainingSpecs;
    this.ensureHost();
    this.touch();
    return { ok: true };
  }

  getSummary() {
    return {
      exists: this.seats.length > 0 || this.phase !== 'lobby',
      roomCode: this.roomCode,
      phase: this.phase,
      seatCount: this.seats.length,
      maxPlayers: this.maxPlayers,
      deckSize: this.deckSize,
    };
  }

  getPublicSnapshot(forClientId = null) {
    let publicGame = null;
    if (this.game) {
      const seatConnMap = new Map(this.seats.map((s) => [s.id, s.connected]));
      const rankings = this.game.finished
        ? getRankings(this.game).map((r) => ({
            rank: r.rank,
            count: r.count,
            player: {
              id: r.player.id,
              name: r.player.name,
              isHuman: r.player.isHuman,
              isBot: r.player.isBot,
              colorIndex: r.player.colorIndex,
              character: r.player.character,
              quote: r.player.isHuman
                ? r.rank === 1
                  ? 'お見事な運気でした！'
                  : '次はきっと姫が来てくれます！'
                : getEndReaction(r.player.character, r.rank === 1),
            },
          }))
        : null;
      const highlights = this.game.finished ? getMatchHighlights(this.game) : null;

      publicGame = {
        rules: this.game.rules,
        initialDeckSize: this.game.initialDeckSize ?? this.deckSize,
        deckCount: this.game.deck.length,
        fieldCount: this.game.field.length,
        turnIndex: this.game.turnIndex,
        turnCount: this.game.turnCount,
        finished: this.game.finished,
        lastAction: this.game.lastAction,
        players: this.game.players.map((p) => ({
          id: p.id,
          name: p.name,
          isHuman: p.isHuman,
          isBot: p.isBot,
          connected: p.isBot ? true : Boolean(seatConnMap.get(p.id) ?? false),
          colorIndex: p.colorIndex,
          character: p.character,
          handCount: p.hand.length,
          stats: p.stats,
        })),
        rankings,
        highlights,
      };
    }

    const isSpectator = Boolean(forClientId && !this.seats.some((s) => s.id === forClientId));

    return {
      type: 'state',
      roomCode: this.roomCode,
      phase: this.phase,
      hostId: this.hostId,
      maxPlayers: this.maxPlayers,
      deckSize: this.deckSize,
      rules: this.rules,
      seats: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        isHuman: s.isHuman,
        isBot: s.isBot,
        connected: s.connected,
        character: s.character,
        colorIndex: s.colorIndex,
      })),
      spectatorCount: this.spectators.filter((s) => s.connected).length,
      game: publicGame,
      speechByPlayer: this.speechByPlayer,
      deltaByPlayer: this.deltaByPlayer,
      logHistory: this.logHistory,
      yourId: forClientId,
      isHost: Boolean(forClientId && forClientId === this.hostId),
      isSpectator,
    };
  }
}
