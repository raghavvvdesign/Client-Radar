import { getSetting, setSetting, sql, httpError, log } from './db.js';
import { fetchJson, BASES } from './http.js';

async function token() {
  const ig = await getSetting('instagram');
  const t = ig.token || process.env.INSTAGRAM_TOKEN;
  if (!t) throw httpError(400, 'Paste your Instagram access token in Settings first.');
  return { t, ig };
}

function api(path, t, params = {}) {
  const q = new URLSearchParams({ ...params, access_token: t });
  return fetchJson(`${BASES.ig()}${path}${path.includes('?') ? '&' : '?'}${q}`);
}

export async function connectInstagram(rawToken) {
  const t = String(rawToken || '').trim();
  if (!t) throw httpError(400, 'Token is empty.');
  let me;
  try {
    me = await api('/me', t, { fields: 'user_id,username' });
  } catch (e) {
    throw httpError(400, "Instagram didn't accept that token: " + e.message);
  }
  const ig = { token: t, username: me.username, userId: me.user_id || me.id, connectedAt: new Date().toISOString(), refreshedAt: Date.now() };
  await setSetting('instagram', ig);
  return ig;
}

// Long-lived tokens last 60 days; refresh roughly weekly so it never dies.
export async function maybeRefreshToken() {
  const { t, ig } = await token();
  if (ig.refreshedAt && Date.now() - ig.refreshedAt < 6 * 86400e3) return false;
  try {
    const r = await api('/refresh_access_token', t, { grant_type: 'ig_refresh_token' });
    await setSetting('instagram', { ...ig, token: r.access_token || t, refreshedAt: Date.now() });
    return true;
  } catch (e) {
    await log(null, 'instagram', 'Token refresh failed: ' + e.message);
    return false;
  }
}

async function conversations(t) {
  const attempts = [
    'participants,updated_time,messages.limit(6){id,message,from,created_time,story}',
    'participants,updated_time,messages.limit(6){id,message,from,created_time}',
  ];
  let lastErr;
  for (const fields of attempts) {
    try {
      return await api('/me/conversations', t, { platform: 'instagram', fields, limit: '25' });
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

// Pull comments on recent posts + DMs + story replies into the warm inbox.
export async function syncInstagram() {
  const { t, ig } = await token();
  const me = (ig.username || '').toLowerCase();
  const items = [];
  const errors = [];

  try {
    const media = await api('/me/media', t, { fields: 'id,caption,permalink,timestamp', limit: '12' });
    for (const m of media.data || []) {
      try {
        const c = await api(`/${m.id}/comments`, t, { fields: 'id,text,timestamp,username', limit: '50' });
        for (const cm of c.data || []) {
          if (!cm.username || cm.username.toLowerCase() === me) continue;
          items.push({ id: 'c_' + cm.id, kind: 'comment', username: cm.username, text: cm.text || '', permalink: m.permalink, context: (m.caption || '').slice(0, 300), happened_at: cm.timestamp });
        }
      } catch (e) { errors.push('comments: ' + e.message); }
    }
  } catch (e) { errors.push('posts: ' + e.message); }

  try {
    const conv = await conversations(t);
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
  if (!items.length && errors.length) throw httpError(502, 'Instagram sync failed: ' + errors[0]);
  return { found: items.length, added, errors };
}
