/**
 * Zero-DOM shared constants for both browser client and Cloudflare Workers backend.
 */

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const STAMP_COOLDOWN_MS = 1000;
export const DECK_SIZES = [30, 50, 100];
export const DEFAULT_DECK_SIZE = 100;

export function normalizeDeckSize(val) {
  const n = Math.round(Number(val));
  return DECK_SIZES.includes(n) ? n : DEFAULT_DECK_SIZE;
}

export const PLAYER_COLORS = [
  { id: 'hi', name: '緋', hex: '#E04F45', soft: 'rgba(224, 79, 69, 0.22)', text: '#FF9E96', onLight: '#B42A22' },
  { id: 'ruri', name: '瑠璃', hex: '#3B82F6', soft: 'rgba(59, 130, 246, 0.22)', text: '#93C5FD', onLight: '#1D4ED8' },
  { id: 'yamabuki', name: '山吹', hex: '#EAB308', soft: 'rgba(234, 179, 8, 0.22)', text: '#FDE047', onLight: '#A16207' },
  { id: 'wakatake', name: '若竹', hex: '#10B981', soft: 'rgba(16, 185, 129, 0.22)', text: '#6EE7B7', onLight: '#047857' },
  { id: 'fuji', name: '藤', hex: '#A855F7', soft: 'rgba(168, 85, 247, 0.22)', text: '#D8B4FE', onLight: '#7E22CE' },
  { id: 'sakura', name: '桜', hex: '#EC4899', soft: 'rgba(236, 72, 153, 0.22)', text: '#F9A8D4', onLight: '#BE185D' },
  { id: 'asagi', name: '浅葱', hex: '#06B6D4', soft: 'rgba(6, 182, 212, 0.22)', text: '#67E8F9', onLight: '#0E7490' },
  { id: 'kaki', name: '柿', hex: '#F97316', soft: 'rgba(249, 115, 22, 0.22)', text: '#FDBA74', onLight: '#C2410C' },
];

export const STAMPS = [
  { id: 'yoroshiku', label: 'よろしく！', badge: '挨拶', tone: 'friendly', icon: '🙏' },
  { id: 'nice', label: 'ナイス！', badge: '称賛', tone: 'praise', icon: '👏' },
  { id: 'arigato', label: 'ありがと！', badge: '感謝', tone: 'thanks', icon: '✨' },
  { id: 'yabai', label: 'やばい…', badge: 'ピンチ', tone: 'panic', icon: '💦' },
  { id: 'himekoi', label: '姫こい！！', badge: '祈願', tone: 'pray', icon: '🌸' },
  { id: 'itadaki', label: 'いただき♪', badge: '総取り', tone: 'steal', icon: '👑' },
  { id: 'asshou', label: '圧勝〜♪', badge: '煽り', tone: 'taunt', icon: '😏' },
  { id: 'donmai', label: 'どんまい', badge: '煽り', tone: 'tease', icon: '🍵' },
];

export function getPlayerColor(index) {
  const n = PLAYER_COLORS.length;
  const safe = Number.isInteger(index) ? ((index % n) + n) % n : 0;
  return PLAYER_COLORS[safe];
}

export function getStampById(id) {
  return STAMPS.find((s) => s.id === id) ?? null;
}

export function getStampSide(seatIndex) {
  return Number(seatIndex) % 2 === 0 ? 'left' : 'right';
}
