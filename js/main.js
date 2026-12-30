import { renderCardBackHtml, renderKarutaCardHtml } from './cardArt.js';
import { getEndReaction, getOpponentReaction } from './dialogue.js';
import {
  createGameState,
  drawCard,
  getMatchHighlights,
  getRankings,
  shuffleDeck,
} from './engine.js';
import { soundFx } from './sound.js';

const SPEED_CONFIG = {
  normal: { label: 'ふつう', nextDelay: 980, flipGap: 140 },
  fast: { label: 'はやい', nextDelay: 420, flipGap: 80 },
  turbo: { label: '爆速', nextDelay: 95, flipGap: 16 },
};
const SPEED_ORDER = ['normal', 'fast', 'turbo'];

const appState = {
  characters: [],
  poems: [],
  playerCount: 4, // 2, 3, or 4 (includes human)
  opponents: [], // length up to 3
  playerName: '主将',
  playerIconChar: null,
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
  isAnimatingFlip: false,
  speechByPlayer: {},
  deltaByPlayer: {},
  charModalMode: 'browse', // 'browse' | 'opponent' | 'player'
  editingSlotIndex: 0,
  poemFilter: 'all',
  currentView: 'loading', // 'loading' | 'lobby' | 'game'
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

function pickRandomUnique(pool, count, excludeIds = new Set()) {
  const candidates = pool.filter((c) => !excludeIds.has(c.id));
  const shuffled = shuffleDeck(candidates);
  return shuffled.slice(0, count);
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
  appState.isAnimatingFlip = false;
}

function showView(view) {
  appState.currentView = view;
  $('loading-view').classList.toggle('hidden', view !== 'loading');
  $('lobby-view').classList.toggle('hidden', view !== 'lobby');
  $('game-view').classList.toggle('hidden', view !== 'game');
}

/* ==========================================
   Lobby Rendering & Controls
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

function renderLobby() {
  ensureOpponentsCount();
  const count = appState.playerCount - 1;
  const container = $('opponent-slots');
  container.innerHTML = '';

  for (let i = 0; i < count; i += 1) {
    const char = appState.opponents[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'opp-slot';
    btn.dataset.slotIndex = String(i);
    btn.innerHTML = `
      <span class="opp-slot-tag">対戦相手 ${i + 1}</span>
      ${renderIconHtml(char)}
      <span class="opp-slot-name">${escapeHtml(char.name)}</span>
      <span class="opp-slot-meta">
        <span class="rarity-pill ${pillClass(char.rarity)}">${escapeHtml(char.rarity)}</span>
        <span>${escapeHtml(char.job)}</span>
      </span>
      <span class="opp-slot-action">変更する</span>
    `;
    btn.addEventListener('click', () => openCharModal('opponent', i));
    container.appendChild(btn);
  }

  // Player preview icon
  const preview = $('player-icon-preview');
  if (appState.playerIconChar) {
    preview.className = `icon-frame ${rarityClass(appState.playerIconChar.rarity)}`;
    preview.innerHTML = `<img src="${escapeHtml(appState.playerIconChar.icon)}" alt="${escapeHtml(
      appState.playerIconChar.name,
    )}" />`;
  } else {
    preview.className = 'icon-frame rarity-default';
    preview.innerHTML = '<span class="icon-frame-placeholder">主</span>';
  }

  document.querySelectorAll('[data-player-count]').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.playerCount) === appState.playerCount);
  });
  document.querySelectorAll('[data-speed]').forEach((el) => {
    el.classList.toggle('active', el.dataset.speed === appState.speed);
  });
}

function randomizeOpponents(filterFn) {
  const pool = appState.characters.filter(filterFn);
  const source = pool.length >= appState.playerCount - 1 ? pool : appState.characters;
  const exclude = new Set(appState.playerIconChar ? [appState.playerIconChar.id] : []);
  appState.opponents = pickRandomUnique(source, 3, exclude);
  renderLobby();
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
    $('char-modal-sub').textContent = 'webarchiveから取得した全副将のアイコン一覧';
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
    if (el.tagName === 'BUTTON') {
      el.type = 'button';
    }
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
        renderLobby();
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
   Game Table Loop & Rendering
   ========================================== */
function startGame() {
  clearTimers();
  ensureOpponentsCount();

  const rawName = $('player-name-input').value.trim();
  appState.playerName = rawName || '主将';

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
      character: appState.playerIconChar,
    },
    ...appState.opponents.slice(0, appState.playerCount - 1).map((char, idx) => ({
      id: `ai-${idx}`,
      name: char.name,
      isHuman: false,
      character: char,
    })),
  ];

  const deck = shuffleDeck(appState.poems);
  appState.game = createGameState({ players, deck, rules: appState.rules });
  appState.speechByPlayer = {};
  appState.deltaByPlayer = {};

  $('result-modal').classList.add('hidden');
  $('log-drawer').classList.add('hidden');
  $('log-list').innerHTML = '';

  // Static deck back & flip card back
  $('deck-top-face').innerHTML = renderCardBackHtml();
  $('flip-card-back').innerHTML = renderCardBackHtml();
  $('flip-card-front').innerHTML = '';
  $('flip-card-inner').classList.remove('is-flipped');

  const banner = $('outcome-banner');
  banner.className = 'outcome-banner outcome-idle';
  banner.textContent = '「札をめくる」または山札をタップして開始';

  showView('game');
  renderGameTable();
  scheduleNextIfAutoOrAi();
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

function appendLog(action) {
  const list = $('log-list');
  const li = document.createElement('li');
  li.className = `log-${action.outcomeType}`;
  li.textContent = `${action.turn}手目 [${action.playerName}] 第${action.card.number}首 ${action.card.poet} → ${formatOutcomeText(action)}`;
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
  for (let i = 1; i < game.players.length; i += 1) {
    const p = game.players[i];
    const isActive = !game.finished && game.turnIndex === i;
    const delta = appState.deltaByPlayer[p.id];
    const deltaHtml =
      delta && delta !== 0
        ? `<span class="delta-pop ${delta > 0 ? 'gain' : 'loss'}">${delta > 0 ? `+${delta}` : delta}</span>`
        : '';
    const speech = appState.speechByPlayer[p.id];
    const seat = document.createElement('div');
    seat.className = `opp-seat${isActive ? ' active-turn' : ''}`;
    seat.innerHTML = `
      ${renderIconHtml(p.character, 'size-md')}
      <div class="opp-seat-meta">
        <div class="opp-seat-name-row">
          <span class="opp-seat-name">${escapeHtml(p.name)}</span>
          ${isActive ? '<span class="turn-badge">思考中</span>' : ''}
        </div>
        <div class="opp-seat-sub">${escapeHtml(p.character?.rarity ?? '')} / ${escapeHtml(p.character?.job ?? '')}</div>
        <div class="opp-seat-hand">手札 <strong>${p.hand.length}</strong> 枚 ${deltaHtml}</div>
        ${speech ? `<div class="speech-bubble">${escapeHtml(speech)}</div>` : ''}
      </div>
    `;
    oppContainer.appendChild(seat);
  }

  // Deck & Field piles
  $('deck-count').textContent = String(game.deck.length);
  $('field-count').textContent = String(game.field.length);
  const progress = ((100 - game.deck.length) / 100) * 100;
  $('deck-progress-bar').style.width = `${progress}%`;

  const fieldStack = $('field-stack');
  const fieldVisual = $('field-pile-visual');
  if (game.field.length === 0) {
    fieldStack.classList.remove('has-cards');
    fieldVisual.className = 'field-pile-empty';
    fieldVisual.innerHTML = 'なし';
  } else {
    fieldStack.classList.add('has-cards');
    fieldVisual.className = 'field-pile-cards';
    const layers = Math.min(3, game.field.length);
    let html = '';
    for (let k = 0; k < layers; k += 1) {
      const offset = (layers - 1 - k) * 3;
      html += `<div class="field-mini-back" style="transform: translate(${offset}px, ${offset}px);">${renderCardBackHtml()}</div>`;
    }
    html += `<div class="field-count-overlay"><span>${game.field.length}枚</span></div>`;
    fieldVisual.innerHTML = html;
  }

  // Player dock
  const human = game.players[0];
  const dock = $('player-dock');
  dock.classList.toggle('active-turn', isHumanTurn);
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

function performDrawStep() {
  const game = appState.game;
  if (!game || game.finished || appState.isAnimatingFlip) return;

  const action = drawCard(game);
  if (!action) return;

  appState.isAnimatingFlip = true;
  soundFx.playFlip();

  // Clear previous delta & update speech for actor
  appState.deltaByPlayer = action.playerDeltas;
  if (!action.isHuman) {
    const actorObj = game.players[action.playerIndex];
    appState.speechByPlayer[actorObj.id] = getOpponentReaction(actorObj.character, action);
  } else if (action.outcomeType === 'semimaru') {
    // Everyone reacts when player pulls Semimaru
    for (let i = 1; i < game.players.length; i += 1) {
      const opp = game.players[i];
      appState.speechByPlayer[opp.id] = getOpponentReaction(opp.character, action);
    }
  }

  const inner = $('flip-card-inner');
  inner.classList.remove('is-flipped');
  const speedCfg = SPEED_CONFIG[appState.speed];

  appState.flipTimer = window.setTimeout(() => {
    $('flip-card-front').innerHTML = renderKarutaCardHtml(action.card);
    // Force reflow so flip animation triggers cleanly every single draw
    void inner.offsetWidth;
    inner.classList.add('is-flipped');

    const banner = $('outcome-banner');
    banner.className = `outcome-banner outcome-${action.outcomeType}`;
    banner.textContent = formatOutcomeText(action);

    playOutcomeSound(action);
    appendLog(action);
    appState.isAnimatingFlip = false;
    renderGameTable();

    if (game.finished) {
      appState.turnTimer = window.setTimeout(showResultModal, 600);
    } else {
      scheduleNextIfAutoOrAi();
    }
  }, speedCfg.flipGap);
}

function scheduleNextIfAutoOrAi() {
  const game = appState.game;
  if (!game || game.finished) return;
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
  const humanEntry = rankings.find((r) => r.player.isHuman);
  const won = humanEntry && humanEntry.rank === 1;
  soundFx.playFanfare(Boolean(won));

  $('result-title').textContent = won ? '祝・優勝！' : `終局（${humanEntry?.rank ?? '-'}位）`;
  $('result-subtitle').textContent = `百人一首 100枚をめくり終えました（場の残り：${game.field.length}枚）`;

  const rankList = $('result-rankings');
  rankList.innerHTML = '';
  for (const row of rankings) {
    const p = row.player;
    const quote = p.isHuman
      ? won
        ? 'お見事な運気でした！'
        : '次はきっと姫が来てくれます！'
      : getEndReaction(p.character, row.rank === 1);
    const li = document.createElement('li');
    li.className = `rank-row rank-${row.rank}`;
    li.innerHTML = `
      <div class="rank-badge">${row.rank}位</div>
      ${renderIconHtml(p.character, 'size-sm')}
      <div class="rank-meta">
        <div class="rank-name">${escapeHtml(p.name)}</div>
        <div class="rank-quote">${escapeHtml(quote)}</div>
      </div>
      <div class="rank-score"><strong>${row.count}</strong> 枚</div>
    `;
    rankList.appendChild(li);
  }

  const hl = getMatchHighlights(game);
  const hlWrap = $('result-highlights');
  hlWrap.innerHTML = '';
  if (hl.topHime) {
    hlWrap.innerHTML += `<span class="highlight-chip">最多姫獲得：${escapeHtml(hl.topHime.name)}（+${hl.topHime.value}枚）</span>`;
  }
  if (hl.topLost) {
    hlWrap.innerHTML += `<span class="highlight-chip">最大坊主被弾：${escapeHtml(hl.topLost.name)}（-${hl.topLost.value}枚）</span>`;
  }
  if (hl.semimaruDrawer) {
    hlWrap.innerHTML += `<span class="highlight-chip">蝉丸発動：${escapeHtml(hl.semimaruDrawer)}</span>`;
  }

  $('result-modal').classList.remove('hidden');
}

/* ==========================================
   Event Wiring & Initialization
   ========================================== */
function bindEvents() {
  // Header buttons
  $('btn-open-encyclopedia').addEventListener('click', () => openCharModal('browse'));
  $('btn-open-rules').addEventListener('click', openRulesModal);
  $('btn-toggle-sound').addEventListener('click', () => {
    appState.soundEnabled = !appState.soundEnabled;
    soundFx.setEnabled(appState.soundEnabled);
    const btn = $('btn-toggle-sound');
    btn.setAttribute('aria-pressed', String(appState.soundEnabled));
    btn.textContent = appState.soundEnabled ? '音 ON' : '音 OFF';
  });

  // Lobby player count
  document.querySelectorAll('[data-player-count]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.playerCount = Number(btn.dataset.playerCount);
      renderLobby();
    });
  });

  // Lobby quick pick buttons
  $('btn-random-all').addEventListener('click', () => randomizeOpponents(() => true));
  $('btn-random-top').addEventListener('click', () =>
    randomizeOpponents((c) => c.rarity === 'EX' || c.rarity === 'MR聖'),
  );
  $('btn-random-ur').addEventListener('click', () =>
    randomizeOpponents((c) => c.rarity === 'UR閃'),
  );

  $('btn-pick-player-icon').addEventListener('click', () => openCharModal('player'));

  document.querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.speed = btn.dataset.speed;
      renderLobby();
    });
  });

  $('btn-start-game').addEventListener('click', startGame);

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
    clearTimers();
    appState.autoPlay = false;
    renderLobby();
    showView('lobby');
  });

  // Result modal actions
  $('btn-rematch').addEventListener('click', startGame);
  $('btn-change-opponents').addEventListener('click', () => {
    $('result-modal').classList.add('hidden');
    clearTimers();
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
      return;
    }
    if (
      appState.currentView === 'game' &&
      (e.key === ' ' || e.key === 'Enter') &&
      document.activeElement?.tagName !== 'INPUT' &&
      document.activeElement?.tagName !== 'BUTTON' &&
      $('char-modal').classList.contains('hidden') &&
      $('rules-modal').classList.contains('hidden') &&
      $('result-modal').classList.contains('hidden')
    ) {
      const g = appState.game;
      if (g && !g.finished && g.players[g.turnIndex].isHuman) {
        e.preventDefault();
        performDrawStep();
      }
    }
  });
}

async function init() {
  bindEvents();
  try {
    const [charsRes, poemsRes] = await Promise.all([
      fetch('data/characters.json'),
      fetch('data/hyakunin_isshu.json'),
    ]);
    if (!charsRes.ok || !poemsRes.ok) {
      throw new Error('Failed to load game data files');
    }
    appState.characters = await charsRes.json();
    appState.poems = await poemsRes.json();

    const charCount = appState.characters.length;
    $('header-subtitle').textContent = `放置少女 × 小倉百人一首 坊主めくり（コラボ除く全${charCount}副将）`;
    $('lobby-opponents-sub').textContent = `枠をタップすると全${charCount}キャラ（コラボ除く）から指名できます`;
    $('btn-random-all').textContent = `全${charCount}キャラから`;

    // Pick 3 exciting initial opponents from EX / MR聖 / UR閃 tiers
    const topPool = appState.characters.filter(
      (c) => c.rarity === 'EX' || c.rarity === 'MR聖' || c.rarity === 'UR閃',
    );
    appState.opponents = pickRandomUnique(topPool, 3);

    renderLobby();
    showView('lobby');
  } catch (err) {
    console.error(err);
    $('loading-view').innerHTML =
      '<p>データの読み込みに失敗しました。ローカルHTTPサーバー経由で開いてください。</p>';
  }
}

void init();
