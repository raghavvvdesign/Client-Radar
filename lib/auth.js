import crypto from 'node:crypto';
import { httpError } from './db.js';

const COOKIE = 'radar_session';
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

function secret() {
  const base = process.env.SESSION_SECRET || process.env.APP_PASSWORD;
  if (!base) throw httpError(500, 'APP_PASSWORD is not set in Vercel yet. Add it under Settings > Environment Variables, then redeploy.');
  return crypto.createHash('sha256').update('radar:' + base).digest();
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const good = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (p.exp < Date.now() / 1000) return null;
    return p;
  } catch {
    return null;
  }
}

export function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((c) => {
    const i = c.indexOf('=');
    if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}

export function isAuthed(req) {
  return !!verify(parseCookies(req)[COOKIE]);
}

export function login(req, res, password) {
  const real = process.env.APP_PASSWORD;
  if (!real) throw httpError(500, 'APP_PASSWORD is not set in Vercel yet.');
  const a = crypto.createHash('sha256').update(String(password || '')).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  if (!crypto.timingSafeEqual(a, b)) throw httpError(401, "That password didn't match.");
  const token = sign({ u: 'owner', exp: Math.floor(Date.now() / 1000) + MAX_AGE });
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`);
}

export function logout(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function isCron(req) {
  const s = process.env.CRON_SECRET;
  if (!s) return false;
  const a = crypto.createHash('sha256').update(String(req.headers.authorization || '')).digest();
  const b = crypto.createHash('sha256').update(`Bearer ${s}`).digest();
  return crypto.timingSafeEqual(a, b);
}

// short-lived signed state for OAuth round trips
export function makeState() {
  return sign({ s: crypto.randomBytes(8).toString('hex'), exp: Math.floor(Date.now() / 1000) + 600 });
}
export function checkState(state) {
  return !!verify(state);
}
