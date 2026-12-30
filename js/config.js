/**
 * Deployment & cross-link configuration for 放置めくり.
 * Works seamlessly on both GitHub Pages (static offline) and Cloudflare Workers (online + offline).
 */

export const GITHUB_PAGES_URL = 'https://t-matsumon.github.io/hcsj_nenga/';

/**
 * Set this to your deployed Cloudflare Workers URL once created,
 * e.g. 'https://houchi-mekuri.<your-subdomain>.workers.dev'.
 */
export const DEFAULT_ONLINE_URL = 'https://houchi-mekuri.matsumon.workers.dev';

const ONLINE_URL_STORAGE_KEY = 'hcsj_online_url';

export function normalizeOnlineUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    // Keep origin + path without trailing query/hash, strip trailing slash
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return '';
  }
}

export function getSavedOnlineUrl() {
  if (typeof window === 'undefined') return normalizeOnlineUrl(DEFAULT_ONLINE_URL);
  try {
    const params = new URLSearchParams(window.location.search);
    const paramUrl = normalizeOnlineUrl(params.get('online'));
    if (paramUrl) {
      window.localStorage.setItem(ONLINE_URL_STORAGE_KEY, paramUrl);
      return paramUrl;
    }
  } catch {
    // ignore storage/url errors
  }

  try {
    const stored = normalizeOnlineUrl(window.localStorage.getItem(ONLINE_URL_STORAGE_KEY));
    if (stored) return stored;
  } catch {
    // ignore storage errors
  }

  return normalizeOnlineUrl(DEFAULT_ONLINE_URL);
}

export function saveOnlineUrl(raw) {
  const normalized = normalizeOnlineUrl(raw);
  if (typeof window === 'undefined') return normalized;
  try {
    if (normalized) {
      window.localStorage.setItem(ONLINE_URL_STORAGE_KEY, normalized);
    } else {
      window.localStorage.removeItem(ONLINE_URL_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return normalized;
}
