export async function fetchWithTimeout(url, opts = {}, ms = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function fetchJson(url, opts = {}, ms = 20000) {
  const r = await fetchWithTimeout(url, opts, ms);
  const text = await r.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!r.ok) {
    const msg = data?.error?.message || data?.error_description || data?.error || data?.raw || r.statusText;
    const e = new Error(`${r.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`.slice(0, 500));
    e.status = r.status;
    e.data = data;
    throw e;
  }
  return data;
}

export const BASES = {
  gemini: () => process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com',
  places: () => process.env.PLACES_BASE || 'https://places.googleapis.com',
  oauth: () => process.env.GOOGLE_OAUTH_BASE || 'https://accounts.google.com',
  token: () => process.env.GOOGLE_TOKEN_BASE || 'https://oauth2.googleapis.com',
  gmail: () => process.env.GMAIL_BASE || 'https://gmail.googleapis.com',
  ig: () => process.env.IG_BASE || 'https://graph.instagram.com',
  nominatim: () => process.env.NOMINATIM_BASE || 'https://nominatim.openstreetmap.org',
  overpass: () => (process.env.OVERPASS_BASE ? [process.env.OVERPASS_BASE] : ['https://overpass-api.de', 'https://overpass.kumi.systems']),
};

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Strip em/en dashes the AI likes to sneak in. Raghav's rule: no em dashes.
export function cleanCopy(s) {
  if (!s) return s;
  return String(s)
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/,\s*,/g, ',')
    .replace(/ ,/g, ',')
    .trim();
}
