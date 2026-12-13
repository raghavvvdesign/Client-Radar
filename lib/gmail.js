import { getSetting, setSetting, httpError } from './db.js';
import { fetchJson, BASES } from './http.js';

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
].join(' ');

async function creds() {
  const keys = await getSetting('keys');
  const id = process.env.GOOGLE_CLIENT_ID || keys.googleClientId;
  const secret = process.env.GOOGLE_CLIENT_SECRET || keys.googleClientSecret;
  if (!id || !secret) throw httpError(400, 'Add your Google OAuth Client ID and secret in Settings first.');
  return { id, secret };
}

export function appOrigin(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const proto = (req.headers['x-forwarded-proto'] || (/^(localhost|127\.0\.0\.1)/.test(host) ? 'http' : 'https')).split(',')[0];
  return `${proto}://${host}`;
}

export async function authUrl(req, state) {
  const { id } = await creds();
  const p = new URLSearchParams({
    client_id: id,
    redirect_uri: appOrigin(req) + '/api/google/callback',
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${BASES.oauth()}/o/oauth2/v2/auth?${p}`;
}

export async function exchangeCode(req, code) {
  const { id, secret } = await creds();
  const tok = await fetchJson(`${BASES.token()}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: id,
      client_secret: secret,
      redirect_uri: appOrigin(req) + '/api/google/callback',
      grant_type: 'authorization_code',
    }),
  });
  const g = {
    refresh_token: tok.refresh_token,
    access_token: tok.access_token,
    expires_at: Date.now() + (tok.expires_in - 60) * 1000,
    needsReconnect: false,
  };
  const prof = await fetchJson(`${BASES.gmail()}/gmail/v1/users/me/profile`, { headers: { authorization: `Bearer ${tok.access_token}` } });
  g.email = prof.emailAddress;
  const old = await getSetting('google');
  if (!g.refresh_token) g.refresh_token = old.refresh_token; // Google only returns it on first consent
  await setSetting('google', { ...old, ...g, connectedAt: new Date().toISOString() });
  return g.email;
}

async function accessToken() {
  const g = await getSetting('google');
  if (!g.refresh_token) throw httpError(400, 'Gmail is not connected. Connect it in Settings.');
  if (g.access_token && g.expires_at > Date.now()) return { token: g.access_token, g };
  const { id, secret } = await creds();
  try {
    const tok = await fetchJson(`${BASES.token()}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: g.refresh_token, grant_type: 'refresh_token' }),
    });
    const next = { ...g, access_token: tok.access_token, expires_at: Date.now() + (tok.expires_in - 60) * 1000, needsReconnect: false };
    await setSetting('google', next);
    return { token: tok.access_token, g: next };
  } catch (e) {
    if (/invalid_grant|expired|revoked/i.test(e.message)) {
      await setSetting('google', { ...g, needsReconnect: true, access_token: null });
      throw httpError(401, 'Gmail connection expired. Hit "Reconnect Gmail" in Settings.');
    }
    throw e;
  }
}

function encodeHeader(s) {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
}

function buildRaw({ from, fromName, to, subject, body, inReplyTo }) {
  const headers = [
    `From: ${fromName ? `${encodeHeader(fromName)} <${from}>` : from}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ];
  if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`);
  const b64 = Buffer.from(body, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  return Buffer.from(headers.join('\r\n') + '\r\n\r\n' + b64).toString('base64url');
}

export async function sendEmail({ to, subject, body, threadId, inReplyTo }) {
  const { token, g } = await accessToken();
  const profile = await getSetting('profile');
  const raw = buildRaw({ from: g.email, fromName: profile.name, to, subject, body, inReplyTo });
  const sent = await fetchJson(`${BASES.gmail()}/gmail/v1/users/me/messages/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(threadId ? { raw, threadId } : { raw }),
  });
  let messageId = null;
  try {
    const meta = await fetchJson(
      `${BASES.gmail()}/gmail/v1/users/me/messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    messageId = (meta.payload?.headers || []).find((h) => h.name.toLowerCase() === 'message-id')?.value || null;
  } catch {}
  return { id: sent.id, threadId: sent.threadId, messageId };
}

// Did anyone other than me write in this thread? Also spots bounces.
export async function checkThread(threadId) {
  const { token, g } = await accessToken();
  const t = await fetchJson(
    `${BASES.gmail()}/gmail/v1/users/me/threads/${threadId}?format=metadata&metadataHeaders=From`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  const me = (g.email || '').toLowerCase();
  let replied = false, bounced = false, snippet = '';
  for (const m of t.messages || []) {
    const from = ((m.payload?.headers || []).find((h) => h.name.toLowerCase() === 'from')?.value || '').toLowerCase();
    if (!from || from.includes(me)) continue;
    if (/mailer-daemon|postmaster|mail delivery/i.test(from)) bounced = true;
    else { replied = true; snippet = m.snippet || ''; }
  }
  return { replied, bounced, snippet };
}

export async function gmailStatus() {
  const g = await getSetting('google');
  let configured = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  if (!configured) {
    const keys = await getSetting('keys');
    configured = !!(keys.googleClientId && keys.googleClientSecret);
  }
  return { configured, connected: !!g.refresh_token && !g.needsReconnect, email: g.email || null, needsReconnect: !!g.needsReconnect };
}
