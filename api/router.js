import { sql, ensureSchema, getSetting, setSetting, log, httpError } from '../lib/db.js';
import { isAuthed, isCron, login, logout, makeState, checkState } from '../lib/auth.js';
import { authUrl, exchangeCode, gmailStatus, appOrigin } from '../lib/gmail.js';
import { connectInstagram, syncInstagram, igAuthUrl, igExchangeCode } from '../lib/instagram.js';
import { rewritePitch, warmReply } from '../lib/ai.js';
import { OSM_CATEGORIES } from '../lib/osm.js';
import {
  runSearch, processLeads, insertLeads, enrollLead, sendDue, checkReplies, cron, sentLast24h, localHour,
} from '../lib/jobs.js';

const LEAD_FIELDS = ['status', 'notes', 'email', 'instagram', 'linkedin', 'x', 'name', 'website', 'city', 'category',
  'pitch_subject', 'pitch_email', 'pitch_dm', 'followups', 'phone'];
const STOP_STATUSES = ['replied', 'call', 'won', 'lost', 'skip', 'bounced'];

async function readBody(req) {
  if (req.body !== undefined && req.body !== null && typeof req.body !== 'string') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body || '{}'); } catch { return {}; } }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(data));
}

function redirect(res, to) {
  res.statusCode = 302;
  res.setHeader('location', to);
  res.end();
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://local');
    let path = url.searchParams.get('route') || url.pathname.replace(/^\/api\/?/, '');
    if (path === 'router') path = url.searchParams.get('route') || '';
    path = path.replace(/\/$/, '');
    const seg = path.split('/').filter(Boolean);
    const method = req.method;
    const q = Object.fromEntries(url.searchParams);

    // ---- public routes ----
    if (path === 'health') return send(res, 200, { ok: true });
    if (path === 'osm/categories') return send(res, 200, Object.entries(OSM_CATEGORIES).map(([id, c]) => ({ id, label: c.label })));
    if (path === 'login' && method === 'POST') {
      // Rate limit: at most 8 wrong passwords per IP address in 15 minutes, so bots can't guess it.
      await ensureSchema();
      const db = sql();
      await db`create table if not exists login_fails (ip text not null, at timestamptz not null default now())`;
      const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
      const [{ n }] = await db`select count(*)::int as n from login_fails where ip = ${ip} and at > now() - interval '15 minutes'`;
      if (n >= 8) throw httpError(429, 'Too many wrong passwords. Try again in 15 minutes.');
      const b = await readBody(req);
      try { login(req, res, b.password); } catch (e) {
        if (e.status === 401) {
          await db`insert into login_fails (ip) values (${ip})`;
          await db`delete from login_fails where at < now() - interval '1 day'`;
        }
        throw e;
      }
      return send(res, 200, { ok: true });
    }
    if (path === 'logout') { logout(res); return send(res, 200, { ok: true }); }
    if (path === 'me') return send(res, 200, { authed: isAuthed(req), passwordSet: !!process.env.APP_PASSWORD });

    // Phone widget: aggregate counts only, no names, emails or message text.
    if (path === 'widget') {
      // The phone app sends its build number, and the error text if drawing failed.
      const q = new URL(req.url, 'http://x').searchParams;
      if (q.get('err')) console.error('[widget] build', q.get('v'), 'sdk', q.get('sdk'), q.get('err'));
      else if (q.get('v')) console.log('[widget] sync from build', q.get('v'), 'size', q.get('size') || '');
      await ensureSchema();
      const db = sql();
      const sending = await getSetting('sending');
      const tz = sending.timezone || 'Asia/Kolkata';
      const [o] = await db`select
        count(*) filter (where status = 'sent' and (sent_at at time zone ${tz})::date = (now() at time zone ${tz})::date)::int as sent_today,
        count(*) filter (where status = 'scheduled' and send_after <= now())::int as due_now,
        count(*) filter (where status = 'scheduled' and send_after > now())::int as later,
        count(*) filter (where status = 'scheduled' and step > 0)::int as followups,
        count(*) filter (where status = 'failed' and created_at > now() - interval '24 hours')::int as failed_24h
        from outbox`;
      const [a] = await db`select
        count(*) filter (where kind = 'replied')::int as replies_today,
        count(*) filter (where kind = 'bounced')::int as bounced_today
        from activity where (created_at at time zone ${tz})::date = (now() at time zone ${tz})::date`;
      const [w] = await db`select count(*) filter (where status = 'new')::int as warm_new from warm`;
      const [l] = await db`select count(*)::int as total,
        count(*) filter (where (created_at at time zone ${tz})::date = (now() at time zone ${tz})::date)::int as today
        from leads`;
      const [rw] = await db`select count(*)::int as c from activity where kind = 'replied' and created_at > now() - interval '7 days'`;
      const days = await db`select to_char(d, 'Dy') as day, (select count(*)::int from outbox
          where status = 'sent' and (sent_at at time zone ${tz})::date = d::date) as sent
        from generate_series((now() at time zone ${tz})::date - 6, (now() at time zone ${tz})::date, interval '1 day') d`;
      const cronState = await getSetting('cronState');
      return send(res, 200, {
        sentToday: o.sent_today, cap: sending.dailyCap || 30, sentLast24h: await sentLast24h(),
        dueNow: o.due_now, later: o.later, followups: o.followups, failed24h: o.failed_24h,
        repliesToday: a.replies_today, bouncedToday: a.bounced_today, warmNew: w.warm_new,
        week: days, lastRun: cronState.lastRun || null, autopilot: !!sending.autopilot,
        leadsToday: l.today, leadsTotal: l.total, repliesWeek: rw.c,
      });
    }

    if (path === 'cron') {
      if (!isCron(req) && !isAuthed(req)) throw httpError(401, 'Not allowed');
      await ensureSchema();
      const r = await cron({ budgetMs: 50000 });
      return send(res, 200, r);
    }

    if (path === 'google/callback') {
      if (!isAuthed(req)) return redirect(res, '/?gmail=login');
      if (q.error) return redirect(res, '/#settings?gmail=' + encodeURIComponent(q.error));
      if (!checkState(q.state)) return redirect(res, '/#settings?gmail=badstate');
      await ensureSchema();
      try {
        const email = await exchangeCode(req, q.code);
        await log(null, 'gmail', 'Gmail connected: ' + email);
        return redirect(res, '/#settings?gmail=ok');
      } catch (e) {
        return redirect(res, '/#settings?gmail=' + encodeURIComponent(e.message.slice(0, 120)));
      }
    }

    if (path === 'instagram/callback') {
      if (!isAuthed(req)) return redirect(res, '/?instagram=login');
      if (q.error) return redirect(res, '/#settings?instagram=' + encodeURIComponent(q.error_description || q.error));
      if (!checkState(q.state)) return redirect(res, '/#settings?instagram=badstate');
      await ensureSchema();
      try {
        const ig = await igExchangeCode(appOrigin(req), q.code);
        await log(null, 'instagram', 'Instagram connected: @' + ig.username);
        return redirect(res, '/#settings?instagram=ok');
      } catch (e) {
        return redirect(res, '/#settings?instagram=' + encodeURIComponent(e.message.slice(0, 140)));
      }
    }

    // ---- everything else needs login ----
    if (!isAuthed(req)) throw httpError(401, 'Please log in');
    await ensureSchema();

    if (path === 'google/auth') return redirect(res, await authUrl(req, makeState()));
    if (path === 'instagram/auth') return redirect(res, await igAuthUrl(appOrigin(req), makeState()));

    // ---------- dashboard ----------
    if (path === 'stats') {
      const db = sql();
      const [counts] = await db`select
        count(*)::int as total,
        count(*) filter (where created_at > now() - interval '24 hours')::int as today,
        count(*) filter (where email is not null)::int as with_email,
        count(*) filter (where instagram is not null)::int as with_ig,
        count(*) filter (where processed = false)::int as unprocessed,
        count(*) filter (where score >= 75)::int as hot
        from leads`;
      const byStatus = await db`select status, count(*)::int as n from leads group by status`;
      const [ob] = await db`select
        count(*) filter (where status = 'scheduled')::int as scheduled,
        count(*) filter (where status = 'sent')::int as sent_total,
        count(*) filter (where status = 'sent' and step = 0)::int as first_sent,
        count(*) filter (where status = 'failed')::int as failed
        from outbox`;
      const [rep] = await db`select count(*)::int as replied from leads where status in ('replied','call','won')`;
      const [warm] = await db`select count(*) filter (where status = 'new')::int as new from warm`;
      const recent = await db`select a.*, l.name as lead_name from activity a left join leads l on l.id = a.lead_id order by a.id desc limit 25`;
      const top = await db`select id, name, city, category, score, score_reason, email, instagram, status from leads
        where processed = true and status = 'new' order by score desc nulls last, id desc limit 6`;
      const daily = await db`select to_char(d, 'Mon DD') as day,
          (select count(*)::int from leads where created_at::date = d) as found,
          (select count(*)::int from outbox where status = 'sent' and sent_at::date = d) as sent
        from generate_series(current_date - 13, current_date, interval '1 day') d`;
      const sending = await getSetting('sending');
      const cronState = await getSetting('cronState');
      return send(res, 200, {
        counts, byStatus, outbox: ob, replied: rep.replied, warmNew: warm.new, recent, top, daily,
        sentLast24h: await sentLast24h(), sending, cronState,
        gmail: await gmailStatus(), localHour: localHour(sending.timezone),
      });
    }
    if (path === 'activity') {
      const rows = await sql()`select a.*, l.name as lead_name from activity a left join leads l on l.id = a.lead_id order by a.id desc limit ${Math.min(+q.limit || 50, 200)}`;
      return send(res, 200, rows);
    }

    // ---------- searches / discovery ----------
    if (path === 'searches' && method === 'GET') {
      return send(res, 200, await sql()`select * from searches order by id desc`);
    }
    if (path === 'searches' && method === 'POST') {
      const b = await readBody(req);
      if (!['maps', 'osm', 'web', 'signals'].includes(b.source)) throw httpError(400, 'Pick a search type');
      const name = b.name || defaultName(b.source, b.params || {});
      const [row] = b.id
        ? await sql()`update searches set name = ${name}, source = ${b.source}, params = ${sql().json(b.params || {})}, auto = ${b.auto !== false} where id = ${b.id} returning *`
        : await sql()`insert into searches (name, source, params, auto) values (${name}, ${b.source}, ${sql().json(b.params || {})}, ${b.auto !== false}) returning *`;
      return send(res, 200, row);
    }
    if (seg[0] === 'searches' && seg[1] && method === 'DELETE') {
      await sql()`delete from searches where id = ${+seg[1]}`;
      return send(res, 200, { ok: true });
    }
    if (seg[0] === 'searches' && seg[2] === 'run' && method === 'POST') {
      const [s] = await sql()`select * from searches where id = ${+seg[1]}`;
      if (!s) throw httpError(404, 'Search not found');
      return send(res, 200, await runSearch(s));
    }
    if (path === 'discover' && method === 'POST') {
      const b = await readBody(req);
      let s = { source: b.source, params: b.params || {}, name: defaultName(b.source, b.params || {}) };
      if (b.save) {
        // Reuse an identical saved search instead of stacking duplicates.
        const [same] = await sql()`select * from searches where source = ${s.source} and params = ${sql().json(s.params)}::jsonb limit 1`;
        [s] = same
          ? await sql()`update searches set auto = true where id = ${same.id} returning *`
          : await sql()`insert into searches (name, source, params, auto) values (${s.name}, ${s.source}, ${sql().json(s.params)}, true) returning *`;
      }
      return send(res, 200, await runSearch(s));
    }
    if (path === 'process' && method === 'POST') {
      return send(res, 200, await processLeads(6));
    }

    // ---------- leads ----------
    if (path === 'leads' && method === 'GET') {
      const db = sql();
      const conds = [db`true`];
      if (q.status && q.status !== 'all') conds.push(db`status = ${q.status}`);
      if (q.source) conds.push(db`source = ${q.source}`);
      if (q.minScore) conds.push(db`score >= ${+q.minScore}`);
      if (q.has === 'email') conds.push(db`email is not null`);
      if (q.has === 'instagram') conds.push(db`instagram is not null`);
      if (q.q) {
        const like = '%' + q.q + '%';
        conds.push(db`(name ilike ${like} or city ilike ${like} or category ilike ${like} or email ilike ${like} or instagram ilike ${like})`);
      }
      const where = conds.reduce((a, c) => db`${a} and ${c}`);
      const order = q.sort === 'new' ? db`id desc` : db`score desc nulls last, id desc`;
      const rows = await db`select id, source, name, category, city, website, email, instagram, linkedin, x, score, score_reason,
        status, processed, signal, piece, pitch_dm, rating, reviews, created_at, contacted_via
        from leads where ${where} order by ${order} limit ${Math.min(+q.limit || 300, 1000)}`;
      return send(res, 200, rows);
    }
    if (path === 'leads/export') {
      const rows = await sql()`select name, category, city, website, email, instagram, linkedin, x, phone, score, score_reason, status, source, signal, created_at from leads order by score desc nulls last`;
      const cols = Object.keys(rows[0] || { name: 1 });
      const esc = (v) => { const s = v == null ? '' : String(v instanceof Date ? v.toISOString() : v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      res.statusCode = 200;
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-disposition', 'attachment; filename="client-radar-leads.csv"');
      return res.end([cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n'));
    }
    if (path === 'leads/import' && method === 'POST') {
      const b = await readBody(req);
      const rows = (b.rows || []).slice(0, 2000).map((r) => ({ ...r, source: 'csv' }));
      const r = await insertLeads(rows);
      await log(null, 'import', `Imported ${r.added} leads from CSV`);
      return send(res, 200, r);
    }
    if (path === 'leads' && method === 'POST') {
      const b = await readBody(req);
      if (!b.name && !b.website && !b.instagram) throw httpError(400, 'Add at least a name, website or Instagram handle');
      return send(res, 200, await insertLeads([{ ...b, source: 'manual' }]));
    }
    if (path === 'leads/bulk' && method === 'POST') {
      const b = await readBody(req);
      const ids = (b.ids || []).map(Number).filter(Boolean);
      if (!ids.length) throw httpError(400, 'Select some leads first');
      const out = { ok: 0, errors: [] };
      if (b.action === 'enroll') {
        for (const id of ids) {
          try { const r = await enrollLead(id); if (!r.skipped) out.ok++; } catch (e) { out.errors.push(e.message); }
        }
      } else if (b.action === 'status') {
        await sql()`update leads set status = ${b.value}, updated_at = now() where id = any(${ids})`;
        if (STOP_STATUSES.includes(b.value)) await sql()`update outbox set status = 'cancelled' where lead_id = any(${ids}) and status in ('scheduled','waiting')`;
        out.ok = ids.length;
      } else if (b.action === 'delete') {
        await sql()`delete from leads where id = any(${ids})`;
        out.ok = ids.length;
      } else if (b.action === 'block') {
        const rows = await sql()`select email, domain from leads where id = any(${ids})`;
        for (const r of rows) for (const v of [r.email, r.domain].filter(Boolean)) await sql()`insert into blocklist (value) values (${v.toLowerCase()}) on conflict do nothing`;
        await sql()`update leads set status = 'skip' where id = any(${ids})`;
        await sql()`update outbox set status = 'cancelled' where lead_id = any(${ids}) and status in ('scheduled','waiting')`;
        out.ok = ids.length;
      } else if (b.action === 'regenerate') {
        await sql()`update leads set processed = false where id = any(${ids})`;
        out.ok = ids.length;
      } else throw httpError(400, 'Unknown action');
      return send(res, 200, out);
    }
    if (seg[0] === 'leads' && seg[1] && !seg[2] && method === 'GET') {
      const id = +seg[1];
      const [lead] = await sql()`select * from leads where id = ${id}`;
      if (!lead) throw httpError(404, 'Lead not found');
      const outbox = await sql()`select * from outbox where lead_id = ${id} order by step`;
      const activity = await sql()`select * from activity where lead_id = ${id} order by id desc limit 30`;
      return send(res, 200, { lead, outbox, activity });
    }
    if (seg[0] === 'leads' && seg[1] && !seg[2] && method === 'PATCH') {
      const id = +seg[1];
      const b = await readBody(req);
      const patch = {};
      for (const k of LEAD_FIELDS) if (k in b) patch[k] = b[k];
      if (!Object.keys(patch).length) throw httpError(400, 'Nothing to update');
      if ('followups' in patch) patch.followups = sql().json(patch.followups || []);
      if ('email' in patch) patch.email = (patch.email || '').trim().toLowerCase() || null;
      if ('instagram' in patch) patch.instagram = (patch.instagram || '').replace(/^@/, '').trim().toLowerCase() || null;
      const [lead] = await sql()`update leads set ${sql()(patch)}, updated_at = now() where id = ${id} returning *`;
      if (patch.status && STOP_STATUSES.includes(patch.status)) {
        await sql()`update outbox set status = 'cancelled' where lead_id = ${id} and status in ('scheduled','waiting')`;
      }
      if ('email' in patch && patch.email) await sql()`update outbox set to_email = ${patch.email} where lead_id = ${id} and status in ('scheduled','waiting')`;
      if (patch.status) await log(id, 'status', `Moved to ${patch.status}`);
      return send(res, 200, lead);
    }
    if (seg[0] === 'leads' && seg[1] && !seg[2] && method === 'DELETE') {
      await sql()`delete from leads where id = ${+seg[1]}`;
      return send(res, 200, { ok: true });
    }
    if (seg[0] === 'leads' && seg[2] === 'regenerate' && method === 'POST') {
      const id = +seg[1];
      const b = await readBody(req);
      const [lead] = await sql()`select * from leads where id = ${id}`;
      if (!lead) throw httpError(404, 'Lead not found');
      if (b.instruction && lead.pitch_email) {
        const r = await rewritePitch(lead, await getSetting('profile'), b.instruction);
        const [l2] = await sql()`update leads set pitch_subject = ${r.subject}, pitch_email = ${r.email}, pitch_dm = ${r.dm}, updated_at = now() where id = ${id} returning *`;
        return send(res, 200, l2);
      }
      if (b.refetch) await sql()`update leads set site_notes = '{}' where id = ${id}`;
      await processLeads(1, [id]);
      const [l2] = await sql()`select * from leads where id = ${id}`;
      return send(res, 200, l2);
    }
    if (seg[0] === 'leads' && seg[2] === 'enroll' && method === 'POST') {
      const id = +seg[1];
      const b = await readBody(req);
      const r = await enrollLead(id);
      if (b.sendNow) {
        const [o] = await sql()`select id from outbox where lead_id = ${id} and step = 0 and status = 'scheduled'`;
        if (o) r.send = await sendDue({ force: true, onlyId: o.id });
      }
      return send(res, 200, r);
    }
    if (seg[0] === 'leads' && seg[2] === 'touched' && method === 'POST') {
      const id = +seg[1];
      const b = await readBody(req);
      const ch = ['instagram', 'linkedin', 'x', 'email', 'phone'].includes(b.channel) ? b.channel : 'other';
      await sql()`update leads set status = case when status in ('new','queued') then 'contacted' else status end,
        contacted_via = (select jsonb_agg(distinct v) from jsonb_array_elements_text(coalesce(contacted_via,'[]'::jsonb) || ${sql().json([ch])}::jsonb) v),
        updated_at = now() where id = ${id}`;
      await log(id, 'dm', `Messaged on ${ch}`);
      return send(res, 200, { ok: true });
    }

    // ---------- outbox ----------
    if (path === 'outbox' && method === 'GET') {
      const st = q.status || 'scheduled';
      const rows = st === 'all'
        ? await sql()`select o.*, l.name as lead_name from outbox o join leads l on l.id = o.lead_id order by o.id desc limit 300`
        : await sql()`select o.*, l.name as lead_name from outbox o join leads l on l.id = o.lead_id where o.status = ${st}
            order by coalesce(o.sent_at, o.send_after, o.created_at) ${st === 'sent' ? sql()`desc` : sql()`asc`} limit 300`;
      return send(res, 200, rows);
    }
    if (path === 'outbox/send-due' && method === 'POST') {
      const b = await readBody(req);
      return send(res, 200, await sendDue({ force: !!b.force }));
    }
    if (path === 'outbox/check-replies' && method === 'POST') {
      return send(res, 200, await checkReplies(60));
    }
    if (seg[0] === 'outbox' && seg[2] === 'send-now' && method === 'POST') {
      const id = +seg[1];
      await sql()`update outbox set send_after = now() where id = ${id} and status = 'scheduled'`;
      return send(res, 200, await sendDue({ force: true, onlyId: id }));
    }
    if (seg[0] === 'outbox' && seg[2] === 'retry' && method === 'POST') {
      await sql()`update outbox set status = 'scheduled', send_after = now(), error = null where id = ${+seg[1]} and status = 'failed'`;
      return send(res, 200, { ok: true });
    }
    if (seg[0] === 'outbox' && seg[1] && method === 'DELETE') {
      const [o] = await sql()`select * from outbox where id = ${+seg[1]}`;
      if (o) {
        if (o.step === 0 && o.status === 'scheduled') {
          await sql()`delete from outbox where lead_id = ${o.lead_id} and status in ('scheduled','waiting')`;
          await sql()`update leads set status = 'new' where id = ${o.lead_id} and status = 'queued'`;
        } else {
          await sql()`update outbox set status = 'cancelled' where id = ${o.id}`;
        }
      }
      return send(res, 200, { ok: true });
    }

    // ---------- warm (Instagram) ----------
    if (path === 'warm' && method === 'GET') {
      const st = q.status || 'new';
      const rows = st === 'all'
        ? await sql()`select * from warm order by happened_at desc nulls last limit 300`
        : await sql()`select * from warm where status = ${st} order by happened_at desc nulls last limit 300`;
      return send(res, 200, rows);
    }
    if (path === 'warm/sync' && method === 'POST') return send(res, 200, await syncInstagram());
    if (seg[0] === 'warm' && seg[2] === 'reply' && method === 'POST') {
      const [it] = await sql()`select * from warm where id = ${seg[1]}`;
      if (!it) throw httpError(404, 'Not found');
      return send(res, 200, { text: await warmReply(it, await getSetting('profile')) });
    }
    if (seg[0] === 'warm' && seg[2] === 'lead' && method === 'POST') {
      const [it] = await sql()`select * from warm where id = ${seg[1]}`;
      if (!it) throw httpError(404, 'Not found');
      const r = await insertLeads([{ source: 'instagram', source_ref: 'ig:' + it.username, name: '@' + it.username, instagram: it.username, category: 'Instagram warm lead', signal: `${it.kind.replace('_', ' ')}: "${it.text}"` }]);
      await sql()`update warm set status = 'added', lead_id = ${r.ids[0] || null} where id = ${it.id}`;
      return send(res, 200, r);
    }
    if (seg[0] === 'warm' && seg[1] && method === 'PATCH') {
      const b = await readBody(req);
      await sql()`update warm set status = ${b.status || 'done'} where id = ${seg[1]}`;
      return send(res, 200, { ok: true });
    }

    // ---------- settings ----------
    if (path === 'settings' && method === 'GET') {
      const keys = await getSetting('keys');
      const ig = await getSetting('instagram');
      return send(res, 200, {
        profile: await getSetting('profile'),
        sending: await getSetting('sending'),
        discovery: await getSetting('discovery'),
        keys: {
          gemini: !!(process.env.GEMINI_API_KEY || keys.gemini),
          places: !!(process.env.GOOGLE_PLACES_API_KEY || keys.places),
          googleClientId: !!(process.env.GOOGLE_CLIENT_ID || keys.googleClientId),
          googleClientSecret: !!(process.env.GOOGLE_CLIENT_SECRET || keys.googleClientSecret),
          igAppId: !!(process.env.INSTAGRAM_APP_ID || keys.igAppId),
          igAppSecret: !!(process.env.INSTAGRAM_APP_SECRET || keys.igAppSecret),
          igConfigId: !!(process.env.INSTAGRAM_CONFIG_ID || keys.igConfigId),
        },
        gmail: await gmailStatus(),
        instagram: { connected: !!ig.token, username: ig.username || null, lastSync: ig.lastSync || null, lastErrors: ig.lastErrors || [] },
        cron: { secretSet: !!process.env.CRON_SECRET, state: await getSetting('cronState') },
        redirectUri: appOrigin(req) + '/api/google/callback',
        igRedirectUri: appOrigin(req) + '/api/instagram/callback',
        origin: appOrigin(req),
      });
    }
    if (path === 'settings' && method === 'POST') {
      const b = await readBody(req);
      for (const k of ['profile', 'sending', 'discovery']) {
        if (b[k]) await setSetting(k, { ...(await getSetting(k)), ...b[k] });
      }
      if (b.keys) {
        const cur = await getSetting('keys');
        for (const [k, v] of Object.entries(b.keys)) {
          if (!['gemini', 'places', 'googleClientId', 'googleClientSecret', 'igAppId', 'igAppSecret', 'igConfigId'].includes(k)) continue;
          if (v === null) delete cur[k];
          else if (typeof v === 'string' && v.trim()) cur[k] = v.trim();
        }
        await setSetting('keys', cur);
        // A new Gemini key gets a fresh chance at web search.
        if (b.keys.gemini) await setSetting('discovery', { ...(await getSetting('discovery')), searchBlockedUntil: 0, searchModel: null });
      }
      return send(res, 200, { ok: true });
    }
    if (path === 'instagram/connect' && method === 'POST') {
      const b = await readBody(req);
      const ig = await connectInstagram(b.token);
      await log(null, 'instagram', 'Instagram connected: @' + ig.username);
      return send(res, 200, { username: ig.username });
    }
    if (path === 'instagram/disconnect' && method === 'POST') {
      await setSetting('instagram', {});
      return send(res, 200, { ok: true });
    }
    if (path === 'google/disconnect' && method === 'POST') {
      await setSetting('google', {});
      return send(res, 200, { ok: true });
    }
    if (path === 'blocklist' && method === 'GET') return send(res, 200, await sql()`select * from blocklist order by created_at desc`);
    if (path === 'blocklist' && method === 'POST') {
      const b = await readBody(req);
      const v = String(b.value || '').trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, '');
      if (!v) throw httpError(400, 'Empty value');
      await sql()`insert into blocklist (value) values (${v}) on conflict do nothing`;
      await sql()`update leads set status = 'skip' where lower(email) = ${v} or domain = ${v}`;
      return send(res, 200, { ok: true });
    }
    if (seg[0] === 'blocklist' && seg[1] && method === 'DELETE') {
      await sql()`delete from blocklist where value = ${decodeURIComponent(seg[1])}`;
      return send(res, 200, { ok: true });
    }

    throw httpError(404, 'No route: ' + method + ' /api/' + path);
  } catch (e) {
    const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
    if (status >= 500) console.error(e);
    // Unexpected errors can name tables or files: show them only to the logged-in owner.
    const msg = e.status || isAuthed(req) ? e.message : 'Something went wrong. Please try again.';
    return send(res, status, { error: msg || 'Something broke' });
  }
}

function defaultName(source, p) {
  if (source === 'maps') return `${p.query || 'Businesses'} in ${p.location || 'anywhere'}`;
  if (source === 'osm') return `${(OSM_CATEGORIES[p.category] || {}).label || 'Businesses'} in ${p.location || 'anywhere'} (free map)`;
  if (source === 'web') return `AI: ${p.niche || p.query || 'businesses'} in ${p.location || 'anywhere'}`;
  return `Hiring posts: ${p.keywords || 'designer needed'}`;
}
