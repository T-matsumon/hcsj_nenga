/**
 * Pure Bozu Mekuri (坊主めくり) game engine for 放置めくり.
 * Zero DOM dependencies so it can be unit-tested directly in Node.
 */

export const DEFAULT_RULES = {
  semimaruRule: true,
  himeExtraTurn: false,
  emperorExtraTurn: false,
};

/**
 * Returns a new Fisher-Yates shuffled copy of cards.
 * @template T
 * @param {readonly T[]} cards
 * @param {() => number} [rng]
 * @returns {T[]}
 */
export function shuffleDeck(cards, rng = Math.random) {
  const arr = cards.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Builds a balanced deck for full (100) or shortened (30 / 50) Bozu Mekuri games.
 */
export function buildDeck(poems, deckSize = 100, rules = DEFAULT_RULES, rng = Math.random) {
  if (!Array.isArray(poems)) return [];
  const target = Math.round(Number(deckSize));
  if (!Number.isFinite(target) || target >= poems.length) {
    return shuffleDeck(poems, rng);
  }

  const semimaruPool = shuffleDeck(
    poems.filter((p) => p.isSemimaru),
    rng,
  );
  const bozuPool = shuffleDeck(
    poems.filter((p) => p.type === 'bozu' && !p.isSemimaru),
    rng,
  );
  const himePool = shuffleDeck(
    poems.filter((p) => p.type === 'hime'),
    rng,
  );
  const tonoPool = shuffleDeck(
    poems.filter((p) => p.type === 'tono'),
    rng,
  );

  const semimaruOn = Boolean(rules?.semimaruRule ?? DEFAULT_RULES.semimaruRule);
  let counts;
  if (target === 30) {
    counts = semimaruOn
      ? { semimaru: 1, bozu: 4, hime: 6, tono: 19 }
      : { semimaru: 0, bozu: 4, hime: 6, tono: 20 };
  } else if (target === 50) {
    counts = semimaruOn
      ? { semimaru: 1, bozu: 6, hime: 10, tono: 33 }
      : { semimaru: 0, bozu: 6, hime: 11, tono: 33 };
  } else {
    const semiCount = semimaruOn && target >= 20 ? 1 : 0;
    const rem = Math.max(0, target - semiCount);
    const bozuCount = Math.round(rem * 0.12);
    const himeCount = Math.round(rem * 0.21);
    const tonoCount = Math.max(0, rem - bozuCount - himeCount);
    counts = { semimaru: semiCount, bozu: bozuCount, hime: himeCount, tono: tonoCount };
  }

  const combined = [
    ...semimaruPool.slice(0, counts.semimaru),
    ...bozuPool.slice(0, counts.bozu),
    ...himePool.slice(0, counts.hime),
    ...tonoPool.slice(0, counts.tono),
  ];

  if (combined.length < target) {
    const used = new Set(combined.map((p) => p.number));
    const extras = shuffleDeck(
      poems.filter((p) => !used.has(p.number)),
      rng,
    );
    combined.push(...extras.slice(0, target - combined.length));
  }

  return shuffleDeck(combined.slice(0, target), rng);
}

/**
 * Creates initial immutable-friendly game state.
 */
export function createGameState({ players, deck, rules = {} }) {
  const normalizedRules = {
    semimaruRule: rules.semimaruRule ?? DEFAULT_RULES.semimaruRule,
    himeExtraTurn: rules.himeExtraTurn ?? DEFAULT_RULES.himeExtraTurn,
    emperorExtraTurn: rules.emperorExtraTurn ?? DEFAULT_RULES.emperorExtraTurn,
  };

  return {
    rules: normalizedRules,
    initialDeckSize: deck.length,
    deck: deck.slice(),
    field: [],
    turnIndex: 0,
    turnCount: 0,
    players: players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      isHuman: Boolean(p.isHuman),
      isBot: Boolean(p.isBot ?? !p.isHuman),
      colorIndex: typeof p.colorIndex === 'number' ? p.colorIndex : idx % 8,
      character: p.character ?? null,
      hand: [],
      stats: {
        tono: 0,
        hime: 0,
        bozu: 0,
        semimaru: 0,
        maxSteal: 0,
        maxLost: 0,
      },
    })),
    history: [],
    lastAction: null,
    finished: deck.length === 0,
  };
}

/**
 * Draws the top card from the deck for the current turn's player,
 * mutating state in place and returning the rich action summary.
 */
export function drawCard(state) {
  if (state.finished || state.deck.length === 0) {
    state.finished = true;
    return null;
  }

  const card = state.deck.pop();
  const actorIndex = state.turnIndex;
  const actor = state.players[actorIndex];
  state.turnCount += 1;

  let outcomeType = 'tono';
  let delta = 0;
  let fieldTaken = 0;
  let lostCount = 0;
  let totalDumped = 0;
  let extraTurn = false;
  const playerDeltas = {};

  for (const p of state.players) {
    playerDeltas[p.id] = 0;
  }

  if (card.isSemimaru && state.rules.semimaruRule) {
    // 蝉丸特殊ルール: 全員の手札を場に出す
    outcomeType = 'semimaru';
    actor.stats.semimaru += 1;
    for (const p of state.players) {
      const count = p.hand.length;
      if (count > 0) {
        state.field.push(...p.hand);
        p.hand = [];
        p.stats.maxLost = Math.max(p.stats.maxLost, count);
        playerDeltas[p.id] = -count;
        totalDumped += count;
      }
    }
    lostCount = -playerDeltas[actor.id];
    delta = -lostCount;
    state.field.push(card);
    totalDumped += 1;
  } else if (card.type === 'bozu') {
    // 坊主: めくった人の手札をすべて場に出す
    outcomeType = 'bozu';
    actor.stats.bozu += 1;
    lostCount = actor.hand.length;
    if (lostCount > 0) {
      state.field.push(...actor.hand);
      actor.hand = [];
      actor.stats.maxLost = Math.max(actor.stats.maxLost, lostCount);
    }
    state.field.push(card);
    delta = -lostCount;
    playerDeltas[actor.id] = delta;
    totalDumped = lostCount + 1;
  } else if (card.type === 'hime') {
    // 姫: 場の札すべて＋この姫を手札に加える
    outcomeType = 'hime';
    actor.stats.hime += 1;
    fieldTaken = state.field.length;
    actor.hand.push(...state.field, card);
    state.field = [];
    delta = fieldTaken + 1;
    playerDeltas[actor.id] = delta;
    actor.stats.maxSteal = Math.max(actor.stats.maxSteal, delta);

    if (state.rules.himeExtraTurn && state.deck.length > 0) {
      extraTurn = true;
    }
  } else {
    // 殿（男性歌人・天皇含む）
    const isMaleEmperor = Boolean(card.isEmperor);
    outcomeType = isMaleEmperor ? 'emperor' : 'tono';
    actor.stats.tono += 1;
    actor.hand.push(card);
    delta = 1;
    playerDeltas[actor.id] = 1;

    if (state.rules.emperorExtraTurn && isMaleEmperor && state.deck.length > 0) {
      extraTurn = true;
    }
  }

  const remainingDeck = state.deck.length;
  if (remainingDeck === 0) {
    state.finished = true;
    extraTurn = false;
  } else if (!extraTurn) {
    state.turnIndex = (state.turnIndex + 1) % state.players.length;
  }

  const action = {
    turn: state.turnCount,
    playerId: actor.id,
    playerIndex: actorIndex,
    playerName: actor.name,
    playerColorIndex: actor.colorIndex,
    isHuman: actor.isHuman,
    card,
    outcomeType,
    delta,
    playerDeltas,
    fieldTaken,
    lostCount,
    totalDumped,
    extraTurn,
    remainingDeck,
    fieldCountAfter: state.field.length,
    handCountAfter: actor.hand.length,
  };

  state.lastAction = action;
  state.history.push(action);
  return action;
}

/**
 * Returns players ranked descending by hand count with tie-aware ranks (1, 1, 3...).
 */
export function getRankings(state) {
  const sorted = state.players
    .slice()
    .sort((a, b) => {
      if (b.hand.length !== a.hand.length) return b.hand.length - a.hand.length;
      if (b.stats.hime !== a.stats.hime) return b.stats.hime - a.stats.hime;
      return a.stats.bozu - b.stats.bozu;
    });

  let currentRank = 1;
  return sorted.map((player, idx) => {
    if (idx > 0 && player.hand.length < sorted[idx - 1].hand.length) {
      currentRank = idx + 1;
    }
    return {
      rank: currentRank,
      player,
      count: player.hand.length,
    };
  });
}

/**
 * Returns notable highlights from a finished match.
 */
export function getMatchHighlights(state) {
  const topHime = state.players.reduce((best, p) =>
    p.stats.maxSteal > best.stats.maxSteal ? p : best,
  );
  const topLost = state.players.reduce((best, p) =>
    p.stats.maxLost > best.stats.maxLost ? p : best,
  );
  const semimaruDrawer = state.players.find((p) => p.stats.semimaru > 0) ?? null;

  return {
    topHime: topHime.stats.maxSteal > 1 ? { name: topHime.name, value: topHime.stats.maxSteal } : null,
    topLost: topLost.stats.maxLost > 0 ? { name: topLost.name, value: topLost.stats.maxLost } : null,
    semimaruDrawer: semimaruDrawer ? semimaruDrawer.name : null,
  };
}
