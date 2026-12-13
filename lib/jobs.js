import { sql, getSetting, setSetting, log, httpError } from './db.js';
import { domainOf, normalizeUrl, handleFrom, enrichWebsite } from './enrich.js';
import { placesSearch } from './places.js';
import { osmSearch } from './osm.js';
import { webDiscover, hiringSignals, scoreAndPitch } from './ai.js';
import { sendEmail, checkThread, gmailStatus } from './gmail.js';
import { syncInstagram, maybeRefreshToken } from './instagram.js';
import { sleep } from './http.js';

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function blocked() {
  const rows = await sql()`select value from blocklist`;
  return new Set(rows.map((r) => r.value.toLowerCase()));
}

// Insert raw prospects. Duplicates (same place, same website domain) are skipped.
export async function insertLeads(rows, { searchId = null } = {}) {
  const block = await blocked();
  let added = 0;
  const ids = [];
  for (const r of rows) {
    const website = normalizeUrl(r.website);
    const domain = domainOf(website);
    const email = EMAIL_RE.test(r.email || '') ? r.email.trim().toLowerCase() : '';
    if ((domain && block.has(domain)) || (email && block.has(email))) continue;
    const ig = handleFrom(r.instagram, 'instagram') || handleFrom(website, 'instagram');
    const x = handleFrom(r.x, 'x');
    const ref = r.source_ref || domain || slug(`${r.name}-${r.city || ''}`) || slug(r.post_url || '') || String(Date.now() + Math.random());
    const res = await sql()`insert into leads
      (source, source_ref, search_id, domain, name, category, city, address, website, phone, email, emails,
       instagram, linkedin, x, facebook, maps_url, rating, reviews, signal)
      values (${r.source || 'manual'}, ${ref}, ${searchId}, ${domain}, ${(r.name || domain || 'Unknown').slice(0, 200)},
       ${r.category || null}, ${r.city || null}, ${r.address || null}, ${website || null}, ${r.phone || null},
       ${email || null}, ${sql().json(email ? [email] : [])}, ${ig || null}, ${r.linkedin || null}, ${x || null}, ${r.facebook || null},
       ${r.maps_url || r.post_url || null}, ${r.rating ?? null}, ${r.reviews ?? null}, ${r.signal || null})
      on conflict do nothing returning id`;
    if (res.length) { added++; ids.push(res[0].id); }
  }
  return { added, ids };
}

export async function runSearch(search) {
  const profile = await getSetting('profile');
  const p = search.params || {};
  let rows = [];
  let sources = [];
  if (search.source === 'maps') {
    const q = [p.query, p.location && `in ${p.location}`].filter(Boolean).join(' ');
    rows = await placesSearch(q, { pages: p.pages || 1, minRating: p.minRating, maxReviews: p.maxReviews });
  } else if (search.source === 'osm') {
    const r = await osmSearch({ category: p.category, location: p.location, radiusKm: p.radiusKm, requireContact: p.requireContact !== false, nameContains: p.nameContains, limit: p.limit || 40 });
    rows = r.items;
  } else if (search.source === 'web') {
    const r = await webDiscover({ niche: p.niche || p.query, location: p.location, count: p.count || 10, focus: p.focus }, profile);
    rows = r.items.map((x) => ({ ...x, source: 'web', source_ref: domainOf(x.website) || undefined }));
    sources = r.sources;
  } else if (search.source === 'signals') {
    const r = await hiringSignals({ keywords: p.keywords, regions: p.regions || p.location, days: p.days || 30 }, profile);
    rows = r.items.map((x) => {
      const c = x.contact || '';
      return {
        source: 'signal',
        source_ref: x.post_url || undefined,
        name: x.name || 'Someone on ' + x.platform,
        category: `Post on ${x.platform || 'the web'}`,
        email: EMAIL_RE.test(c) ? c : '',
        instagram: /instagram/i.test(x.platform || '') ? c : '',
        x: /twitter|x\b/i.test(x.platform || '') ? (c.startsWith('@') ? c.slice(1) : c) : '',
        linkedin: /linkedin\.com/.test(c) ? c : '',
        post_url: x.post_url,
        signal: [x.snippet, x.posted && `(${x.posted})`].filter(Boolean).join(' '),
      };
    });
    sources = r.sources;
  } else {
    throw httpError(400, 'Unknown search type');
  }
  const { added, ids } = await insertLeads(rows, { searchId: search.id || null });
  if (search.id) await sql()`update searches set last_run = now(), last_count = ${added} where id = ${search.id}`;
  await log(null, 'search', `${search.name || search.source}: found ${rows.length}, ${added} new`);
  return { found: rows.length, added, ids, sources };
}

// Enrich + score + write pitches for the next batch of unprocessed leads.
export async function processLeads(limit = 6, ids = null) {
  const leads = ids
    ? await sql()`select * from leads where id = any(${ids}) limit ${limit}`
    : await sql()`select * from leads where processed = false order by id limit ${limit}`;
  if (!leads.length) return { processed: 0, remaining: 0 };

  await Promise.all(leads.map(async (l) => {
    if (l.site_notes?.enriched) return;
    const e = l.website ? await enrichWebsite(l.website) : { emails: [], notes: { signals: l.source === 'signal' ? [] : ['No website listed'] } };
    const emails = [...new Set([...(l.emails || []), ...(e.emails || [])])];
    const notes = { ...(e.notes || {}), enriched: true };
    l.emails = emails;
    l.email = l.email || emails[0] || null;
    l.instagram = l.instagram || e.instagram || null;
    l.linkedin = l.linkedin || e.linkedin || null;
    l.x = l.x || e.x || null;
    l.facebook = l.facebook || e.facebook || null;
    l.site_notes = notes;
    await sql()`update leads set emails = ${sql().json(emails)}, email = ${l.email}, instagram = ${l.instagram},
      linkedin = ${l.linkedin}, x = ${l.x}, facebook = ${l.facebook}, site_notes = ${sql().json(notes)}, updated_at = now()
      where id = ${l.id}`;
  }));

  const profile = await getSetting('profile');
  const results = await scoreAndPitch(leads, profile);
  const byId = new Map(results.map((r) => [r.id, r]));
  for (const l of leads) {
    const r = byId.get(l.id);
    if (!r) {
      await sql()`update leads set processed = true, score = 0, score_reason = 'AI skipped this one, hit regenerate' where id = ${l.id}`;
      continue;
    }
    await sql()`update leads set processed = true, score = ${r.score}, score_reason = ${r.reason}, piece = ${r.piece},
      pitch_subject = ${r.subject}, pitch_email = ${r.email}, pitch_dm = ${r.dm}, followups = ${sql().json(r.followups)}, updated_at = now()
      where id = ${l.id}`;
  }
  const [{ count }] = await sql()`select count(*)::int as count from leads where processed = false`;
  return { processed: leads.length, remaining: count };
}

function composeBody(text, profile, { first }) {
  const parts = [text.trim()];
  if (profile.signature) parts.push(profile.signature.trim());
  if (first && profile.footer) parts.push(profile.footer.trim());
  return parts.join('\n\n');
}

// Put a lead into the email sequence (first email + follow-ups).
export async function enrollLead(leadId, { sendAt } = {}) {
  const [l] = await sql()`select * from leads where id = ${leadId}`;
  if (!l) throw httpError(404, 'Lead not found');
  if (!l.email) throw httpError(400, `${l.name} has no email. Add one or use the DM instead.`);
  if (!l.pitch_email) throw httpError(400, `${l.name} has no pitch yet.`);
  if ((await blocked()).has(l.email.toLowerCase())) throw httpError(400, 'That email is on your do not contact list.');
  const existing = await sql()`select 1 from outbox where lead_id = ${leadId} and status in ('scheduled','waiting','sent') limit 1`;
  if (existing.length) return { skipped: true };
  const profile = await getSetting('profile');
  const steps = [{ subject: l.pitch_subject || `quick idea for ${l.name}`, body: composeBody(l.pitch_email, profile, { first: true }) }];
  for (const f of l.followups || []) steps.push({ subject: 'Re: ' + steps[0].subject, body: composeBody(f, profile, { first: false }) });
  const when = sendAt ? new Date(sendAt) : new Date();
  for (let i = 0; i < steps.length; i++) {
    await sql()`insert into outbox (lead_id, step, to_email, subject, body, send_after, status)
      values (${leadId}, ${i}, ${l.email}, ${steps[i].subject}, ${steps[i].body}, ${i === 0 ? when : null}, ${i === 0 ? 'scheduled' : 'waiting'})`;
  }
  await sql()`update leads set status = 'queued', updated_at = now() where id = ${leadId}`;
  await log(leadId, 'queued', `Email sequence queued (${steps.length} emails)`);
  return { queued: steps.length };
}

export function localHour(tz) {
  try {
    return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  } catch {
    return new Date().getUTCHours();
  }
}

export async function sentLast24h() {
  const [{ c }] = await sql()`select count(*)::int as c from outbox where status = 'sent' and sent_at > now() - interval '24 hours'`;
  return c;
}

export async function sendDue({ force = false, onlyId = null, budgetMs = 40000 } = {}) {
  const started = Date.now();
  const s = await getSetting('sending');
  const gm = await gmailStatus();
  if (!gm.connected) return { sent: 0, note: 'Gmail not connected' };
  if (!force) {
    const h = localHour(s.timezone);
    if (h < s.windowStart || h >= s.windowEnd) return { sent: 0, note: `Outside sending window (${h}:00 in ${s.timezone})` };
  }
  const left = Math.max(0, (s.dailyCap || 30) - (await sentLast24h()));
  if (!left) return { sent: 0, note: 'Daily cap reached' };
  const hours = Math.max(1, (s.windowEnd || 17) - (s.windowStart || 9));
  const perRun = onlyId ? 1 : force ? left : Math.min(left, Math.max(2, Math.ceil((s.dailyCap || 30) / hours) + 1));
  const due = onlyId
    ? await sql()`select o.*, l.status as lead_status from outbox o join leads l on l.id = o.lead_id where o.id = ${onlyId} and o.status = 'scheduled'`
    : await sql()`select o.*, l.status as lead_status from outbox o join leads l on l.id = o.lead_id
        where o.status = 'scheduled' and o.send_after <= now() order by o.step desc, o.send_after limit ${perRun}`;
  const block = await blocked();
  let sent = 0, failed = 0;
  for (const o of due) {
    if (Date.now() - started > budgetMs) break;
    if (['replied', 'call', 'won', 'lost', 'skip', 'bounced'].includes(o.lead_status) || block.has((o.to_email || '').toLowerCase())) {
      await sql()`update outbox set status = 'cancelled' where lead_id = ${o.lead_id} and status in ('scheduled','waiting')`;
      continue;
    }
    let threadId = null, inReplyTo = null;
    if (o.step > 0) {
      const [first] = await sql()`select thread_id, message_id from outbox where lead_id = ${o.lead_id} and step = 0 and status = 'sent'`;
      if (!first) { await sql()`update outbox set status = 'cancelled', error = 'first email never sent' where id = ${o.id}`; continue; }
      threadId = first.thread_id; inReplyTo = first.message_id;
      // last-second reply check so we never follow up on someone who already answered
      try {
        const t = await checkThread(threadId);
        if (t.replied || t.bounced) { await markReply(o.lead_id, t); continue; }
      } catch {}
    }
    try {
      const r = await sendEmail({ to: o.to_email, subject: o.subject, body: o.body, threadId, inReplyTo });
      await sql()`update outbox set status = 'sent', sent_at = now(), gmail_id = ${r.id}, thread_id = ${r.threadId}, message_id = ${r.messageId}, error = null where id = ${o.id}`;
      const s2 = s.followupDays || [3, 5];
      const nextDays = s2[o.step] ?? 4;
      await sql()`update outbox set status = 'scheduled', send_after = now() + make_interval(days => ${nextDays}) where lead_id = ${o.lead_id} and step = ${o.step + 1} and status = 'waiting'`;
      await sql()`update leads set status = case when status in ('new','queued') then 'contacted' else status end,
        contacted_via = (select jsonb_agg(distinct v) from jsonb_array_elements_text(coalesce(contacted_via,'[]'::jsonb) || '["email"]'::jsonb) v), updated_at = now()
        where id = ${o.lead_id}`;
      await log(o.lead_id, 'sent', o.step === 0 ? `Email sent to ${o.to_email}` : `Follow up ${o.step} sent`);
      sent++;
      if (due.length > 1) await sleep(1500 + Math.random() * 2500);
    } catch (e) {
      failed++;
      await sql()`update outbox set status = 'failed', error = ${String(e.message).slice(0, 400)} where id = ${o.id}`;
      await log(o.lead_id, 'error', 'Send failed: ' + e.message);
      if (e.status === 401) break;
    }
  }
  return { sent, failed };
}

async function markReply(leadId, t) {
  const status = t.bounced && !t.replied ? 'bounced' : 'replied';
  await sql()`update outbox set status = 'cancelled' where lead_id = ${leadId} and status in ('scheduled','waiting')`;
  await sql()`update leads set status = ${status}, updated_at = now() where id = ${leadId} and status not in ('call','won','lost')`;
  await log(leadId, status, status === 'replied' ? `They replied: "${(t.snippet || '').slice(0, 160)}"` : 'Email bounced');
}

export async function checkReplies(max = 40) {
  const gm = await gmailStatus();
  if (!gm.connected) return { checked: 0 };
  const rows = await sql()`select distinct on (o.lead_id) o.lead_id, o.thread_id from outbox o join leads l on l.id = o.lead_id
    where o.status = 'sent' and o.thread_id is not null and l.status in ('contacted','queued')
      and o.sent_at > now() - interval '45 days'
    order by o.lead_id, o.step limit ${max}`;
  let replies = 0;
  for (const r of rows) {
    try {
      const t = await checkThread(r.thread_id);
      if (t.replied || t.bounced) { await markReply(r.lead_id, t); if (t.replied) replies++; }
    } catch (e) {
      if (e.status === 401) break;
    }
  }
  return { checked: rows.length, replies };
}

export async function autopilotEnroll() {
  const s = await getSetting('sending');
  if (!s.autopilot) return { enrolled: 0 };
  const gm = await gmailStatus();
  if (!gm.connected) return { enrolled: 0 };
  const [{ q }] = await sql()`select count(*)::int as q from outbox where status = 'scheduled' and step = 0`;
  const room = Math.max(0, (s.dailyCap || 30) - q);
  if (!room) return { enrolled: 0 };
  const leads = await sql()`select id from leads where status = 'new' and processed = true and email is not null
    and score >= ${s.autopilotMinScore || 75} order by score desc, id limit ${room}`;
  let enrolled = 0;
  for (const l of leads) {
    try { const r = await enrollLead(l.id); if (!r.skipped) enrolled++; } catch {}
  }
  if (enrolled) await log(null, 'autopilot', `Autopilot queued ${enrolled} high scoring leads`);
  return { enrolled };
}

// Runs every hour from GitHub Actions (and once a day from Vercel cron as a backup).
export async function cron({ budgetMs = 50000 } = {}) {
  const t0 = Date.now();
  const left = () => budgetMs - (Date.now() - t0);
  const out = {};
  const state = await getSetting('cronState');
  const today = new Date().toISOString().slice(0, 10);

  try { out.replies = await checkReplies(); } catch (e) { out.repliesError = e.message; }

  const disc = await getSetting('discovery');
  if (disc.autoDaily && state.lastDiscovery !== today && left() > 30000) {
    const searches = await sql()`select * from searches where auto = true order by last_run nulls first limit 4`;
    out.discovery = [];
    for (const s of searches) {
      if (left() < 25000) break;
      try { const r = await runSearch(s); out.discovery.push({ id: s.id, added: r.added }); }
      catch (e) { out.discovery.push({ id: s.id, error: e.message }); }
    }
    state.lastDiscovery = today;
  }

  out.processed = 0;
  while (left() > 25000) {
    try {
      const r = await processLeads(6);
      out.processed += r.processed;
      if (!r.remaining) break;
    } catch (e) { out.processError = e.message; break; }
  }

  try { out.autopilot = await autopilotEnroll(); } catch (e) { out.autopilotError = e.message; }
  if (left() > 8000) {
    try { out.send = await sendDue({ budgetMs: Math.max(5000, left() - 5000) }); } catch (e) { out.sendError = e.message; }
  }

  const ig = await getSetting('instagram');
  if (ig.token && left() > 6000 && (!state.lastIgSync || Date.now() - state.lastIgSync > 3 * 3600e3)) {
    try { await maybeRefreshToken(); out.instagram = await syncInstagram(); state.lastIgSync = Date.now(); }
    catch (e) { out.instagramError = e.message; }
  }

  state.lastRun = new Date().toISOString();
  state.lastResult = out;
  await setSetting('cronState', state);
  return out;
}
