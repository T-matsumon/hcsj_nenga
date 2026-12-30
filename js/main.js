import { renderCardBackHtml, renderKarutaCardHtml } from './cardArt.js';
import { DEFAULT_ONLINE_URL, getSavedOnlineUrl, saveOnlineUrl } from './config.js';
import {
  DEFAULT_DECK_SIZE,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PLAYER_COLORS,
  STAMPS,
  STAMP_COOLDOWN_MS,
  getPlayerColor,
  getStampById,
  getStampSide,
  normalizeDeckSize,
} from './constants.js';
import { getEndReaction, getOpponentReaction } from './dialogue.js';
import {
  buildDeck,
  createGameState,
  drawCard,
  getMatchHighlights,
  getRankings,
  shuffleDeck,
} from './engine.js';
import {
  OnlineRoomClient,
  createOnlineRoom,
  detectOnlineBackend,
  lookupOnlineRoom,
} from './onlineClient.js';
import { buildResultShareText, buildXIntentUrl } from './share.js';
import { soundFx } from './sound.js';

const SPEED_CONFIG = {
  normal: { label: 'ふつう', nextDelay: 980, flipGap: 140 },
  fast: { label: 'はやい', nextDelay: 420, flipGap: 80 },
  turbo: { label: '爆速', nextDelay: 95, flipGap: 16 },
};
const SPEED_ORDER = ['normal', 'fast', 'turbo'];

const PROFILE_STORAGE_KEY = 'hcsj_player_profile';

const appState = {
  characters: [],
  poems: [],
  // Shared profile
  playerName: '主将',
  playerIconChar: null,
  playerColorIndex: 0,
  // Mode & backend
  mode: 'offline', // 'offline' | 'online'
  onlineBackendAvailable: false,
  onlineExternalUrl: '',
  // Offline settings & game
  playerCount: 4, // 2..8
  deckSize: DEFAULT_DECK_SIZE, // 30 | 50 | 100
  opponents: [], // length up to 7
  rules: {
    semimaruRule: true,
    himeExtraTurn: false,
    emperorExtraTurn: false,
  },
  speed: 'normal',
  soundEnabled: true,
  autoPlay: false,
  game: null,
  turnTimer: null,
  flipTimer: null,
  cpuStampTimer: null,
  isAnimatingFlip: false,
  speechByPlayer: {},
  deltaByPlayer: {},
  // Online state
  onlineCreateMax: 4,
  onlineCreateDeckSize: DEFAULT_DECK_SIZE,
  onlineClient: null,
  onlineRoomState: null,
  onlineConnStatus: 'idle',
  onlineLastFlipTurn: 0,
  onlineResultShownForRoom: false,
  onlineDrawPending: false,
  onlineDrawPendingTimer: null,
  lastResultShareText: '',
  // Stamps
  lastStampSentAt: 0,
  cooldownTimer: null,
  // Modals & UI
  charModalMode: 'browse', // 'browse' | 'opponent' | 'player'
  editingSlotIndex: 0,
  poemFilter: 'all',
  currentView: 'loading', // 'loading' | 'lobby' | 'game'
  toastTimer: null,
};

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function rarityClass(rarity) {
  return rarity ? `rarity-${rarity}` : 'rarity-default';
}

function pillClass(rarity) {
  return rarity ? `pill-${rarity}` : '';
}

function colorStyleVars(colorIndex) {
  const c = getPlayerColor(colorIndex);
  return `--p-color:${c.hex};--p-soft:${c.soft};--p-text:${c.text};--p-on-light:${c.onLight};`;
}

function applyColorVars(el, colorIndex) {
  if (!el) return;
  const c = getPlayerColor(colorIndex);
  el.style.setProperty('--p-color', c.hex);
  el.style.setProperty('--p-soft', c.soft);
  el.style.setProperty('--p-text', c.text);
  el.style.setProperty('--p-on-light', c.onLight);
}

function pickRandomUnique(pool, count, excludeIds = new Set()) {
  const candidates = pool.filter((c) => !excludeIds.has(c.id));
  return shuffleDeck(candidates).slice(0, count);
}

function getOpponentColorIndex(oppSlotIdx) {
  const used = new Set([appState.playerColorIndex]);
  const assigned = [];
  let cursor = 0;
  for (let i = 0; i <= oppSlotIdx; i += 1) {
    while (used.has(cursor) && cursor < PLAYER_COLORS.length) cursor += 1;
    const chosen = cursor < PLAYER_COLORS.length ? cursor : i % PLAYER_COLORS.length;
    assigned.push(chosen);
    used.add(chosen);
  }
  return assigned[oppSlotIdx];
}

function loadSavedProfile() {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function persistProfile() {
  try {
    window.localStorage.setItem(
      PROFILE_STORAGE_KEY,
      JSON.stringify({
        name: appState.playerName,
        iconId: appState.playerIconChar?.id || null,
        colorIndex: appState.playerColorIndex,
      }),
    );
  } catch {
    // ignore storage errors
  }
}

function showToast(msg, durationMs = 2400) {
  const el = $('toast-banner');
  el.textContent = msg;
  el.classList.remove('hidden');
  if (appState.toastTimer) window.clearTimeout(appState.toastTimer);
  appState.toastTimer = window.setTimeout(() => {
    el.classList.add('hidden');
  }, durationMs);
}

function renderIconHtml(char, sizeClass = '') {
  if (!char) {
    return `<div class="icon-frame ${sizeClass} rarity-default"><span class="icon-frame-placeholder">主</span></div>`;
  }
  return `<div class="icon-frame ${sizeClass} ${rarityClass(char.rarity)}"><img src="${escapeHtml(
    char.icon,
  )}" alt="${escapeHtml(char.name)}" loading="lazy" /></div>`;
}

function clearTimers() {
  if (appState.turnTimer) {
    window.clearTimeout(appState.turnTimer);
    appState.turnTimer = null;
  }
  if (appState.flipTimer) {
    window.clearTimeout(appState.flipTimer);
    appState.flipTimer = null;
  }
  if (appState.cpuStampTimer) {
    window.clearTimeout(appState.cpuStampTimer);
    appState.cpuStampTimer = null;
  }
  if (appState.onlineDrawPendingTimer) {
    window.clearTimeout(appState.onlineDrawPendingTimer);
    appState.onlineDrawPendingTimer = null;
  }
  appState.onlineDrawPending = false;
  appState.isAnimatingFlip = false;
}

function clearStampStages() {
  const left = $('stamp-stage-left');
  const right = $('stamp-stage-right');
  if (left) left.innerHTML = '';
  if (right) right.innerHTML = '';
}

function showView(view) {
  appState.currentView = view;
  $('loading-view').classList.toggle('hidden', view !== 'loading');
  $('lobby-view').classList.toggle('hidden', view !== 'lobby');
  $('game-view').classList.toggle('hidden', view !== 'game');
}

/* ==========================================
   Header Mode CTA & Mode Switching
   ========================================== */
function updateHeaderModeCta() {
  const cta = $('btn-mode-cta');
  const badge = $('online-status-badge');
  const tabOff = $('tab-offline');
  const tabOn = $('tab-online');

  tabOff.classList.toggle('active', appState.mode === 'offline');
  tabOff.setAttribute('aria-selected', String(appState.mode === 'offline'));
  tabOn.classList.toggle('active', appState.mode === 'online');
  tabOn.setAttribute('aria-selected', String(appState.mode === 'online'));

  if (appState.onlineBackendAvailable) {
    badge.textContent = '接続OK';
    badge.className = 'mode-pill mode-pill-live';
    if (appState.mode === 'online') {
      cta.textContent = 'オフライン版はこちら';
      cta.classList.add('is-offline-cta');
    } else {
      cta.textContent = 'オンライン版はこちら';
      cta.classList.remove('is-offline-cta');
    }
  } else {
    badge.textContent = 'Cloudflare版';
    badge.className = 'mode-pill mode-pill-bridge';
    cta.textContent = 'オンライン版はこちら';
    cta.classList.remove('is-offline-cta');
  }
}

function switchToOfflineMode() {
  if (appState.onlineClient) {
    appState.onlineClient.close();
    appState.onlineClient = null;
    appState.onlineRoomState = null;
  }
  clearTimers();
  clearStampStages();
  appState.mode = 'offline';
  appState.autoPlay = false;
  $('result-modal').classList.add('hidden');
  $('online-lobby-panel').classList.add('hidden');
  $('offline-lobby-panel').classList.remove('hidden');
  $('online-game-bar').classList.add('hidden');
  updateHeaderModeCta();
  renderLobby();
  showView('lobby');
}

function switchToOnlineMode() {
  if (!appState.onlineBackendAvailable) {
    const saved = getSavedOnlineUrl();
    if (saved) {
      try {
        const target = new URL(saved);
        target.searchParams.set('mode', 'online');
        window.location.href = target.toString();
      } catch {
        window.location.href = saved;
      }
      return;
    }
    openBridgeModal();
    return;
  }
  clearTimers();
  clearStampStages();
  appState.mode = 'online';
  appState.autoPlay = false;
  $('result-modal').classList.add('hidden');
  $('offline-lobby-panel').classList.add('hidden');
  $('online-lobby-panel').classList.remove('hidden');
  updateHeaderModeCta();
  renderOnlineLobby();
  showView('lobby');
}

function openBridgeModal() {
  $('bridge-url-input').value = getSavedOnlineUrl() || '';
  $('online-bridge-modal').classList.remove('hidden');
}

function closeBridgeModal() {
  $('online-bridge-modal').classList.add('hidden');
}

/* ==========================================
   Color Swatches & Stamp Bar Rendering
   ========================================== */
function renderColorSwatches(containerId, { selectedIndex, usedIndices = new Set(), onPick }) {
  const el = $(containerId);
  if (!el) return;
  el.innerHTML = '';
  PLAYER_COLORS.forEach((c, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'color-swatch';
    const isSelected = idx === selectedIndex;
    const isUsed = !isSelected && usedIndices.has(idx);
    if (isSelected) btn.classList.add('selected');
    if (isUsed) btn.classList.add('used');
    btn.disabled = isUsed;
    btn.title = `${c.name}${isUsed ? '（使用中）' : ''}`;
    btn.setAttribute('aria-label', `${c.name}${isUsed ? '（使用中）' : ''}`);
    btn.style.background = c.hex;
    btn.addEventListener('click', () => onPick(idx));
    el.appendChild(btn);
  });
}

function renderStampBar() {
  const bar = $('stamp-bar');
  if (!bar) return;
  bar.innerHTML = '';
  for (const s of STAMPS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `stamp-btn stamp-tone-${s.tone}`;
    btn.dataset.stampId = s.id;
    btn.innerHTML = `<span class="stamp-btn-icon" aria-hidden="true">${s.icon}</span><span class="stamp-btn-label">${escapeHtml(s.label)}</span>`;
    btn.addEventListener('click', () => triggerStampSend(s.id));
    bar.appendChild(btn);
  }
}

function setStampButtonsCooldown(active) {
  document.querySelectorAll('#stamp-bar .stamp-btn').forEach((btn) => {
    btn.classList.toggle('is-cooling', active);
    btn.disabled = active;
  });
}

function spawnStampBubble({ label, icon, tone, playerName, character, colorIndex, side }) {
  const container = side === 'right' ? $('stamp-stage-right') : $('stamp-stage-left');
  if (!container) return;

  const c = getPlayerColor(colorIndex);
  const bubble = document.createElement('div');
  bubble.className = `stamp-bubble from-${side === 'right' ? 'right' : 'left'} tone-${tone || 'friendly'}`;
  bubble.style.setProperty('--p-color', c.hex);
  bubble.style.setProperty('--p-soft', c.soft);
  bubble.style.setProperty('--p-on-light', c.onLight);

  const avatarHtml = character?.icon
    ? `<img class="sb-avatar" src="${escapeHtml(character.icon)}" alt="" />`
    : `<span class="sb-avatar sb-dot" style="background:${c.hex}">${escapeHtml(String(playerName || '主').slice(0, 1))}</span>`;

  bubble.innerHTML = `
    <div class="sb-sender">
      ${avatarHtml}
      <span class="sb-name">${escapeHtml(playerName || '主将')}</span>
    </div>
    <div class="sb-body">
      <span class="sb-icon" aria-hidden="true">${escapeHtml(icon || '💬')}</span>
      <span class="sb-text">${escapeHtml(label)}</span>
    </div>
  `;

  // Keep at most 3 bubbles per side so mobile stays tidy
  while (container.children.length >= 3) {
    container.firstElementChild?.remove();
  }
  container.appendChild(bubble);

  soundFx.playStamp(tone || 'friendly');

  window.setTimeout(() => {
    bubble.classList.add('is-leaving');
    window.setTimeout(() => bubble.remove(), 280);
  }, 2400);
}

function triggerStampSend(stampId) {
  const stamp = getStampById(stampId);
  if (!stamp) return;

  const now = Date.now();
  if (now - appState.lastStampSentAt < STAMP_COOLDOWN_MS) return;
  appState.lastStampSentAt = now;
  setStampButtonsCooldown(true);
  if (appState.cooldownTimer) window.clearTimeout(appState.cooldownTimer);
  appState.cooldownTimer = window.setTimeout(() => {
    setStampButtonsCooldown(false);
  }, STAMP_COOLDOWN_MS);

  if (appState.mode === 'online' && appState.onlineClient) {
    appState.onlineClient.send({ type: 'stamp', stampId });
    return;
  }

  // Offline mode: player fires from left side, CPU sometimes replies from right/left
  const game = appState.game;
  const player = game?.players?.[0];
  spawnStampBubble({
    stampId: stamp.id,
    label: stamp.label,
    icon: stamp.icon,
    tone: stamp.tone,
    playerName: player?.name || appState.playerName,
    character: player?.character || appState.playerIconChar,
    colorIndex: player?.colorIndex ?? appState.playerColorIndex,
    side: getStampSide(0),
  });

  if (game && !game.finished && (stamp.id === 'yoroshiku' || stamp.id === 'asshou' || stamp.id === 'donmai')) {
    const oppCount = game.players.length - 1;
    if (oppCount > 0 && Math.random() < 0.7) {
      const oppIdx = 1 + Math.floor(Math.random() * oppCount);
      const opp = game.players[oppIdx];
      const replyId =
        stamp.id === 'yoroshiku'
          ? 'yoroshiku'
          : stamp.id === 'asshou'
            ? Math.random() < 0.5
              ? 'yabai'
              : 'himekoi'
            : 'nice';
      const replyStamp = getStampById(replyId);
      if (replyStamp) {
        if (appState.cpuStampTimer) window.clearTimeout(appState.cpuStampTimer);
        appState.cpuStampTimer = window.setTimeout(() => {
          if (appState.currentView !== 'game' || appState.mode !== 'offline') return;
          spawnStampBubble({
            stampId: replyStamp.id,
            label: replyStamp.label,
            icon: replyStamp.icon,
            tone: replyStamp.tone,
            playerName: opp.name,
            character: opp.character,
            colorIndex: opp.colorIndex,
            side: getStampSide(oppIdx),
          });
        }, 620);
      }
    }
  }
}

function maybeTriggerOfflineCpuStamp(action) {
  const game = appState.game;
  if (!game || appState.mode !== 'offline') return;
  if (appState.speed === 'turbo') return;

  let pickIdx = -1;
  let stampId = null;

  if (action.outcomeType === 'semimaru') {
    if (game.players.length > 1) {
      pickIdx = 1 + Math.floor(Math.random() * (game.players.length - 1));
      stampId = 'yabai';
    }
  } else if (action.outcomeType === 'bozu' && action.lostCount >= 3) {
    if (action.isHuman && game.players.length > 1) {
      pickIdx = 1 + Math.floor(Math.random() * (game.players.length - 1));
      stampId = Math.random() < 0.65 ? 'donmai' : 'asshou';
    } else if (!action.isHuman && Math.random() < 0.65) {
      pickIdx = action.playerIndex;
      stampId = 'yabai';
    }
  } else if (action.outcomeType === 'hime' && action.fieldTaken >= 4) {
    if (!action.isHuman) {
      pickIdx = action.playerIndex;
      stampId = Math.random() < 0.6 ? 'itadaki' : 'asshou';
    }
  } else if (action.outcomeType === 'hime' && action.fieldTaken >= 2 && !action.isHuman && Math.random() < 0.4) {
    pickIdx = action.playerIndex;
    stampId = 'itadaki';
  }

  if (pickIdx < 1 || !stampId) return;
  const opp = game.players[pickIdx];
  const st = getStampById(stampId);
  if (!opp || !st) return;

  if (appState.cpuStampTimer) window.clearTimeout(appState.cpuStampTimer);
  appState.cpuStampTimer = window.setTimeout(() => {
    if (appState.currentView !== 'game' || appState.mode !== 'offline') return;
    spawnStampBubble({
      stampId: st.id,
      label: st.label,
      icon: st.icon,
      tone: st.tone,
      playerName: opp.name,
      character: opp.character,
      colorIndex: opp.colorIndex,
      side: getStampSide(pickIdx),
    });
  }, 420);
}

/* ==========================================
   Offline Lobby Rendering & Controls
   ========================================== */
function ensureOpponentsCount() {
  const needed = appState.playerCount - 1;
  if (appState.opponents.length < needed) {
    const used = new Set(appState.opponents.map((c) => c.id));
    if (appState.playerIconChar) used.add(appState.playerIconChar.id);
    const extras = pickRandomUnique(appState.characters, needed - appState.opponents.length, used);
    appState.opponents.push(...extras);
  }
}

function renderProfilePreviews() {
  for (const id of ['player-icon-preview', 'online-icon-preview']) {
    const preview = $(id);
    if (!preview) continue;
    if (appState.playerIconChar) {
      preview.className = `icon-frame ${rarityClass(appState.playerIconChar.rarity)}`;
      preview.innerHTML = `<img src="${escapeHtml(appState.playerIconChar.icon)}" alt="${escapeHtml(
        appState.playerIconChar.name,
      )}" />`;
    } else {
      preview.className = 'icon-frame rarity-default';
      preview.innerHTML = '<span class="icon-frame-placeholder">主</span>';
    }
  }
  if ($('player-name-input').value !== appState.playerName) {
    $('player-name-input').value = appState.playerName;
  }
  if ($('online-name-input').value !== appState.playerName) {
    $('online-name-input').value = appState.playerName;
  }
}

function renderLobby() {
  ensureOpponentsCount();
  const count = appState.playerCount - 1;
  const container = $('opponent-slots');
  container.innerHTML = '';

  for (let i = 0; i < count; i += 1) {
    const char = appState.opponents[i];
    const colorIdx = getOpponentColorIndex(i);
    const color = getPlayerColor(colorIdx);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'opp-slot color-accent-card';
    btn.dataset.slotIndex = String(i);
    btn.style.cssText = colorStyleVars(colorIdx);
    btn.innerHTML = `
      <span class="opp-slot-tag"><span class="color-dot" style="background:${color.hex}"></span>相手 ${i + 1}（${color.name}）</span>
      ${renderIconHtml(char)}
      <span class="opp-slot-name">${escapeHtml(char.name)}</span>
      <span class="opp-slot-meta">
        <span class="rarity-pill ${pillClass(char.rarity)}">${escapeHtml(char.rarity)}</span>
        <span>${escapeHtml(char.job)}</span>
      </span>
      <span class="opp-slot-action">変更</span>
    `;
    btn.addEventListener('click', () => openCharModal('opponent', i));
    container.appendChild(btn);
  }

  renderProfilePreviews();
  renderColorSwatches('offline-color-picker', {
    selectedIndex: appState.playerColorIndex,
    onPick: (idx) => {
      appState.playerColorIndex = idx;
      persistProfile();
      renderLobby();
    },
  });

  document.querySelectorAll('[data-player-count]').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.playerCount) === appState.playerCount);
  });
  document.querySelectorAll('[data-deck-size]').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.deckSize) === appState.deckSize);
  });
  document.querySelectorAll('[data-speed]').forEach((el) => {
    el.classList.toggle('active', el.dataset.speed === appState.speed);
  });
  $('btn-start-game').textContent = `対局開始（百人一首 ${appState.deckSize}枚）`;
}

function randomizeOpponents(filterFn) {
  const pool = appState.characters.filter(filterFn);
  const source = pool.length >= appState.playerCount - 1 ? pool : appState.characters;
  const exclude = new Set(appState.playerIconChar ? [appState.playerIconChar.id] : []);
  appState.opponents = pickRandomUnique(source, MAX_PLAYERS - 1, exclude);
  renderLobby();
}

/* ==========================================
   Online Lobby & Room Rendering
   ========================================== */
function connLabel(status) {
  switch (status) {
    case 'connected':
      return { text: '接続中', cls: 'conn-connected' };
    case 'reconnecting':
      return { text: '再接続中…', cls: 'conn-connecting' };
    case 'connecting':
      return { text: '接続中…', cls: 'conn-connecting' };
    case 'disconnected':
    case 'closed':
      return { text: '切断', cls: 'conn-error' };
    default:
      return { text: '待機', cls: 'conn-connecting' };
  }
}

function renderOnlineLobby() {
  renderProfilePreviews();
  renderColorSwatches('online-entry-color-picker', {
    selectedIndex: appState.playerColorIndex,
    onPick: (idx) => {
      appState.playerColorIndex = idx;
      persistProfile();
      renderOnlineLobby();
    },
  });

  document.querySelectorAll('[data-create-max]').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.createMax) === appState.onlineCreateMax);
  });
  document.querySelectorAll('[data-create-deck]').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.createDeck) === appState.onlineCreateDeckSize);
  });

  const room = appState.onlineRoomState;
  const inRoom = Boolean(room && appState.onlineClient);
  $('online-entry-view').classList.toggle('hidden', inRoom);
  $('online-room-view').classList.toggle('hidden', !inRoom);

  if (!inRoom) return;

  $('room-code-display').textContent = room.roomCode;
  const connInfo = connLabel(appState.onlineConnStatus);
  const pill = $('room-conn-pill');
  pill.textContent = connInfo.text;
  pill.className = `conn-pill ${connInfo.cls}`;

  const specEl = $('room-spectator-count');
  if (room.spectatorCount > 0) {
    specEl.textContent = `観戦 ${room.spectatorCount}人`;
    specEl.classList.remove('hidden');
  } else {
    specEl.classList.add('hidden');
  }

  $('room-seat-count').textContent = String(room.seats.length);
  $('room-max-count').textContent = String(room.maxPlayers);

  const isHost = Boolean(room.isHost);
  const canAddBot = isHost && room.seats.length < room.maxPlayers;
  $('btn-add-bot').classList.toggle('hidden', !isHost);
  $('btn-add-bot').disabled = !canAddBot;

  // Render seats
  const seatList = $('online-seat-list');
  seatList.innerHTML = '';
  const usedColors = new Set();
  for (const s of room.seats) {
    usedColors.add(s.colorIndex);
    const c = getPlayerColor(s.colorIndex);
    const row = document.createElement('div');
    row.className = 'online-seat-row color-accent-card';
    row.style.cssText = colorStyleVars(s.colorIndex);

    const roleTags = [];
    if (s.id === room.hostId) roleTags.push('<span class="mini-tag tag-host">ホスト</span>');
    if (s.isBot) roleTags.push('<span class="mini-tag tag-bot">CPU</span>');
    if (s.id === room.yourId) roleTags.push('<span class="mini-tag tag-you">あなた</span>');
    if (!s.connected) roleTags.push('<span class="mini-tag tag-off">切断</span>');

    const canRemove = isHost && s.id !== room.yourId && (s.isBot || !s.connected);
    row.innerHTML = `
      ${renderIconHtml(s.character, 'size-sm')}
      <div class="online-seat-info">
        <div class="online-seat-name-row">
          <span class="color-dot" style="background:${c.hex}"></span>
          <span class="online-seat-name">${escapeHtml(s.name)}</span>
          <span class="online-color-label" style="color:${c.onLight}">${c.name}</span>
        </div>
        <div class="online-seat-tags">${roleTags.join('')}</div>
      </div>
      ${canRemove ? `<button type="button" class="btn-chip btn-remove-seat" data-remove-id="${escapeHtml(s.id)}">削除</button>` : ''}
    `;
    const rmBtn = row.querySelector('.btn-remove-seat');
    if (rmBtn) {
      rmBtn.addEventListener('click', () => {
        appState.onlineClient?.send({ type: 'remove_seat', targetId: s.id });
      });
    }
    seatList.appendChild(row);
  }

  // Color picker inside room
  const mySeat = room.seats.find((s) => s.id === room.yourId);
  const myColor = mySeat ? mySeat.colorIndex : appState.playerColorIndex;
  $('online-room-color-picker').parentElement.classList.toggle('hidden', !mySeat);
  if (mySeat) {
    renderColorSwatches('online-room-color-picker', {
      selectedIndex: myColor,
      usedIndices: usedColors,
      onPick: (idx) => {
        appState.playerColorIndex = idx;
        persistProfile();
        appState.onlineClient?.updateLocalProfile({ colorIndex: idx });
        appState.onlineClient?.send({ type: 'update_profile', colorIndex: idx });
      },
    });
  }

  // Capacity picker (host only can edit; cannot shrink below current seats)
  document.querySelectorAll('[data-room-max]').forEach((btn) => {
    const val = Number(btn.dataset.roomMax);
    btn.classList.toggle('active', val === room.maxPlayers);
    btn.disabled = !isHost || val < room.seats.length;
  });

  // Deck size picker (host only can edit)
  const roomDeckSize = normalizeDeckSize(room.deckSize ?? DEFAULT_DECK_SIZE);
  document.querySelectorAll('[data-room-deck]').forEach((btn) => {
    const val = Number(btn.dataset.roomDeck);
    btn.classList.toggle('active', val === roomDeckSize);
    btn.disabled = !isHost;
  });

  // Rule toggles
  const rSemi = $('online-rule-semimaru');
  const rHime = $('online-rule-hime-extra');
  const rEmp = $('online-rule-emperor-extra');
  rSemi.checked = Boolean(room.rules.semimaruRule);
  rHime.checked = Boolean(room.rules.himeExtraTurn);
  rEmp.checked = Boolean(room.rules.emperorExtraTurn);
  rSemi.disabled = !isHost;
  rHime.disabled = !isHost;
  rEmp.disabled = !isHost;

  const startBtn = $('btn-online-start');
  startBtn.classList.toggle('hidden', !isHost);
  startBtn.disabled = room.seats.length < MIN_PLAYERS;
  startBtn.textContent =
    room.seats.length < MIN_PLAYERS
      ? `あと${MIN_PLAYERS - room.seats.length}人必要（CPU追加可）`
      : `${room.seats.length}人で対局開始（${roomDeckSize}枚）`;

  $('online-host-hint').textContent = isHost
    ? '招待URLを送って友達を呼ぶか、「＋ CPU副将を追加」で好きな人数（2〜8人）にできます。'
    : 'ホストが対局を開始するのをお待ちください…';
}

function connectToOnlineRoom(roomCode) {
  if (appState.onlineClient) {
    appState.onlineClient.close();
    appState.onlineClient = null;
  }

  appState.onlineRoomState = null;
  appState.onlineLastFlipTurn = 0;
  appState.onlineResultShownForRoom = false;

  const cleanName = ($('online-name-input').value || $('player-name-input').value || '').trim() || '主将';
  appState.playerName = cleanName;
  persistProfile();

  const client = new OnlineRoomClient(roomCode, {
    profile: {
      name: appState.playerName,
      character: appState.playerIconChar,
      colorIndex: appState.playerColorIndex,
    },
    onStatus: (status) => {
      appState.onlineConnStatus = status;
      const info = connLabel(status);
      for (const id of ['room-conn-pill', 'game-conn-pill']) {
        const el = $(id);
        if (el) {
          el.textContent = info.text;
          el.className = `conn-pill ${info.cls}`;
        }
      }
      if (status !== 'connected') {
        if (appState.onlineDrawPendingTimer) {
          window.clearTimeout(appState.onlineDrawPendingTimer);
          appState.onlineDrawPendingTimer = null;
        }
        appState.onlineDrawPending = false;
        if (appState.mode === 'online' && appState.currentView === 'game' && appState.onlineRoomState) {
          renderOnlineGameTable(appState.onlineRoomState);
        }
      }
    },
    onError: (msg) => {
      if (appState.onlineDrawPendingTimer) {
        window.clearTimeout(appState.onlineDrawPendingTimer);
        appState.onlineDrawPendingTimer = null;
      }
      appState.onlineDrawPending = false;
      if (appState.mode === 'online' && appState.currentView === 'game' && appState.onlineRoomState) {
        renderOnlineGameTable(appState.onlineRoomState);
      }
      showToast(msg, 3200);
    },
    onStamp: (evt) => {
      spawnStampBubble(evt);
    },
    onDrawEvent: (action) => {
      if (appState.mode !== 'online') return;
      animateCardFlip(action, {
        flipGap: 90,
        onRevealed: () => {
          if (appState.mode === 'online' && appState.onlineRoomState) {
            renderOnlineGameTable(appState.onlineRoomState);
          }
        },
      });
    },
    onState: (snapshot) => {
      handleOnlineState(snapshot);
    },
  });

  appState.onlineClient = client;
  client.connect();
  updateUrlRoomParam(roomCode);
  renderOnlineLobby();
}

function updateUrlRoomParam(roomCode) {
  try {
    const url = new URL(window.location.href);
    if (roomCode) {
      url.searchParams.set('room', roomCode);
    } else {
      url.searchParams.delete('room');
    }
    window.history.replaceState({}, '', url.toString());
  } catch {
    // ignore
  }
}

function copyInviteUrl(roomCode) {
  if (!roomCode) return;
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomCode);
  const text = url.toString();
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast(`招待URLをコピーしました（${roomCode}）`))
      .catch(() => showToast(`ルームコード: ${roomCode}`));
  } else {
    showToast(`ルームコード: ${roomCode}`);
  }
}

function handleOnlineState(snapshot) {
  appState.onlineRoomState = snapshot;
  if (appState.onlineDrawPendingTimer) {
    window.clearTimeout(appState.onlineDrawPendingTimer);
    appState.onlineDrawPendingTimer = null;
  }
  appState.onlineDrawPending = false;

  const mySeat = snapshot.seats.find((s) => s.id === snapshot.yourId);
  if (mySeat) {
    appState.playerColorIndex = mySeat.colorIndex;
  }

  if (snapshot.phase === 'lobby') {
    clearTimers();
    appState.onlineLastFlipTurn = 0;
    appState.onlineResultShownForRoom = false;
    $('result-modal').classList.add('hidden');
    $('online-game-bar').classList.add('hidden');
    if (appState.currentView !== 'lobby') {
      clearStampStages();
      showView('lobby');
    }
    renderOnlineLobby();
    return;
  }

  // playing or finished
  const firstEnter = appState.currentView !== 'game';
  const isFreshMatch =
    snapshot.phase === 'playing' &&
    snapshot.game &&
    snapshot.game.turnCount === 0 &&
    !snapshot.game.lastAction;

  if (firstEnter || isFreshMatch) {
    clearTimers();
    if (firstEnter) clearStampStages();
    $('result-modal').classList.add('hidden');
    $('log-drawer').classList.add('hidden');
    $('deck-top-face').innerHTML = renderCardBackHtml();
    $('flip-card-back').innerHTML = renderCardBackHtml();
    if (!snapshot.game?.lastAction) {
      $('flip-card-front').innerHTML = '';
      $('flip-card-inner').classList.remove('is-flipped');
      const banner = $('outcome-banner');
      banner.className = 'outcome-banner outcome-idle';
      banner.style.removeProperty('--p-color');
      banner.textContent = '対局開始！自分の番に「札をめくる」をタップ';
    } else {
      $('flip-card-front').innerHTML = renderKarutaCardHtml(snapshot.game.lastAction.card);
      $('flip-card-inner').classList.add('is-flipped');
      updateOutcomeBanner(snapshot.game.lastAction);
    }
    if (firstEnter) showView('game');
  }

  $('online-game-bar').classList.remove('hidden');
  $('game-room-code').textContent = snapshot.roomCode;
  $('game-spectator-banner').classList.toggle('hidden', !snapshot.isSpectator);

  renderOnlineLog(snapshot.logHistory || []);
  renderOnlineGameTable(snapshot);

  if (snapshot.phase === 'finished' && snapshot.game?.rankings && !appState.onlineResultShownForRoom) {
    appState.onlineResultShownForRoom = true;
    window.setTimeout(() => {
      if (appState.onlineRoomState?.phase === 'finished') {
        showOnlineResultModal(appState.onlineRoomState);
      }
    }, 550);
  }
  if (snapshot.phase === 'playing') {
    appState.onlineResultShownForRoom = false;
    $('result-modal').classList.add('hidden');
  }
}

function renderOnlineLog(entries) {
  const list = $('log-list');
  list.innerHTML = '';
  for (const item of entries) {
    const c = getPlayerColor(item.playerColorIndex ?? 0);
    const li = document.createElement('li');
    li.className = `log-${item.outcomeType}`;
    li.style.setProperty('--p-color', c.hex);
    li.innerHTML = `${item.turn}手目 <span class="log-player-pill" style="background:${c.hex}">${escapeHtml(item.playerName)}</span> 第${item.cardNumber}首 ${escapeHtml(item.poet)} → ${escapeHtml(item.text)}`;
    list.appendChild(li);
  }
}

function renderOnlineGameTable(snapshot) {
  const game = snapshot.game;
  if (!game) return;

  const players = game.players;
  const activePlayer = players[game.turnIndex];
  const myIndex = players.findIndex((p) => p.id === snapshot.yourId);
  const selfPlayer = myIndex >= 0 ? players[myIndex] : players[0];
  const isMyTurn = !game.finished && activePlayer?.id === snapshot.yourId;

  // Show force-draw button only for host when active human is disconnected
  const canForceDraw =
    snapshot.isHost &&
    !game.finished &&
    activePlayer &&
    activePlayer.isHuman &&
    !activePlayer.connected;
  $('btn-force-draw').classList.toggle('hidden', !canForceDraw);

  // Opponent seats (everyone except self if seated, else everyone except seat 0)
  const oppContainer = $('table-opponents');
  oppContainer.innerHTML = '';
  const oppPlayers = players.filter((p) => p.id !== selfPlayer.id);
  oppContainer.classList.toggle('many-opps', oppPlayers.length >= 4);

  for (const p of oppPlayers) {
    const c = getPlayerColor(p.colorIndex);
    const isActive = !game.finished && activePlayer?.id === p.id;
    const delta = snapshot.deltaByPlayer?.[p.id];
    const deltaHtml =
      delta && delta !== 0
        ? `<span class="delta-pop ${delta > 0 ? 'gain' : 'loss'}">${delta > 0 ? `+${delta}` : delta}</span>`
        : '';
    const speech = snapshot.speechByPlayer?.[p.id];
    const statusText = !p.connected ? '切断' : isActive ? (p.isBot ? '思考中' : 'めくり中') : '';

    const seat = document.createElement('div');
    seat.className = `opp-seat${isActive ? ' active-turn' : ''}${!p.connected ? ' is-offline' : ''}`;
    seat.style.cssText = colorStyleVars(p.colorIndex);
    seat.innerHTML = `
      ${renderIconHtml(p.character, 'size-sm')}
      <div class="opp-seat-meta">
        <div class="opp-seat-name-row">
          <span class="color-dot" style="background:${c.hex}"></span>
          <span class="opp-seat-name">${escapeHtml(p.name)}</span>
          ${statusText ? `<span class="turn-badge opp-turn-badge">${statusText}</span>` : ''}
        </div>
        <div class="opp-seat-hand">手札 <strong>${p.handCount}</strong>枚 ${deltaHtml}</div>
        ${speech ? `<div class="speech-bubble">${escapeHtml(speech)}</div>` : ''}
      </div>
    `;
    oppContainer.appendChild(seat);
  }

  // Deck & Field
  const totalOnlineCards = game.initialDeckSize || snapshot.deckSize || DEFAULT_DECK_SIZE;
  $('deck-count').textContent = String(game.deckCount);
  $('field-count').textContent = String(game.fieldCount);
  const progress = Math.min(100, Math.max(0, ((totalOnlineCards - game.deckCount) / totalOnlineCards) * 100));
  $('deck-progress-bar').style.width = `${progress}%`;
  renderFieldVisual(game.fieldCount);

  // Player dock (self or spectator notice)
  const dock = $('player-dock');
  dock.classList.toggle('active-turn', isMyTurn);
  applyColorVars(dock, selfPlayer.colorIndex);
  $('player-dock-color-dot').style.background = getPlayerColor(selfPlayer.colorIndex).hex;

  const dockAvatar = $('player-dock-avatar');
  if (selfPlayer.character) {
    dockAvatar.className = `icon-frame size-md ${rarityClass(selfPlayer.character.rarity)}`;
    dockAvatar.innerHTML = `<img src="${escapeHtml(selfPlayer.character.icon)}" alt="${escapeHtml(selfPlayer.name)}" />`;
  } else {
    dockAvatar.className = 'icon-frame size-md rarity-default';
    dockAvatar.innerHTML = `<span class="icon-frame-placeholder">${escapeHtml(selfPlayer.name.slice(0, 1))}</span>`;
  }
  $('player-dock-name').textContent = snapshot.isSpectator ? `${selfPlayer.name}（観戦）` : selfPlayer.name;
  $('player-hand-count').textContent = String(selfPlayer.handCount);

  const pDelta = snapshot.deltaByPlayer?.[selfPlayer.id];
  const pDeltaEl = $('player-delta');
  if (pDelta && pDelta !== 0) {
    pDeltaEl.className = `delta-pop ${pDelta > 0 ? 'gain' : 'loss'}`;
    pDeltaEl.textContent = pDelta > 0 ? `+${pDelta}` : String(pDelta);
  } else {
    pDeltaEl.className = 'delta-pop';
    pDeltaEl.textContent = '';
  }

  const badge = $('player-turn-badge');
  if (game.finished) {
    badge.textContent = '終局';
    badge.className = 'turn-badge waiting';
  } else if (isMyTurn) {
    badge.textContent = 'あなたの番';
    badge.className = 'turn-badge';
  } else {
    badge.textContent = `${activePlayer.name} の番`;
    badge.className = 'turn-badge waiting';
  }

  const canDraw = isMyTurn && !appState.isAnimatingFlip && !appState.onlineDrawPending && !snapshot.isSpectator;
  $('btn-draw-card').disabled = !canDraw;
  $('deck-button').disabled = !canDraw;
  $('btn-auto-play').classList.add('hidden');
  $('btn-cycle-speed').classList.add('hidden');
  $('btn-back-lobby').textContent = snapshot.isHost ? '待機室' : '退出';
}

function getCleanShareUrl(isOnline) {
  if (isOnline && DEFAULT_ONLINE_URL) {
    return `${DEFAULT_ONLINE_URL.replace(/\/+$/, '')}/?mode=online`;
  }
  return `${window.location.origin}${window.location.pathname}`;
}

function showOnlineResultModal(snapshot) {
  const rankings = snapshot.game.rankings;
  const totalCards = snapshot.game.initialDeckSize || snapshot.deckSize || DEFAULT_DECK_SIZE;
  const myEntry = rankings.find((r) => r.player.id === snapshot.yourId);
  const won = myEntry && myEntry.rank === 1;
  soundFx.playFanfare(Boolean(won));

  $('result-title').textContent = snapshot.isSpectator
    ? '終局（観戦結果）'
    : won
      ? '祝・優勝！'
      : `終局（${myEntry?.rank ?? '-'}位）`;
  $('result-subtitle').textContent = `百人一首 ${totalCards}枚をめくり終えました（場の残り：${snapshot.game.fieldCount}枚）`;

  appState.lastResultShareText = buildResultShareText({
    mode: 'online',
    deckSize: totalCards,
    rankings,
    highlights: snapshot.game.highlights,
    yourId: snapshot.yourId,
    isSpectator: snapshot.isSpectator,
    fieldCount: snapshot.game.fieldCount,
    shareUrl: getCleanShareUrl(true),
  });

  const rankList = $('result-rankings');
  rankList.innerHTML = '';
  for (const row of rankings) {
    const p = row.player;
    const c = getPlayerColor(p.colorIndex);
    const li = document.createElement('li');
    li.className = `rank-row rank-${row.rank}`;
    li.style.cssText = colorStyleVars(p.colorIndex);
    li.innerHTML = `
      <div class="rank-badge">${row.rank}位</div>
      ${renderIconHtml(p.character, 'size-sm')}
      <div class="rank-meta">
        <div class="rank-name"><span class="color-dot" style="background:${c.hex}"></span>${escapeHtml(p.name)}</div>
        <div class="rank-quote">${escapeHtml(p.quote || '')}</div>
      </div>
      <div class="rank-score"><strong>${row.count}</strong> 枚</div>
    `;
    rankList.appendChild(li);
  }

  renderHighlights(snapshot.game.highlights);

  const rematchBtn = $('btn-rematch');
  const changeBtn = $('btn-change-opponents');
  rematchBtn.classList.toggle('hidden', !snapshot.isHost);
  rematchBtn.textContent = '同じメンバーでもう一戦';
  changeBtn.textContent = snapshot.isHost ? '待機室へ戻る' : 'ルームから退出';

  $('result-modal').classList.remove('hidden');
}

/* ==========================================
   Character Picker / Encyclopedia Modal
   ========================================== */
function openCharModal(mode, slotIndex = 0) {
  appState.charModalMode = mode;
  appState.editingSlotIndex = slotIndex;

  if (mode === 'opponent') {
    $('char-modal-title').textContent = `対戦相手 ${slotIndex + 1} を選択`;
    $('char-modal-sub').textContent = `全${appState.characters.length}副将からタップで決定`;
  } else if (mode === 'player') {
    $('char-modal-title').textContent = 'あなたのアイコンを選択';
    $('char-modal-sub').textContent = 'お気に入りの副将をアイコンに設定できます';
  } else {
    $('char-modal-title').textContent = `副将図鑑（全${appState.characters.length}キャラ）`;
    $('char-modal-sub').textContent = 'コラボを除く全副将のアイコン一覧';
  }

  renderCharGrid();
  $('char-modal').classList.remove('hidden');
  $('char-search-input').focus();
}

function closeCharModal() {
  $('char-modal').classList.add('hidden');
}

function renderCharGrid() {
  const q = $('char-search-input').value.trim().toLowerCase();
  const rarity = $('char-rarity-filter').value;
  const job = $('char-job-filter').value;

  const filtered = appState.characters.filter((c) => {
    if (rarity !== 'ALL' && c.rarity !== rarity) return false;
    if (job !== 'ALL' && c.job !== job) return false;
    if (q && !c.name.toLowerCase().includes(q)) return false;
    return true;
  });

  $('char-filter-count').textContent = `${filtered.length}件`;
  const grid = $('char-grid');
  grid.innerHTML = '';

  const frag = document.createDocumentFragment();
  for (const char of filtered) {
    const el = document.createElement(appState.charModalMode === 'browse' ? 'div' : 'button');
    if (el.tagName === 'BUTTON') el.type = 'button';
    el.className = 'char-item';
    el.innerHTML = `
      <div class="icon-frame size-md ${rarityClass(char.rarity)}">
        <img src="${escapeHtml(char.icon)}" alt="${escapeHtml(char.name)}" loading="lazy" />
      </div>
      <span class="char-item-name">${escapeHtml(char.name)}</span>
      <span class="char-item-sub">${escapeHtml(char.rarity)} / ${escapeHtml(char.job)}</span>
    `;
    if (appState.charModalMode === 'opponent') {
      el.addEventListener('click', () => {
        appState.opponents[appState.editingSlotIndex] = char;
        renderLobby();
        closeCharModal();
      });
    } else if (appState.charModalMode === 'player') {
      el.addEventListener('click', () => {
        appState.playerIconChar = char;
        persistProfile();
        renderProfilePreviews();
        if (appState.onlineClient) {
          appState.onlineClient.updateLocalProfile({ character: char });
          appState.onlineClient.send({ type: 'update_profile', character: char });
        }
        closeCharModal();
      });
    }
    frag.appendChild(el);
  }
  grid.appendChild(frag);
}

/* ==========================================
   Rules & Hyakunin Isshu Encyclopedia Modal
   ========================================== */
function openRulesModal() {
  renderPoemList();
  $('rules-modal').classList.remove('hidden');
}

function closeRulesModal() {
  $('rules-modal').classList.add('hidden');
}

function renderPoemList() {
  const filter = appState.poemFilter;
  const list = appState.poems.filter((p) => {
    if (filter === 'all') return true;
    if (filter === 'tono') return p.type === 'tono';
    if (filter === 'hime') return p.type === 'hime';
    if (filter === 'bozu') return p.type === 'bozu' && !p.isSemimaru;
    if (filter === 'semimaru') return p.isSemimaru;
    if (filter === 'emperor') return p.isEmperor;
    return true;
  });

  const container = $('poem-list');
  container.innerHTML = '';
  const frag = document.createDocumentFragment();

  for (const p of list) {
    const label = p.isSemimaru
      ? '蝉丸'
      : p.type === 'bozu'
        ? '坊主'
        : p.type === 'hime'
          ? p.isEmperor
            ? '姫・帝'
            : '姫'
          : p.isEmperor
            ? '帝（殿）'
            : '殿';
    const card = document.createElement('div');
    card.className = 'poem-item';
    card.innerHTML = `
      <div class="poem-item-top">
        <span>第${p.number}首・${escapeHtml(p.poet)}</span>
        <span class="rarity-pill">${label}</span>
      </div>
      <div class="poem-text">${escapeHtml(p.kami)}<br/>${escapeHtml(p.shimo)}</div>
    `;
    frag.appendChild(card);
  }
  container.appendChild(frag);

  document.querySelectorAll('.poem-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.poemFilter === filter);
  });
}

/* ==========================================
   Shared Game Visual Helpers
   ========================================== */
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
      ? `姫！ ${name}が場 ${action.fieldTaken}枚＋姫 を総取り！${extra}`
      : `姫！ ${name}が 1枚 獲得！${extra}`;
  }
  if (action.outcomeType === 'emperor') {
    const extra = action.extraTurn ? '（帝でもう1枚！）' : '';
    return `帝（殿）！ ${name}が 1枚 獲得！${extra}`;
  }
  return `殿！ ${name}が 1枚 獲得`;
}

function updateOutcomeBanner(action) {
  const banner = $('outcome-banner');
  const c = getPlayerColor(action.playerColorIndex ?? action.playerIndex ?? 0);
  banner.className = `outcome-banner outcome-${action.outcomeType}`;
  banner.style.setProperty('--p-color', c.hex);
  banner.innerHTML = `<span class="banner-actor-pill" style="background:${c.hex}">${escapeHtml(action.playerName)}</span><span>${escapeHtml(formatOutcomeText(action))}</span>`;
}

function renderFieldVisual(fieldCount) {
  const fieldStack = $('field-stack');
  const fieldVisual = $('field-pile-visual');
  if (fieldCount === 0) {
    fieldStack.classList.remove('has-cards');
    fieldVisual.className = 'field-pile-empty';
    fieldVisual.innerHTML = 'なし';
  } else {
    fieldStack.classList.add('has-cards');
    fieldVisual.className = 'field-pile-cards';
    const layers = Math.min(3, fieldCount);
    let html = '';
    for (let k = 0; k < layers; k += 1) {
      const offset = (layers - 1 - k) * 3;
      html += `<div class="field-mini-back" style="transform: translate(${offset}px, ${offset}px);">${renderCardBackHtml()}</div>`;
    }
    html += `<div class="field-count-overlay"><span>${fieldCount}枚</span></div>`;
    fieldVisual.innerHTML = html;
  }
}

function playOutcomeSound(action) {
  if (action.outcomeType === 'semimaru') {
    soundFx.playSemimaru();
  } else if (action.outcomeType === 'bozu') {
    soundFx.playBozu();
  } else if (action.outcomeType === 'hime') {
    soundFx.playHime(action.fieldTaken >= 3);
  } else if (action.outcomeType === 'emperor') {
    soundFx.playEmperor();
  } else {
    soundFx.playTono();
  }
}

function animateCardFlip(action, { flipGap = 120, onRevealed }) {
  appState.isAnimatingFlip = true;
  soundFx.playFlip();

  const inner = $('flip-card-inner');
  inner.classList.remove('is-flipped');

  if (appState.flipTimer) window.clearTimeout(appState.flipTimer);
  appState.flipTimer = window.setTimeout(() => {
    $('flip-card-front').innerHTML = renderKarutaCardHtml(action.card);
    void inner.offsetWidth;
    inner.classList.add('is-flipped');
    updateOutcomeBanner(action);
    playOutcomeSound(action);
    appState.isAnimatingFlip = false;
    onRevealed?.();
  }, flipGap);
}

function renderHighlights(hl) {
  const hlWrap = $('result-highlights');
  hlWrap.innerHTML = '';
  if (!hl) return;
  if (hl.topHime) {
    hlWrap.innerHTML += `<span class="highlight-chip">最多姫獲得：${escapeHtml(hl.topHime.name)}（+${hl.topHime.value}枚）</span>`;
  }
  if (hl.topLost) {
    hlWrap.innerHTML += `<span class="highlight-chip">最大坊主被弾：${escapeHtml(hl.topLost.name)}（-${hl.topLost.value}枚）</span>`;
  }
  if (hl.semimaruDrawer) {
    hlWrap.innerHTML += `<span class="highlight-chip">蝉丸発動：${escapeHtml(hl.semimaruDrawer)}</span>`;
  }
}

/* ==========================================
   Offline Game Loop & Rendering
   ========================================== */
function startGame() {
  clearTimers();
  clearStampStages();
  ensureOpponentsCount();

  const rawName = $('player-name-input').value.trim();
  appState.playerName = rawName || '主将';
  persistProfile();

  appState.rules = {
    semimaruRule: $('rule-semimaru').checked,
    himeExtraTurn: $('rule-hime-extra').checked,
    emperorExtraTurn: $('rule-emperor-extra').checked,
  };

  const players = [
    {
      id: 'human',
      name: appState.playerName,
      isHuman: true,
      isBot: false,
      colorIndex: appState.playerColorIndex,
      character: appState.playerIconChar,
    },
    ...appState.opponents.slice(0, appState.playerCount - 1).map((char, idx) => ({
      id: `ai-${idx}`,
      name: char.name,
      isHuman: false,
      isBot: true,
      colorIndex: getOpponentColorIndex(idx),
      character: char,
    })),
  ];

  const deck = buildDeck(appState.poems, appState.deckSize, appState.rules);
  appState.game = createGameState({ players, deck, rules: appState.rules });
  appState.speechByPlayer = {};
  appState.deltaByPlayer = {};

  $('online-game-bar').classList.add('hidden');
  $('btn-auto-play').classList.remove('hidden');
  $('btn-cycle-speed').classList.remove('hidden');
  $('btn-back-lobby').textContent = '戻る';

  $('result-modal').classList.add('hidden');
  $('log-drawer').classList.add('hidden');
  $('log-list').innerHTML = '';

  $('deck-top-face').innerHTML = renderCardBackHtml();
  $('flip-card-back').innerHTML = renderCardBackHtml();
  $('flip-card-front').innerHTML = '';
  $('flip-card-inner').classList.remove('is-flipped');

  const banner = $('outcome-banner');
  banner.className = 'outcome-banner outcome-idle';
  banner.style.removeProperty('--p-color');
  banner.textContent = '「札をめくる」または山札をタップして開始';

  showView('game');
  renderGameTable();
  scheduleNextIfAutoOrAi();
}

function appendLog(action) {
  const list = $('log-list');
  const c = getPlayerColor(action.playerColorIndex ?? action.playerIndex ?? 0);
  const li = document.createElement('li');
  li.className = `log-${action.outcomeType}`;
  li.style.setProperty('--p-color', c.hex);
  li.innerHTML = `${action.turn}手目 <span class="log-player-pill" style="background:${c.hex}">${escapeHtml(action.playerName)}</span> 第${action.card.number}首 ${escapeHtml(action.card.poet)} → ${escapeHtml(formatOutcomeText(action))}`;
  list.prepend(li);
}

function renderGameTable() {
  const game = appState.game;
  if (!game) return;

  const activePlayer = game.players[game.turnIndex];
  const isHumanTurn = !game.finished && activePlayer.isHuman;

  // Render opponent seats
  const oppContainer = $('table-opponents');
  oppContainer.innerHTML = '';
  const oppCount = game.players.length - 1;
  oppContainer.classList.toggle('many-opps', oppCount >= 4);

  for (let i = 1; i < game.players.length; i += 1) {
    const p = game.players[i];
    const c = getPlayerColor(p.colorIndex);
    const isActive = !game.finished && game.turnIndex === i;
    const delta = appState.deltaByPlayer[p.id];
    const deltaHtml =
      delta && delta !== 0
        ? `<span class="delta-pop ${delta > 0 ? 'gain' : 'loss'}">${delta > 0 ? `+${delta}` : delta}</span>`
        : '';
    const speech = appState.speechByPlayer[p.id];
    const seat = document.createElement('div');
    seat.className = `opp-seat${isActive ? ' active-turn' : ''}`;
    seat.style.cssText = colorStyleVars(p.colorIndex);
    seat.innerHTML = `
      ${renderIconHtml(p.character, 'size-sm')}
      <div class="opp-seat-meta">
        <div class="opp-seat-name-row">
          <span class="color-dot" style="background:${c.hex}"></span>
          <span class="opp-seat-name">${escapeHtml(p.name)}</span>
          ${isActive ? '<span class="turn-badge opp-turn-badge">思考中</span>' : ''}
        </div>
        <div class="opp-seat-hand">手札 <strong>${p.hand.length}</strong>枚 ${deltaHtml}</div>
        ${speech ? `<div class="speech-bubble">${escapeHtml(speech)}</div>` : ''}
      </div>
    `;
    oppContainer.appendChild(seat);
  }

  // Deck & Field piles
  const totalCards = game.initialDeckSize || appState.deckSize || DEFAULT_DECK_SIZE;
  $('deck-count').textContent = String(game.deck.length);
  $('field-count').textContent = String(game.field.length);
  const progress = Math.min(100, Math.max(0, ((totalCards - game.deck.length) / totalCards) * 100));
  $('deck-progress-bar').style.width = `${progress}%`;
  renderFieldVisual(game.field.length);

  // Player dock
  const human = game.players[0];
  const dock = $('player-dock');
  dock.classList.toggle('active-turn', isHumanTurn);
  applyColorVars(dock, human.colorIndex);
  $('player-dock-color-dot').style.background = getPlayerColor(human.colorIndex).hex;

  const dockAvatar = $('player-dock-avatar');
  if (human.character) {
    dockAvatar.className = `icon-frame size-md ${rarityClass(human.character.rarity)}`;
    dockAvatar.innerHTML = `<img src="${escapeHtml(human.character.icon)}" alt="${escapeHtml(human.name)}" />`;
  } else {
    dockAvatar.className = 'icon-frame size-md rarity-default';
    dockAvatar.innerHTML = '<span class="icon-frame-placeholder">主</span>';
  }
  $('player-dock-name').textContent = human.name;
  $('player-hand-count').textContent = String(human.hand.length);

  const pDelta = appState.deltaByPlayer[human.id];
  const pDeltaEl = $('player-delta');
  if (pDelta && pDelta !== 0) {
    pDeltaEl.className = `delta-pop ${pDelta > 0 ? 'gain' : 'loss'}`;
    pDeltaEl.textContent = pDelta > 0 ? `+${pDelta}` : String(pDelta);
  } else {
    pDeltaEl.className = 'delta-pop';
    pDeltaEl.textContent = '';
  }

  const badge = $('player-turn-badge');
  if (game.finished) {
    badge.textContent = '終局';
    badge.className = 'turn-badge waiting';
  } else if (isHumanTurn) {
    badge.textContent = 'あなたの番';
    badge.className = 'turn-badge';
  } else {
    badge.textContent = `${activePlayer.name} の番`;
    badge.className = 'turn-badge waiting';
  }

  const canHumanDraw = isHumanTurn && !appState.isAnimatingFlip;
  $('btn-draw-card').disabled = !canHumanDraw;
  $('deck-button').disabled = !canHumanDraw;

  const autoBtn = $('btn-auto-play');
  autoBtn.setAttribute('aria-pressed', String(appState.autoPlay));
  autoBtn.textContent = appState.autoPlay ? '放置オート ON' : '放置オート OFF';

  $('btn-cycle-speed').textContent = `速度: ${SPEED_CONFIG[appState.speed].label}`;
}

function performDrawStep() {
  if (appState.mode === 'online') {
    if (appState.onlineDrawPending || appState.isAnimatingFlip) return;
    appState.onlineDrawPending = true;
    $('btn-draw-card').disabled = true;
    $('deck-button').disabled = true;
    if (appState.onlineDrawPendingTimer) {
      window.clearTimeout(appState.onlineDrawPendingTimer);
    }
    appState.onlineDrawPendingTimer = window.setTimeout(() => {
      appState.onlineDrawPendingTimer = null;
      appState.onlineDrawPending = false;
      if (appState.mode === 'online' && appState.onlineRoomState) {
        renderOnlineGameTable(appState.onlineRoomState);
      }
    }, 2000);
    appState.onlineClient?.send({ type: 'draw' });
    return;
  }

  const game = appState.game;
  if (!game || game.finished || appState.isAnimatingFlip) return;

  const action = drawCard(game);
  if (!action) return;

  appState.deltaByPlayer = action.playerDeltas;
  if (!action.isHuman) {
    const actorObj = game.players[action.playerIndex];
    appState.speechByPlayer[actorObj.id] = getOpponentReaction(actorObj.character, action);
  } else if (action.outcomeType === 'semimaru') {
    for (let i = 1; i < game.players.length; i += 1) {
      const opp = game.players[i];
      appState.speechByPlayer[opp.id] = getOpponentReaction(opp.character, action);
    }
  }

  animateCardFlip(action, {
    flipGap: SPEED_CONFIG[appState.speed].flipGap,
    onRevealed: () => {
      appendLog(action);
      renderGameTable();
      maybeTriggerOfflineCpuStamp(action);
      if (game.finished) {
        appState.turnTimer = window.setTimeout(showResultModal, 600);
      } else {
        scheduleNextIfAutoOrAi();
      }
    },
  });
}

function scheduleNextIfAutoOrAi() {
  const game = appState.game;
  if (!game || game.finished || appState.mode !== 'offline') return;
  if (appState.turnTimer) {
    window.clearTimeout(appState.turnTimer);
    appState.turnTimer = null;
  }

  const activePlayer = game.players[game.turnIndex];
  const shouldAutoDraw = !activePlayer.isHuman || appState.autoPlay;
  if (!shouldAutoDraw) return;

  appState.turnTimer = window.setTimeout(() => {
    performDrawStep();
  }, SPEED_CONFIG[appState.speed].nextDelay);
}

function showResultModal() {
  const game = appState.game;
  if (!game) return;

  const rankings = getRankings(game);
  const highlights = getMatchHighlights(game);
  const totalCards = game.initialDeckSize || appState.deckSize || DEFAULT_DECK_SIZE;
  const humanEntry = rankings.find((r) => r.player.isHuman);
  const won = humanEntry && humanEntry.rank === 1;
  soundFx.playFanfare(Boolean(won));

  $('result-title').textContent = won ? '祝・優勝！' : `終局（${humanEntry?.rank ?? '-'}位）`;
  $('result-subtitle').textContent = `百人一首 ${totalCards}枚をめくり終えました（場の残り：${game.field.length}枚）`;

  appState.lastResultShareText = buildResultShareText({
    mode: 'offline',
    deckSize: totalCards,
    rankings,
    highlights,
    yourId: 'human',
    isSpectator: false,
    fieldCount: game.field.length,
    shareUrl: getCleanShareUrl(false),
  });

  const rankList = $('result-rankings');
  rankList.innerHTML = '';
  for (const row of rankings) {
    const p = row.player;
    const c = getPlayerColor(p.colorIndex);
    const quote = p.isHuman
      ? won
        ? 'お見事な運気でした！'
        : '次はきっと姫が来てくれます！'
      : getEndReaction(p.character, row.rank === 1);
    const li = document.createElement('li');
    li.className = `rank-row rank-${row.rank}`;
    li.style.cssText = colorStyleVars(p.colorIndex);
    li.innerHTML = `
      <div class="rank-badge">${row.rank}位</div>
      ${renderIconHtml(p.character, 'size-sm')}
      <div class="rank-meta">
        <div class="rank-name"><span class="color-dot" style="background:${c.hex}"></span>${escapeHtml(p.name)}</div>
        <div class="rank-quote">${escapeHtml(quote)}</div>
      </div>
      <div class="rank-score"><strong>${row.count}</strong> 枚</div>
    `;
    rankList.appendChild(li);
  }

  renderHighlights(highlights);

  $('btn-rematch').classList.remove('hidden');
  $('btn-rematch').textContent = '同じ相手でもう一戦';
  $('btn-change-opponents').textContent = '相手を選び直す';
  $('result-modal').classList.remove('hidden');
}

/* ==========================================
   Event Wiring & Initialization
   ========================================== */
function syncNameInput(value) {
  appState.playerName = value.trim() || '主将';
  persistProfile();
  if ($('player-name-input').value !== value) $('player-name-input').value = value;
  if ($('online-name-input').value !== value) $('online-name-input').value = value;
  if (appState.onlineClient) {
    appState.onlineClient.updateLocalProfile({ name: appState.playerName });
  }
}

function sendOnlineSettingsPatch() {
  if (!appState.onlineClient || !appState.onlineRoomState?.isHost) return;
  appState.onlineClient.send({
    type: 'update_settings',
    rules: {
      semimaruRule: $('online-rule-semimaru').checked,
      himeExtraTurn: $('online-rule-hime-extra').checked,
      emperorExtraTurn: $('online-rule-emperor-extra').checked,
    },
  });
}

function bindEvents() {
  // Header buttons
  $('btn-mode-cta').addEventListener('click', () => {
    if (appState.onlineBackendAvailable && appState.mode === 'online') {
      switchToOfflineMode();
    } else {
      switchToOnlineMode();
    }
  });
  $('tab-offline').addEventListener('click', switchToOfflineMode);
  $('tab-online').addEventListener('click', switchToOnlineMode);

  $('btn-open-encyclopedia').addEventListener('click', () => openCharModal('browse'));
  $('btn-open-rules').addEventListener('click', openRulesModal);
  $('btn-toggle-sound').addEventListener('click', () => {
    appState.soundEnabled = !appState.soundEnabled;
    soundFx.setEnabled(appState.soundEnabled);
    const btn = $('btn-toggle-sound');
    btn.setAttribute('aria-pressed', String(appState.soundEnabled));
    btn.textContent = appState.soundEnabled ? '音 ON' : '音 OFF';
  });

  // Bridge modal
  $('btn-close-bridge').addEventListener('click', closeBridgeModal);
  $('online-bridge-modal').addEventListener('click', (e) => {
    if (e.target === $('online-bridge-modal')) closeBridgeModal();
  });
  $('btn-save-open-online').addEventListener('click', () => {
    const saved = saveOnlineUrl($('bridge-url-input').value);
    if (!saved) {
      showToast('正しいURL（https://...workers.dev）を入力してください');
      return;
    }
    appState.onlineExternalUrl = saved;
    closeBridgeModal();
    try {
      const target = new URL(saved);
      target.searchParams.set('mode', 'online');
      window.location.href = target.toString();
    } catch {
      window.location.href = saved;
    }
  });

  // Profile name inputs
  $('player-name-input').addEventListener('input', (e) => syncNameInput(e.target.value));
  $('online-name-input').addEventListener('input', (e) => syncNameInput(e.target.value));
  $('online-name-input').addEventListener('blur', () => {
    if (appState.onlineClient) {
      appState.onlineClient.send({ type: 'update_profile', name: appState.playerName });
    }
  });

  // Offline lobby player count (2..8)
  document.querySelectorAll('[data-player-count]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.playerCount = Number(btn.dataset.playerCount);
      renderLobby();
    });
  });

  $('btn-random-all').addEventListener('click', () => randomizeOpponents(() => true));
  $('btn-random-top').addEventListener('click', () =>
    randomizeOpponents((c) => c.rarity === 'EX' || c.rarity === 'MR聖'),
  );
  $('btn-random-ur').addEventListener('click', () =>
    randomizeOpponents((c) => c.rarity === 'UR閃'),
  );

  $('btn-pick-player-icon').addEventListener('click', () => openCharModal('player'));
  $('btn-pick-online-icon').addEventListener('click', () => openCharModal('player'));

  document.querySelectorAll('[data-deck-size]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.deckSize = normalizeDeckSize(btn.dataset.deckSize);
      renderLobby();
    });
  });

  document.querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.speed = btn.dataset.speed;
      renderLobby();
    });
  });

  $('btn-start-game').addEventListener('click', startGame);

  // Online entry controls
  document.querySelectorAll('[data-create-max]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.onlineCreateMax = Number(btn.dataset.createMax);
      renderOnlineLobby();
    });
  });

  document.querySelectorAll('[data-create-deck]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.onlineCreateDeckSize = normalizeDeckSize(btn.dataset.createDeck);
      renderOnlineLobby();
    });
  });

  $('btn-create-room').addEventListener('click', async () => {
    const btn = $('btn-create-room');
    btn.disabled = true;
    try {
      const code = await createOnlineRoom({
        maxPlayers: appState.onlineCreateMax,
        deckSize: appState.onlineCreateDeckSize,
        rules: {
          semimaruRule: $('rule-semimaru').checked,
          himeExtraTurn: $('rule-hime-extra').checked,
          emperorExtraTurn: $('rule-emperor-extra').checked,
        },
      });
      connectToOnlineRoom(code);
      showToast(`ルーム ${code} を作成しました！`);
    } catch (err) {
      showToast(err.message || 'ルーム作成に失敗しました', 3200);
    } finally {
      btn.disabled = false;
    }
  });

  $('btn-join-room').addEventListener('click', async () => {
    const raw = $('join-room-code-input').value;
    try {
      const info = await lookupOnlineRoom(raw);
      connectToOnlineRoom(info.roomCode);
    } catch (err) {
      showToast(err.message || '参加できませんでした', 3200);
    }
  });

  $('join-room-code-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-join-room').click();
  });

  // Online waiting room controls
  $('btn-copy-invite').addEventListener('click', () => copyInviteUrl(appState.onlineRoomState?.roomCode));
  $('btn-copy-invite-game').addEventListener('click', () => copyInviteUrl(appState.onlineRoomState?.roomCode));
  $('btn-leave-room').addEventListener('click', () => {
    if (appState.onlineClient) {
      appState.onlineClient.close();
      appState.onlineClient = null;
    }
    appState.onlineRoomState = null;
    updateUrlRoomParam('');
    renderOnlineLobby();
  });

  $('btn-add-bot').addEventListener('click', () => {
    const usedIds = new Set(
      (appState.onlineRoomState?.seats || []).map((s) => s.character?.id).filter(Boolean),
    );
    const botChar = pickRandomUnique(appState.characters, 1, usedIds)[0] || appState.characters[0];
    appState.onlineClient?.send({
      type: 'add_bot',
      character: {
        id: botChar.id,
        name: botChar.name,
        rarity: botChar.rarity,
        job: botChar.job,
        icon: botChar.icon,
      },
    });
  });

  document.querySelectorAll('[data-room-max]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.onlineClient?.send({
        type: 'update_settings',
        maxPlayers: Number(btn.dataset.roomMax),
      });
    });
  });

  document.querySelectorAll('[data-room-deck]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.onlineClient?.send({
        type: 'update_settings',
        deckSize: normalizeDeckSize(btn.dataset.roomDeck),
      });
    });
  });

  $('online-rule-semimaru').addEventListener('change', sendOnlineSettingsPatch);
  $('online-rule-hime-extra').addEventListener('change', sendOnlineSettingsPatch);
  $('online-rule-emperor-extra').addEventListener('change', sendOnlineSettingsPatch);

  $('btn-online-start').addEventListener('click', () => {
    appState.onlineClient?.send({ type: 'start_game' });
  });

  $('btn-force-draw').addEventListener('click', () => {
    appState.onlineClient?.send({ type: 'force_draw' });
  });

  // Game controls
  $('btn-draw-card').addEventListener('click', performDrawStep);
  $('deck-button').addEventListener('click', performDrawStep);

  $('btn-auto-play').addEventListener('click', () => {
    appState.autoPlay = !appState.autoPlay;
    renderGameTable();
    scheduleNextIfAutoOrAi();
  });

  $('btn-cycle-speed').addEventListener('click', () => {
    const idx = SPEED_ORDER.indexOf(appState.speed);
    appState.speed = SPEED_ORDER[(idx + 1) % SPEED_ORDER.length];
    renderGameTable();
    if (appState.autoPlay || (appState.game && !appState.game.players[appState.game.turnIndex].isHuman)) {
      scheduleNextIfAutoOrAi();
    }
  });

  $('btn-toggle-log').addEventListener('click', () => {
    $('log-drawer').classList.toggle('hidden');
  });
  $('btn-close-log').addEventListener('click', () => {
    $('log-drawer').classList.add('hidden');
  });

  $('btn-back-lobby').addEventListener('click', () => {
    if (appState.mode === 'online') {
      if (appState.onlineRoomState?.isHost) {
        appState.onlineClient?.send({ type: 'back_to_lobby' });
      } else {
        appState.onlineClient?.close();
        appState.onlineClient = null;
        appState.onlineRoomState = null;
        updateUrlRoomParam('');
        renderOnlineLobby();
        showView('lobby');
      }
      return;
    }
    clearTimers();
    clearStampStages();
    appState.autoPlay = false;
    renderLobby();
    showView('lobby');
  });

  // Result modal actions
  $('btn-share-x').addEventListener('click', () => {
    if (!appState.lastResultShareText) return;
    const intentUrl = buildXIntentUrl(appState.lastResultShareText);
    window.open(intentUrl, '_blank', 'noopener,noreferrer');
  });
  $('btn-copy-result').addEventListener('click', () => {
    if (!appState.lastResultShareText) return;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard
        .writeText(appState.lastResultShareText)
        .then(() => showToast('リザルトをコピーしました！'))
        .catch(() => showToast('コピーに失敗しました'));
    } else {
      showToast('お使いのブラウザはコピーに非対応です');
    }
  });
  $('btn-rematch').addEventListener('click', () => {
    if (appState.mode === 'online') {
      appState.onlineClient?.send({ type: 'rematch' });
      return;
    }
    startGame();
  });
  $('btn-change-opponents').addEventListener('click', () => {
    $('result-modal').classList.add('hidden');
    if (appState.mode === 'online') {
      if (appState.onlineRoomState?.isHost) {
        appState.onlineClient?.send({ type: 'back_to_lobby' });
      } else {
        appState.onlineClient?.close();
        appState.onlineClient = null;
        appState.onlineRoomState = null;
        updateUrlRoomParam('');
        renderOnlineLobby();
        showView('lobby');
      }
      return;
    }
    clearTimers();
    clearStampStages();
    appState.autoPlay = false;
    renderLobby();
    showView('lobby');
  });
  $('btn-result-log').addEventListener('click', () => {
    $('result-modal').classList.add('hidden');
    $('log-drawer').classList.remove('hidden');
  });

  // Character modal filters & close
  $('btn-close-char-modal').addEventListener('click', closeCharModal);
  $('char-modal').addEventListener('click', (e) => {
    if (e.target === $('char-modal')) closeCharModal();
  });
  $('char-search-input').addEventListener('input', renderCharGrid);
  $('char-rarity-filter').addEventListener('change', renderCharGrid);
  $('char-job-filter').addEventListener('change', renderCharGrid);

  // Rules & poems modal
  $('btn-close-rules-modal').addEventListener('click', closeRulesModal);
  $('rules-modal').addEventListener('click', (e) => {
    if (e.target === $('rules-modal')) closeRulesModal();
  });
  document.querySelectorAll('.poem-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.poemFilter = btn.dataset.poemFilter;
      renderPoemList();
    });
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeCharModal();
      closeRulesModal();
      closeBridgeModal();
      return;
    }
    if (
      appState.currentView === 'game' &&
      (e.key === ' ' || e.key === 'Enter') &&
      document.activeElement?.tagName !== 'INPUT' &&
      document.activeElement?.tagName !== 'BUTTON' &&
      $('char-modal').classList.contains('hidden') &&
      $('rules-modal').classList.contains('hidden') &&
      $('result-modal').classList.contains('hidden') &&
      $('online-bridge-modal').classList.contains('hidden')
    ) {
      if (appState.mode === 'online') {
        const rs = appState.onlineRoomState;
        const active = rs?.game?.players?.[rs.game.turnIndex];
        if (rs && rs.phase === 'playing' && active?.id === rs.yourId) {
          e.preventDefault();
          performDrawStep();
        }
      } else {
        const g = appState.game;
        if (g && !g.finished && g.players[g.turnIndex].isHuman) {
          e.preventDefault();
          performDrawStep();
        }
      }
    }
  });
}

async function init() {
  bindEvents();
  renderStampBar();

  try {
    const [charsRes, poemsRes, backend] = await Promise.all([
      fetch('data/characters.json'),
      fetch('data/hyakunin_isshu.json'),
      detectOnlineBackend(''),
    ]);
    if (!charsRes.ok || !poemsRes.ok) {
      throw new Error('Failed to load game data files');
    }

    appState.characters = await charsRes.json();
    appState.poems = await poemsRes.json();
    appState.onlineBackendAvailable = backend.available;
    appState.onlineExternalUrl = getSavedOnlineUrl();

    // Restore saved player profile
    const savedProfile = loadSavedProfile();
    if (savedProfile) {
      if (savedProfile.name) appState.playerName = String(savedProfile.name).slice(0, 16);
      if (Number.isInteger(savedProfile.colorIndex) && savedProfile.colorIndex >= 0 && savedProfile.colorIndex < PLAYER_COLORS.length) {
        appState.playerColorIndex = savedProfile.colorIndex;
      }
      if (savedProfile.iconId) {
        appState.playerIconChar = appState.characters.find((c) => c.id === savedProfile.iconId) || null;
      }
    }

    const charCount = appState.characters.length;
    $('header-subtitle').textContent = `放置少女 × 小倉百人一首 坊主めくり（コラボ除く全${charCount}副将）`;
    $('lobby-opponents-sub').textContent = `枠をタップすると全${charCount}キャラ（コラボ除く）から指名できます`;
    $('btn-random-all').textContent = `全${charCount}キャラ`;

    // Pick initial opponents from EX / MR聖 / UR閃 tiers (up to 7 so 8-player mode is ready immediately)
    const topPool = appState.characters.filter(
      (c) => c.rarity === 'EX' || c.rarity === 'MR聖' || c.rarity === 'UR閃',
    );
    appState.opponents = pickRandomUnique(topPool, MAX_PLAYERS - 1);

    updateHeaderModeCta();
    renderLobby();
    showView('lobby');

    // Deep-link support (?room=XXXXXX or ?mode=online)
    const params = new URLSearchParams(window.location.search);
    const roomParam = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    const modeParam = params.get('mode');
    if (backend.available && roomParam.length === 6) {
      switchToOnlineMode();
      connectToOnlineRoom(roomParam);
    } else if (backend.available && modeParam === 'online') {
      switchToOnlineMode();
    }
  } catch (err) {
    console.error(err);
    $('loading-view').innerHTML =
      '<p>データの読み込みに失敗しました。ローカルHTTPサーバー経由で開いてください。</p>';
  }
}

void init();
