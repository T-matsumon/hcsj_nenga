/**
 * Zero-DOM X (Twitter) result share text formatter and intent URL builder.
 */

const MEDALS = ['🥇', '🥈', '🥉'];

function truncateName(name, maxChars = 10) {
  const chars = Array.from(String(name || '主将'));
  if (chars.length <= maxChars) return chars.join('');
  return `${chars.slice(0, maxChars).join('')}…`;
}

/**
 * Estimates X's weighted character count (URLs=23, ASCII=1, CJK/emoji=2).
 */
export function estimateXWeightedLength(text) {
  const input = String(text || '');
  const urlRegex = /https?:\/\/\S+/g;
  let total = 0;
  let lastIndex = 0;
  let match;

  while ((match = urlRegex.exec(input)) !== null) {
    const chunk = input.slice(lastIndex, match.index);
    total += countNonUrlWeight(chunk) + 23;
    lastIndex = urlRegex.lastIndex;
  }
  total += countNonUrlWeight(input.slice(lastIndex));
  return total;
}

function countNonUrlWeight(chunk) {
  let w = 0;
  for (const ch of chunk) {
    const cp = ch.codePointAt(0);
    // ASCII and common Latin-1 / narrow punctuation count as 1; CJK & emoji count as 2
    if (cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f)) {
      w += 1;
    } else {
      w += 2;
    }
  }
  return w;
}

function pickHighlightLine(highlights) {
  if (!highlights) return '';
  if (highlights.semimaruDrawer) {
    return `⚡ 蝉丸発動：${truncateName(highlights.semimaruDrawer, 8)}`;
  }
  if (highlights.topHime && highlights.topHime.value >= 3) {
    return `🌸 最多姫：${truncateName(highlights.topHime.name, 8)}（+${highlights.topHime.value}枚）`;
  }
  if (highlights.topLost && highlights.topLost.value >= 3) {
    return `🔔 最大坊主：${truncateName(highlights.topLost.name, 8)}（-${highlights.topLost.value}枚）`;
  }
  return '';
}

function stripRoomParam(rawUrl) {
  if (!rawUrl) return '';
  try {
    const u = new URL(String(rawUrl));
    u.searchParams.delete('room');
    // Keep clean canonical URL (drop empty trailing '?')
    return u.toString();
  } catch {
    return '';
  }
}

/**
 * Builds a concise, X-limit-safe Japanese match summary without leaking room codes.
 */
export function buildResultShareText({
  mode = 'offline',
  deckSize = 100,
  rankings = [],
  highlights = null,
  yourId = null,
  isSpectator = false,
  shareUrl = '',
}) {
  const safeUrl = stripRoomParam(shareUrl);
  const deckLabel = deckSize === 100 ? '100枚' : `${deckSize}枚短縮版`;
  const modeLabel = mode === 'online' ? 'オンライン' : 'CPU';
  const count = rankings.length;

  const header = `🎴 放置めくり【${deckLabel}・${modeLabel}${count}人戦】`;

  let outcomeLine = '';
  if (isSpectator && rankings[0]) {
    outcomeLine = `👀 観戦リザルト（優勝：${truncateName(rankings[0].player.name)} ${rankings[0].count}枚）`;
  } else {
    const myEntry = rankings.find((r) =>
      yourId ? r.player.id === yourId : Boolean(r.player.isHuman),
    );
    if (myEntry) {
      outcomeLine =
        myEntry.rank === 1
          ? `🏆 1位優勝（${myEntry.count}枚）！`
          : `📊 結果：${myEntry.rank}位（${myEntry.count}枚）`;
    }
  }

  const formatPodium = (maxRows) => {
    const rows = rankings.slice(0, maxRows).map((r, idx) => {
      const medal = MEDALS[r.rank - 1] ?? `${r.rank}位`;
      const name = truncateName(r.player.name, idx === 0 ? 10 : 9);
      return `${medal} ${name} ${r.count}枚`;
    });
    if (rankings.length > maxRows) {
      rows.push(`…ほか${rankings.length - maxRows}人`);
    }
    return rows.join('\n');
  };

  const highlightLine = pickHighlightLine(highlights);
  const footer = safeUrl ? `#放置少女 #放置めくり\n${safeUrl}` : '#放置少女 #放置めくり';

  const candidates = [
    [header, outcomeLine, formatPodium(3), highlightLine, footer],
    [header, outcomeLine, formatPodium(3), footer],
    [header, outcomeLine, formatPodium(2), footer],
    [header, outcomeLine, footer],
  ];

  for (const parts of candidates) {
    const text = parts.filter(Boolean).join('\n');
    if (estimateXWeightedLength(text) <= 280) {
      return text;
    }
  }

  return `${header}\n${outcomeLine}\n${footer}`;
}

export function buildXIntentUrl(text) {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(String(text || ''))}`;
}
