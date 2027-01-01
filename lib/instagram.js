import { getSetting, setSetting, sql, httpError, log } from './db.js';
import { fetchJson, BASES } from './http.js';

// Meta moved new apps to the "Instagram API with Unified Login" (Dec 2026).
// Login goes through Facebook Login for Business with a configuration ID, and
// the token is a system-user token that never expires. API calls go to
// graph.facebook.com/{ig-user-id}. Old Instagram Login tokens (graph.instagram.com)
// still work if one was pasted by hand, so both modes are supported below.

async function igCreds() {
  const keys = await getSetting('keys');
  const id = process.env.INSTAGRAM_APP_ID || keys.igAppId;
  const secret = process.env.INSTAGRAM_APP_SECRET || keys.igAppSecret;
  const configId = process.env.INSTAGRAM_CONFIG_ID || keys.igConfigId;
  if (!id || !secret) throw httpError(400, 'Add your Meta App ID and app secret in Settings first.');
  return { id, secret, configId };
}

// "Connect Instagram" button: Meta's own login screen, no password ever touches this app.
export async function igAuthUrl(origin, state) {
  const { id, configId } = await igCreds();
  if (!configId) throw httpError(400, 'Add the Configuration ID from Meta (API setup with Unified login) in Settings first.');
  const p = new URLSearchParams({
    client_id: id,
    config_id: configId,
    redirect_uri: origin + '/api/instagram/callback',
    response_type: 'code',
    override_default_response_type: 'true',
    state,
  });
  return `${BASES.fbDialog()}/dialog/oauth?${p}`;
}

export async function igExchangeCode(origin, code) {
  const { id, secret } = await igCreds();
  const r = await fetchJson(`${BASES.fb()}/oauth/access_token?${new URLSearchParams({
    client_id: id,
    client_secret: secret,
    redirect_uri: origin + '/api/instagram/callback',
    code: String(code).replace(/#_$/, ''),
  })}`);
  return connectInstagram(r.access_token);
}

async function token() {
  const ig = await getSetting('instagram');
  const t = ig.token || process.env.INSTAGRAM_TOKEN;
  if (!t) throw httpError(400, 'Connect Instagram in Settings first.');
  return { t, ig };
}

async function call(base, path, t, params = {}) {
  const q = new URLSearchParams({ ...params, access_token: t });
  try {
    return await fetchJson(`${base}${path}${path.includes('?') ? '&' : '?'}${q}`);
  } catch (e) {
    // Keep Meta's error code so a block can be told apart from an expired login.
    const m = e.data?.error;
    if (m?.code) e.message += ` (Meta code ${m.code}${m.error_subcode ? '/' + m.error_subcode : ''})`;
    throw e;
  }
}

// Where API calls go for the connected account.
function target(ig) {
  return ig.mode === 'unified'
    ? { base: BASES.fb(), me: '/' + ig.userId }
    : { base: BASES.ig(), me: '/me' };
}

export async function connectInstagram(rawToken) {
  const t = String(rawToken || '').trim();
  if (!t) throw httpError(400, 'Token is empty.');

  // Unified Login token: find the Instagram account(s) the person shared.
  let unifiedErr;
  try {
    const r = await call(BASES.fb(), '/me/assigned_instagram_accounts', t);
    const acct = (r.data || [])[0];
    if (!acct) throw new Error('No Instagram account was shared. Reconnect and tick your Instagram account.');
    let username = acct.username;
    if (!username) {
      try { username = (await call(BASES.fb(), '/' + acct.id, t, { fields: 'username' })).username; } catch { /* keep going without it */ }
    }
    const ig = { mode: 'unified', token: t, username: username || acct.id, userId: acct.id, connectedAt: new Date().toISOString() };
    await setSetting('instagram', ig);
    return ig;
  } catch (e) { unifiedErr = e; }

  // Older Instagram Login token pasted by hand.
  try {
    const me = await call(BASES.ig(), '/me', t, { fields: 'user_id,username' });
    const ig = { mode: 'legacy', token: t, username: me.username, userId: me.user_id || me.id, connectedAt: new Date().toISOString(), refreshedAt: Date.now() };
    await setSetting('instagram', ig);
    return ig;
  } catch {
    throw httpError(400, "Instagram didn't accept that token: " + unifiedErr.message);
  }
}

// Unified Login tokens never expire. Old Instagram Login tokens last 60 days,
// so those get refreshed roughly weekly.
export async function maybeRefreshToken() {
  const { t, ig } = await token();
  if (ig.mode === 'unified') return false;
  if (ig.refreshedAt && Date.now() - ig.refreshedAt < 6 * 86400e3) return false;
  try {
    const r = await call(BASES.ig(), '/refresh_access_token', t, { grant_type: 'ig_refresh_token' });
    await setSetting('instagram', { ...ig, token: r.access_token || t, refreshedAt: Date.now() });
    return true;
  } catch (e) {
    await log(null, 'instagram', 'Token refresh failed: ' + e.message);
    return false;
  }
}

async function conversations(base, me, t) {
  const attempts = [
    'participants,updated_time,messages.limit(6){id,message,from,created_time,story}',
    'participants,updated_time,messages.limit(6){id,message,from,created_time}',
  ];
  let lastErr;
  for (const fields of attempts) {
    try {
      return await call(base, `${me}/conversations`, t, { platform: 'instagram', fields, limit: '25' });
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

// Pull comments on recent posts + DMs + story replies into the warm inbox.
export async function syncInstagram() {
  const { t, ig } = await token();
  const { base, me: mePath } = target(ig);
  const me = (ig.username || '').toLowerCase();
  const items = [];
  const errors = [];

  try {
    const media = await call(base, `${mePath}/media`, t, { fields: 'id,caption,permalink,timestamp', limit: '12' });
    for (const m of media.data || []) {
      try {
        const c = await call(base, `/${m.id}/comments`, t, { fields: 'id,text,timestamp,username', limit: '50' });
        for (const cm of c.data || []) {
          if (!cm.username || cm.username.toLowerCase() === me) continue;
          items.push({ id: 'c_' + cm.id, kind: 'comment', username: cm.username, text: cm.text || '', permalink: m.permalink, context: (m.caption || '').slice(0, 300), happened_at: cm.timestamp });
        }
      } catch (e) { errors.push('comments: ' + e.message); }
    }
  } catch (e) { errors.push('posts: ' + e.message); }

  try {
    const conv = await conversations(base, mePath, t);
    for (const c of conv.data || []) {
      const msgs = c.messages?.data || [];
      const other = msgs.find((m) => m.from?.username && m.from.username.toLowerCase() !== me);
      if (!other) continue;
      const isStory = !!other.story;
      items.push({
        id: 'd_' + other.id,
        kind: isStory ? 'story_reply' : 'dm',
        username: other.from.username,
        text: other.message || (isStory ? '(replied to your story)' : '(sent an attachment)'),
        permalink: `https://ig.me/m/${other.from.username}`,
        context: isStory ? (other.story?.reply_to?.link || other.story?.mention?.link || 'your story') : '',
        happened_at: other.created_time,
      });
    }
  } catch (e) { errors.push('DMs: ' + e.message); }

  let added = 0;
  for (const it of items) {
    const r = await sql()`insert into warm (id, kind, username, text, permalink, context, happened_at)
      values (${it.id}, ${it.kind}, ${it.username}, ${it.text}, ${it.permalink}, ${it.context}, ${it.happened_at || null})
      on conflict (id) do nothing returning id`;
    added += r.length;
  }
  await setSetting('instagram', { ...(await getSetting('instagram')), lastSync: new Date().toISOString(), lastErrors: errors.slice(0, 3) });
  if (!items.length && errors.length) throw httpError(502, 'Instagram sync failed: ' + errors.slice(0, 2).join('; '));
  return { found: items.length, added, errors };
}
