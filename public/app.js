// Client Radar · front end. Plain JS, no build step.
const STUDIO = 'https://raghavvvdesign.github.io/Client-Questionnaire/studio.html'; // home of all the studio tools
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');

const S = {
  stats: null,
  settings: null,
  leads: [],
  selected: new Set(),
  filters: { status: 'all', q: '', has: '', minScore: '', sort: 'score' },
  findTab: 'osm',
  warmTab: 'new',
  outTab: 'scheduled',
  running: false,
};

// ---------------- helpers ----------------
async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api/' + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = {};
  try { data = await r.json(); } catch {}
  if (r.status === 401 && path !== 'login') { renderLogin(); throw new Error(data.error || 'Please log in'); }
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}
function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), kind === 'err' ? 6500 : 3200);
}
function ago(d) {
  if (!d) return 'never';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 0) return 'in ' + until(d);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
function until(d) {
  const s = (new Date(d).getTime() - Date.now()) / 1000;
  if (s <= 60) return 'now';
  if (s < 3600) return Math.ceil(s / 60) + 'm';
  if (s < 86400) return Math.round(s / 3600) + 'h';
  return Math.round(s / 86400) + 'd';
}
function scoreBadge(n, processed = true) {
  if (!processed || n == null) return `<div class="score na">···</div>`;
  return `<div class="score ${n >= 75 ? 'hot' : n >= 50 ? 'warm' : ''}">${n}</div>`;
}
function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.innerHTML = `<span class="spin"></span> ${label || ''}`; btn.disabled = true; }
  else { btn.innerHTML = btn.dataset.label || btn.innerHTML; btn.disabled = false; }
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch {} ta.remove(); return true;
  }
}
const route = () => (location.hash.replace(/^#/, '').split('?')[0] || 'today');
const hashParams = () => new URLSearchParams(location.hash.split('?')[1] || '');
const igUrl = (h) => `https://ig.me/m/${encodeURIComponent(h)}`;
const xUrl = (h) => `https://x.com/${encodeURIComponent(h)}`;
const STATUSES = ['new', 'queued', 'contacted', 'replied', 'call', 'won', 'lost', 'skip', 'bounced'];
const STATUS_LABEL = { new: 'New', queued: 'Queued', contacted: 'Contacted', replied: 'Replied', call: 'On a call', won: 'Won', lost: 'Lost', skip: 'Skipped', bounced: 'Bounced' };

// ---------------- shell ----------------
function shell(inner, cover = '') {
  const r = route();
  const warmNew = S.stats?.warmNew || 0;
  const replied = (S.stats?.byStatus || []).find((x) => x.status === 'replied')?.n || 0;
  const auto = S.stats?.sending?.autopilot;
  const tabs = [
    ['today', 'Today'], ['find', 'Find clients'], ['leads', 'Leads', replied], ['warm', 'Instagram', warmNew], ['outbox', 'Outbox'], ['settings', 'Settings'],
  ];
  app.innerHTML = `
    <header class="top"><div class="top-in">
      <a class="iconbtn studio" href="${STUDIO}" title="Back to studio tools" aria-label="Back to studio tools">←<span> Studio</span></a>
      <a class="logo" href="#today"><i></i>Client Radar</a>
      <nav class="nav">${tabs.map(([k, l, n]) => `<a href="#${k}" class="${r === k ? 'on' : ''}">${l}${n ? `<span class="dot">${n}</span>` : ''}</a>`).join('')}</nav>
      <div class="top-right">
        <span id="scoreChip" class="chip-auto on ${S.scoringLeft ? '' : 'hidden'}" style="cursor:default"><span class="spin" style="width:10px;height:10px"></span> Scoring ${S.scoringLeft || ''}</span>
        <button class="chip-auto ${auto ? 'on' : ''}" data-go="settings">${auto ? '● Autopilot on' : '○ Autopilot off'}</button>
        <button class="iconbtn" data-act="logout">Log out</button>
      </div>
    </div></header>
    ${cover}
    <main class="wrap">${inner}</main>`;
}

document.addEventListener('click', async (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { e.preventDefault(); location.hash = go.dataset.go; return; }
  const act = e.target.closest('[data-act]');
  if (act && act.dataset.act === 'logout') { await api('logout', { method: 'POST' }).catch(() => {}); renderLogin(); }
});

// ---------------- login ----------------
async function renderLogin() {
  let me = {};
  try { me = await (await fetch('/api/me')).json(); } catch {}
  app.innerHTML = `
  <div class="login">
    <div class="cover"><div class="cover-in">
      <div class="label"><a href="${STUDIO}">← Studio tools</a></div>
      <h1 class="mega">Client <em>Radar</em></h1>
      <p class="lead-line">Finds clients, writes the pitch in your voice, and keeps following up while you sleep.</p>
    </div></div>
    <form class="card" id="loginForm">
      <h3 class="h">Log in</h3>
      ${me.passwordSet === false ? `<p class="small" style="color:var(--red)">APP_PASSWORD isn't set in Vercel yet. Add it under Project Settings, Environment Variables, then redeploy.</p>` : ''}
      <label class="field mt"><span>Password</span><input type="password" name="password" autocomplete="current-password" required autofocus /></label>
      <button class="btn mt" style="width:100%">Open radar</button>
    </form>
  </div>`;
  $('#loginForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    busy(btn, true, 'Checking');
    try {
      await api('login', { method: 'POST', body: { password: e.target.password.value } });
      render();
    } catch (err) { toast(err.message, 'err'); busy(btn, false); }
  };
}

// ---------------- router ----------------
async function render() {
  closeDrawer();
  const r = route();
  try {
    if (r === 'today') return await viewToday();
    if (r === 'find') return await viewFind();
    if (r === 'leads') return await viewLeads();
    if (r === 'warm') return await viewWarm();
    if (r === 'outbox') return await viewOutbox();
    if (r === 'settings') return await viewSettings();
    location.hash = 'today';
  } catch (e) {
    if (!/log in/i.test(e.message)) { shell(`<div class="card">${esc(e.message)}</div>`); toast(e.message, 'err'); }
  }
}
window.addEventListener('hashchange', render);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if ($('#modal').classList.contains('open')) closeModal(); else closeDrawer(); } });
async function refreshStats() { S.stats = await api('stats'); setTimeout(ensureScoring, 0); return S.stats; }

// Leads waiting to be scored get scored in the background while the app is open, on any page.
async function ensureScoring() {
  if (S.scoring || S.running || (S.scoringPauseUntil || 0) > Date.now()) return;
  const left = S.stats?.counts?.unprocessed || 0;
  if (!left) return;
  S.scoring = true;
  const chip = () => {
    const el = $('#scoreChip');
    if (!el) return;
    el.classList.toggle('hidden', !S.scoringLeft);
    el.lastChild.textContent = ` Scoring ${S.scoringLeft} lead${S.scoringLeft === 1 ? '' : 's'}`;
  };
  S.scoringLeft = left; chip();
  try {
    for (let i = 0; i < 100; i++) {
      if (S.running) break; // the Find page's live feed is doing it
      const r = await api('process', { method: 'POST' });
      S.scoringLeft = r.remaining; chip();
      if (!r.remaining) break;
      if (!r.processed) { S.scoringPauseUntil = Date.now() + 60e3; break; }
    }
  } catch (e) {
    S.scoringPauseUntil = Date.now() + 120e3;
    toast('Scoring paused: ' + e.message, 'err');
  } finally {
    S.scoring = false; S.scoringLeft = 0; chip();
    if (['leads', 'today'].includes(route()) && !$('#drawer').classList.contains('open')) {
      S.stats = await api('stats').catch(() => S.stats);
      if (route() === 'leads') { const sy = scrollY; await viewLeads(); scrollTo(0, sy); } else viewToday();
    }
  }
}

// ---------------- TODAY ----------------
async function viewToday() {
  const st = await refreshStats();
  const c = st.counts;
  const replied = (st.byStatus.find((x) => x.status === 'replied') || {}).n || 0;
  const lastRun = st.cronState?.lastRun;
  const setup = setupItems(st);
  const setupLeft = setup.filter((x) => !x.done).length;
  const max = Math.max(1, ...st.daily.map((d) => Math.max(d.found, d.sent)));
  const pipeline = ['new', 'queued', 'contacted', 'replied', 'call', 'won'].map((k) => [k, (st.byStatus.find((x) => x.status === k) || {}).n || 0]);
  const headline = c.total === 0
    ? `Let's find your <em>first</em> clients`
    : `<em>${c.today}</em> new lead${c.today === 1 ? '' : 's'} today`;
  const sub = c.total === 0
    ? `Set up your keys, pick a niche and a city, and watch it work.`
    : `${lastRun ? `Autopilot last ran ${ago(lastRun)}.` : 'Autopilot has not run yet.'} ${replied ? `<b>${replied} ${replied === 1 ? 'person has' : 'people have'} replied</b> and ${replied === 1 ? 'is' : 'are'} waiting on you.` : `${c.hot} hot lead${c.hot === 1 ? '' : 's'} ready to pitch.`}`;

  shell(`
    <div class="grid g5">
      ${kpi('In your radar', c.total, `${c.hot} scored 75+`)}
      ${kpi('Reachable by email', c.with_email, `${c.with_ig} on Instagram`)}
      ${kpi('Sent last 24h', `${st.sentLast24h}<small>/${st.sending.dailyCap}</small>`, `${st.outbox.scheduled} waiting to go`)}
      ${kpi('Replies', replied + ((st.byStatus.find((x) => x.status === 'call') || {}).n || 0), `from ${st.outbox.first_sent} cold emails`)}
      ${kpi('Instagram warm', st.warmNew, 'new comments and DMs', 'warm')}
    </div>

    <div class="split mt">
      <div class="grid" style="align-content:start">
        <div class="card ink">
          <div class="row spread"><div><div class="label">Last 14 days</div><h3 class="h" style="margin-top:6px">Found vs sent</h3></div>
          <div class="legend"><span><i style="background:#333"></i>Found</span><span><i style="background:var(--pink)"></i>Sent</span></div></div>
          <div class="chart">${st.daily.map((d) => `<div class="c" title="${esc(d.day)}: ${d.found} found, ${d.sent} sent"><i style="height:${(d.found / max) * 100}%"></i><i class="s" style="height:${(d.sent / max) * 100}%"></i></div>`).join('')}</div>
          <div class="chart-x">${st.daily.map((d, i) => `<span>${i % 2 ? '' : esc(d.day)}</span>`).join('')}</div>
        </div>
        <div class="card">
          <div class="section-head" style="margin-bottom:4px"><div><div class="label">Best fits waiting</div><h3 class="h" style="margin-top:6px">Hot leads</h3></div>
            <a class="btn sm ghost" href="#leads">All leads</a></div>
          <div class="list">
          ${st.top.length ? st.top.map((l) => `
            <div class="li click" data-lead="${l.id}">
              ${scoreBadge(l.score)}
              <div class="grow"><div class="t">${esc(l.name)}</div><div class="s">${esc([l.category, l.city].filter(Boolean).join(' · '))}</div>
              <div style="font-size:14px;line-height:1.4;color:#444;margin-top:3px">${esc(l.score_reason || '')}</div></div>
              ${contactIcons(l)}
            </div>`).join('') : `<div class="empty"><div class="big">Nothing yet</div><p class="muted">Run a search and the best fits land here.</p><a class="btn" href="#find">Find clients</a></div>`}
          </div>
        </div>
      </div>
      <div class="grid" style="align-content:start">
        ${setupLeft ? `<div class="card pink"><div class="label" style="color:#fff">Setup · ${setup.length - setupLeft} of ${setup.length} done</div>
          <h3 class="h" style="margin-top:6px">Finish connecting</h3>
          <div class="small">${setup.filter((x) => !x.done).map((x) => `● ${esc(x.title)}`).join('<br>')}</div>
          <a class="btn mt" href="#settings">Open setup</a></div>` : ''}
        <div class="card">
          <div class="label">Pipeline</div>
          <div class="list mt">${pipeline.map(([k, n]) => `<div class="li click" data-filter="${k}"><span class="pill ${k}">${STATUS_LABEL[k]}</span><div class="grow"></div><b style="font-family:var(--display);font-size:28px;font-weight:400">${n}</b></div>`).join('')}</div>
        </div>
        <div class="card">
          <div class="label">What happened</div>
          <div class="timeline mt">${st.recent.length ? st.recent.slice(0, 14).map((a) => `<div class="tl"><div class="when">${ago(a.created_at)}</div><div>${a.lead_name ? `<b>${esc(a.lead_name)}</b> · ` : ''}${esc(a.detail)}</div></div>`).join('') : '<div class="muted small">Quiet so far.</div>'}</div>
        </div>
      </div>
    </div>`,
  `<section class="cover"><div class="cover-in">
    <div class="label">${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
    <h1 class="mega">${headline}</h1>
    <p class="lead-line">${sub}</p>
    <div class="row mt"><a class="btn pink" href="#find">Find clients now</a><a class="btn ghost" style="color:#fff;box-shadow:inset 0 0 0 1.5px #fff" href="#leads">Review leads</a></div>
  </div></section>`);

  $$('[data-lead]').forEach((el) => el.onclick = (e) => { if (!e.target.closest('a')) openLead(+el.dataset.lead); });
  $$('[data-filter]').forEach((el) => el.onclick = () => { S.filters.status = el.dataset.filter; location.hash = 'leads'; });
}
function kpi(label, n, sub, go) {
  return `<div class="card kpi" ${go ? `data-go="${go}" style="cursor:pointer"` : ''}><div class="label">${label}</div><div class="n">${n}</div><div class="sub">${sub}</div></div>`;
}
function contactIcons(l) {
  return `<div class="contact-icons">
    <a class="ci ${l.email ? 'on' : ''}" ${l.email ? `href="mailto:${esc(l.email)}" title="${esc(l.email)}"` : 'title="No email"'}>@</a>
    <a class="ci ${l.instagram ? 'on' : ''}" ${l.instagram ? `href="https://instagram.com/${esc(l.instagram)}" target="_blank" rel="noopener" title="@${esc(l.instagram)}"` : 'title="No Instagram"'}>IG</a>
    <a class="ci ${l.linkedin ? 'on' : ''}" ${l.linkedin ? `href="${esc(l.linkedin)}" target="_blank" rel="noopener"` : ''}>in</a>
    <a class="ci ${l.x ? 'on' : ''}" ${l.x ? `href="${xUrl(l.x)}" target="_blank" rel="noopener"` : ''}>X</a>
  </div>`;
}
function setupItems(st) {
  const s = S.settings;
  return [
    { title: 'Gemini key (writes pitches)', done: s ? s.keys.gemini : (st?.counts?.total > 0) },
    { title: 'Gmail connected', done: (s?.gmail || st?.gmail)?.connected },
    { title: 'Instagram connected', done: s ? s.instagram.connected : true },
    { title: 'Autopilot schedule', done: !!(st?.cronState?.lastRun || s?.cron?.state?.lastRun) },
  ];
}

// ---------------- FIND ----------------
const DEFAULT_FIND = {
  osm: { category: 'cafe', location: 'Austin, TX', radiusKm: '', nameContains: '', requireContact: true },
  maps: { query: 'independent coffee shop', location: 'Austin, TX', pages: 1, maxReviews: 400 },
  web: { niche: 'cafe, bakery or restaurant', location: 'United States', count: 10, focus: '' },
  signals: { keywords: 'logo, brand identity, packaging, rebrand', regions: 'US, UK, Europe', days: 30 },
};
async function viewFind() {
  if (!S.stats) await refreshStats();
  const searches = await api('searches');
  S.settings = await api('settings').catch(() => S.settings);
  if (!S.osmCats) S.osmCats = await api('osm/categories').catch(() => []);
  const t = S.findTab;
  const f = DEFAULT_FIND[t] || {};
  shell(`
    <div class="split">
      <div>
        <div class="tabs">
          ${[['osm', 'Free map'], ['maps', 'Google Maps'], ['web', 'AI web search'], ['signals', 'Hiring posts'], ['csv', 'Import CSV']].map(([k, l]) => `<button class="tab ${t === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}
        </div>
        <form class="card" id="findForm">
          ${t === 'maps' ? `
            <div class="label">Real businesses from Google Maps</div>
            <p class="serif" style="font-size:19px;margin:6px 0 16px">Pulls local businesses, reads their websites for emails and Instagram, then scores how much they need you.</p>
            <div class="grid g2">
              <label class="field"><span>What kind of business</span><input type="text" name="query" value="${esc(f.query)}" required /><span class="hint">e.g. specialty coffee roaster, cocktail bar, sourdough bakery, matcha cafe</span></label>
              <label class="field"><span>Where</span><input type="text" name="location" value="${esc(f.location)}" required /><span class="hint">City, neighbourhood or country</span></label>
              <label class="field"><span>How many</span><select name="pages"><option value="1">Up to 20</option><option value="2">Up to 40</option><option value="3">Up to 60</option></select></label>
              <label class="field"><span>Skip big names (max reviews)</span><input type="number" name="maxReviews" value="${esc(f.maxReviews)}" min="0" /><span class="hint">Places with tons of reviews are usually chains</span></label>
            </div>` : ''}
          ${t === 'osm' ? `
            <div class="label">OpenStreetMap · free, no key · © OpenStreetMap contributors</div>
            <p class="serif" style="font-size:19px;margin:6px 0 16px">Independent businesses from the open map. Chains are skipped. Then it reads their websites for emails and Instagram, same as Google.</p>
            <div class="grid g2">
              <label class="field"><span>Business type</span><select name="category">${(S.osmCats || []).map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}</select></label>
              <label class="field"><span>Where</span><input type="text" name="location" value="${esc(f.location)}" required /><span class="hint">City or neighbourhood, e.g. Brooklyn, NY or Lecce, Italy</span></label>
              <label class="field"><span>Radius in km (optional)</span><input type="number" name="radiusKm" value="${esc(f.radiusKm)}" min="1" max="40" placeholder="auto" /></label>
              <label class="field"><span>Name contains (optional)</span><input type="text" name="nameContains" value="${esc(f.nameContains)}" placeholder="e.g. roast, sourdough" /></label>
            </div>
            <label class="toggle mt"><input type="checkbox" name="requireContact" ${f.requireContact !== false ? 'checked' : ''} /><span class="sw"></span><span class="small">Only places with a website, email or social link</span></label>` : ''}
          ${(t === 'web' || t === 'signals') && S.settings?.discovery?.searchBlockedUntil > Date.now() ? `
            <div class="card pink mb" style="padding:16px"><b>Needs Google billing.</b> This tab uses Google Search through Gemini, and Google only allows that on keys with billing on. Your free key still scores leads and writes pitches. Use <b>Free map</b> or <b>Import CSV</b> to find leads for now.</div>` : ''}
          ${t === 'web' ? `
            <div class="label">Gemini searches the web for you</div>
            <p class="serif" style="font-size:19px;margin:6px 0 16px">Finds brands that just opened, are about to launch, or are rebranding. Fresh signals Google Maps won't show you.</p>
            <div class="grid g2">
              <label class="field"><span>Niche</span><input type="text" name="niche" value="${esc(f.niche)}" required /></label>
              <label class="field"><span>Where</span><input type="text" name="location" value="${esc(f.location)}" required /></label>
              <label class="field"><span>How many</span><input type="number" name="count" value="${esc(f.count)}" min="3" max="25" /></label>
              <label class="field"><span>Look for (optional)</span><input type="text" name="focus" value="${esc(f.focus)}" placeholder="opening soon, Kickstarter, new location, DIY logo..." /></label>
            </div>` : ''}
          ${t === 'signals' ? `
            <div class="label">People asking for a designer right now</div>
            <p class="serif" style="font-size:19px;margin:6px 0 16px">Searches X, LinkedIn, Reddit and groups for public posts like "need someone to design our logo". The warmest cold leads there are.</p>
            <div class="grid g2">
              <label class="field"><span>They need</span><input type="text" name="keywords" value="${esc(f.keywords)}" required /></label>
              <label class="field"><span>Regions</span><input type="text" name="regions" value="${esc(f.regions)}" /></label>
              <label class="field"><span>Posted within (days)</span><input type="number" name="days" value="${esc(f.days)}" min="1" max="90" /></label>
            </div>` : ''}
          ${t === 'csv' ? `
            <div class="label">Bring your own list</div>
            <p class="serif" style="font-size:19px;margin:6px 0 16px">Any CSV with names, websites, emails or Instagram handles. Apollo, Vibe Prospecting, a scraped sheet, whatever.</p>
            <label class="field"><span>CSV file</span><input type="file" name="file" accept=".csv,text/csv" required /></label>
            <div id="csvPreview" class="mt small muted"></div>` : ''}
          <div class="row mt2 spread">
            ${t !== 'csv' ? `<label class="toggle"><input type="checkbox" name="save" checked /><span class="sw"></span><span class="small">Save it and rerun daily on autopilot</span></label>` : '<span></span>'}
            <button class="btn pink" ${S.running ? 'disabled' : ''}>${t === 'csv' ? 'Import leads' : 'Find clients'}</button>
          </div>
        </form>
      </div>
      <div>
        <div class="live" id="live">
          <div class="label" style="color:#999">Live</div>
          <h3 class="h" style="margin-top:6px">Radar feed</h3>
          <p class="serif" style="font-size:18px;color:#bbb;margin:4px 0 0">Run a search and watch leads come in, get scored and get a pitch written.</p>
        </div>
        <div class="card mt">
          <div class="label">Saved searches</div>
          <p class="small muted" style="margin:4px 0 8px">The ones switched on rerun once a day and only add new businesses.</p>
          <div class="list" id="savedList"></div>
        </div>
      </div>
    </div>`);

  $$('[data-tab]').forEach((b) => b.onclick = () => { S.findTab = b.dataset.tab; viewFind(); });
  const form = $('#findForm');
  if (t === 'maps') form.pages.value = String(f.pages || 1);
  if (t === 'osm' && f.category) form.category.value = f.category;
  if (t === 'csv') form.file.onchange = () => previewCsv(form.file.files[0]);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (t === 'csv') return importCsv(form);
    const fd = Object.fromEntries(new FormData(form));
    const params = { ...fd };
    delete params.save;
    if (t === 'osm') params.requireContact = !!fd.requireContact;
    for (const k of ['pages', 'maxReviews', 'count', 'days', 'radiusKm']) if (params[k] !== undefined) params[k] = params[k] === '' ? undefined : Number(params[k]);
    DEFAULT_FIND[t] = { ...DEFAULT_FIND[t], ...params };
    await runLive({ source: t, params, save: !!fd.save });
  };
  renderSaved(searches);
}
async function renderSaved(searches) {
  const el = $('#savedList');
  if (!el) return;
  if (!searches) searches = await api('searches');
  el.innerHTML = searches.length ? searches.map((s) => `
    <div class="li">
      <div class="grow"><div class="t">${esc(s.name)}</div><div class="s">${esc({ maps: 'Google Maps', osm: 'Free map', web: 'AI web', signals: 'Hiring posts' }[s.source])} · ran ${ago(s.last_run)}${s.last_run ? ` · ${s.last_count} new` : ''}</div></div>
      <label class="toggle" title="Run daily"><input type="checkbox" data-auto="${s.id}" ${s.auto ? 'checked' : ''} /><span class="sw"></span></label>
      <button class="btn xs" data-run="${s.id}">Run</button>
      <button class="btn xs light" data-del="${s.id}">✕</button>
    </div>`).join('') : '<div class="muted small">None yet.</div>';
  $$('[data-run]', el).forEach((b) => b.onclick = async () => {
    const s = searches.find((x) => x.id === +b.dataset.run);
    await runLive({ searchId: s.id, label: s.name });
  });
  $$('[data-del]', el).forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this saved search? Leads it found stay.')) return;
    await api('searches/' + b.dataset.del, { method: 'DELETE' }); renderSaved();
  });
  $$('[data-auto]', el).forEach((b) => b.onchange = async () => {
    const s = searches.find((x) => x.id === +b.dataset.auto);
    await api('searches', { method: 'POST', body: { ...s, auto: b.checked } });
    toast(b.checked ? 'Will rerun daily' : 'Paused');
  });
}

async function runLive({ source, params, save, searchId, label }) {
  if (S.running) return;
  S.running = true;
  const live = $('#live');
  const btn = $('#findForm button.btn');
  busy(btn, true, 'Working');
  const steps = [
    source === 'maps' ? 'Searching Google Maps' : source === 'osm' ? 'Searching OpenStreetMap' : (!source && label) ? 'Searching' : 'Searching the web with Gemini',
    'Reading websites for emails and Instagram',
    'Scoring fit and writing pitches',
  ];
  let stepIdx = 0, total = 0, done = 0;
  const seen = new Set();
  const paint = (extra = '') => {
    if (!document.body.contains(live)) return;
    const head = live.querySelector('.live-head');
    const html = `<div class="label" style="color:#999">Live</div>
      <h3 class="h" style="margin-top:6px">${esc(label || 'Radar feed')}</h3>
      <div class="steps mt">${steps.map((s, i) => `<div class="${i < stepIdx ? 'done' : i === stepIdx ? 'on' : ''}">${i < stepIdx ? '✓' : i === stepIdx ? '<span class="spin"></span>' : '○'} ${s}</div>`).join('')}</div>
      <div class="bar"><i style="width:${total ? Math.round((done / total) * 100) : stepIdx ? 8 : 3}%"></i></div>
      <div class="small" style="color:#bbb">${extra}</div>`;
    if (head) head.innerHTML = html; else live.innerHTML = `<div class="live-head">${html}</div><div class="feed"></div>`;
  };
  paint();
  try {
    const r = searchId
      ? await api(`searches/${searchId}/run`, { method: 'POST' })
      : await api('discover', { method: 'POST', body: { source, params, save } });
    total = r.added;
    stepIdx = 1;
    paint(`Found ${r.found}, ${r.added} new${r.found - r.added ? ` (${r.found - r.added} already in your radar)` : ''}.`);
    if (!r.added) {
      stepIdx = 3;
      paint(r.found
        ? `Found ${r.found}, and all of them are already in your radar from an earlier search. <a href="#leads" style="color:var(--pink)">See them in Leads →</a> or try another city or business type.`
        : `Nothing found this time. Try another city or business type.`);
      return;
    }
    const ids = new Set(r.ids);
    let guard = 0;
    while (guard++ < 60) {
      stepIdx = done === 0 ? 1 : 2;
      paint(`${done} of ${total} scored`);
      const p = await api('process', { method: 'POST' });
      stepIdx = 2;
      const leads = await api('leads?sort=new&limit=200');
      const feed = live.querySelector('.feed');
      const fresh = leads.filter((l) => ids.has(l.id) && l.processed && !seen.has(l.id)).sort((a, b) => b.score - a.score);
      for (const l of fresh) {
        seen.add(l.id);
        const el = document.createElement('div');
        el.className = 'feed-item';
        el.innerHTML = `${scoreBadge(l.score).replace('score', 'score')}<div class="grow"><div class="t">${esc(l.name)}</div><div class="s">${esc(l.score_reason || l.category || '')}</div></div>
          <span class="small" style="color:#888">${l.email ? '@ ' : ''}${l.instagram ? 'IG' : ''}</span>`;
        el.style.cursor = 'pointer';
        el.onclick = () => openLead(l.id);
        feed?.prepend(el);
      }
      done = seen.size;
      if (!p.remaining || !p.processed) break;
    }
    stepIdx = 3;
    paint(`Done. ${done} leads scored and pitched. <a href="#leads" style="color:var(--pink)">Review them →</a>`);
    toast(`${done} new leads ready`, 'ok');
    refreshStats().catch(() => {});
  } catch (e) {
    paint(`<span style="color:#ff9aa8">${esc(e.message)}</span>`);
    toast(e.message, 'err');
  } finally {
    S.running = false;
    busy(btn, false);
    renderSaved().catch(() => {});
  }
}

// CSV import with auto column matching
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
const CSV_MAP = {
  name: /^(name|business|company|business name|company name|organization|account|brand)$/i,
  website: /(website|url|domain|site)/i,
  email: /e-?mail/i,
  instagram: /(instagram|ig|insta)/i,
  linkedin: /linkedin/i,
  x: /(twitter|^x$|x handle)/i,
  city: /(city|location|town)/i,
  category: /(category|industry|type|niche)/i,
  phone: /phone/i,
};
function mapCsv(rows) {
  const head = rows[0].map((h) => h.trim());
  const idx = {};
  for (const [k, re] of Object.entries(CSV_MAP)) { const i = head.findIndex((h) => re.test(h) && !Object.values(idx).includes(head.indexOf(h))); if (i >= 0) idx[k] = i; }
  if (idx.name === undefined) { const i = head.findIndex((h) => /name/i.test(h)); if (i >= 0) idx.name = i; }
  const out = rows.slice(1).map((r) => Object.fromEntries(Object.entries(idx).map(([k, i]) => [k, (r[i] || '').trim()])));
  return { idx, head, out: out.filter((x) => x.name || x.website || x.email || x.instagram) };
}
async function previewCsv(file) {
  if (!file) return;
  const { idx, head, out } = mapCsv(parseCsv(await file.text()));
  $('#csvPreview').innerHTML = `<b>${out.length} rows.</b> Matched: ${Object.entries(idx).map(([k, i]) => `${k} ← "${esc(head[i])}"`).join(', ') || 'nothing, check the header row'}`;
}
async function importCsv(form) {
  const file = form.file.files[0];
  if (!file) return;
  const { out } = mapCsv(parseCsv(await file.text()));
  if (!out.length) return toast("Couldn't find usable rows in that CSV", 'err');
  const btn = form.querySelector('button.btn');
  busy(btn, true, 'Importing');
  try {
    const r = await api('leads/import', { method: 'POST', body: { rows: out } });
    toast(`${r.added} imported. Scoring them now.`, 'ok');
    busy(btn, false);
    S.running = false;
    // reuse live feed for scoring
    await runScoringOnly(r.ids, r.added);
  } catch (e) { toast(e.message, 'err'); busy(btn, false); }
}
async function runScoringOnly(idsArr, total) {
  const live = $('#live');
  const ids = new Set(idsArr);
  let done = 0, guard = 0;
  live.innerHTML = `<div class="label" style="color:#999">Live</div><h3 class="h" style="margin-top:6px">Scoring import</h3><div class="bar"><i id="pb"></i></div><div class="small" id="pt" style="color:#bbb"></div><div class="feed"></div>`;
  while (guard++ < 400) {
    $('#pt').textContent = `${done} of ${total} scored`;
    let p;
    try { p = await api('process', { method: 'POST' }); } catch (e) { $('#pt').textContent = e.message; toast(e.message, 'err'); return; }
    const leads = await api('leads?sort=new&limit=1000');
    for (const l of leads.filter((x) => ids.has(x.id) && x.processed)) {
      if (ids.has(-l.id)) continue; ids.add(-l.id); done++;
      const el = document.createElement('div'); el.className = 'feed-item';
      el.innerHTML = `${scoreBadge(l.score)}<div class="grow"><div class="t">${esc(l.name)}</div><div class="s">${esc(l.score_reason || '')}</div></div>`;
      live.querySelector('.feed').prepend(el);
    }
    $('#pb').style.width = Math.round((done / Math.max(1, total)) * 100) + '%';
    if (!p.remaining || !p.processed) break;
  }
  $('#pt').innerHTML = `Done. <a href="#leads" style="color:var(--pink)">Review leads →</a>`;
}

// ---------------- LEADS ----------------
async function loadLeads() {
  const f = S.filters;
  const p = new URLSearchParams();
  if (f.status && f.status !== 'all') p.set('status', f.status);
  if (f.q) p.set('q', f.q);
  if (f.has) p.set('has', f.has);
  if (f.minScore) p.set('minScore', f.minScore);
  p.set('sort', f.sort === 'new' ? 'new' : 'score');
  S.leads = await api('leads?' + p);
}
async function viewLeads() {
  if (!S.stats) await refreshStats();
  await loadLeads();
  const f = S.filters;
  const counts = Object.fromEntries((S.stats.byStatus || []).map((x) => [x.status, x.n]));
  shell(`
    <div class="section-head">
      <div><div class="label">${S.leads.length} showing</div><h2 class="h">Leads</h2></div>
      <div class="row">
        <button class="btn sm pink" id="sprintBtn">DM sprint</button>
        <button class="btn sm ghost" id="addBtn">+ Add lead</button>
        <a class="btn sm light" href="/api/leads/export">Export CSV</a>
      </div>
    </div>
    <div class="chips mb">
      ${['all', ...STATUSES].map((s) => `<button class="chipbtn ${f.status === s ? 'on' : ''}" data-st="${s}">${s === 'all' ? 'All' : STATUS_LABEL[s]}${s !== 'all' && counts[s] ? ` · ${counts[s]}` : ''}</button>`).join('')}
    </div>
    <div class="row mb">
      <input type="search" id="q" placeholder="Search name, city, email, handle" value="${esc(f.q)}" style="max-width:320px;background:#fff" />
      <select id="has" style="max-width:170px;background:#fff"><option value="">Any contact</option><option value="email">Has email</option><option value="instagram">Has Instagram</option></select>
      <select id="minScore" style="max-width:150px;background:#fff"><option value="">Any score</option><option value="50">50+</option><option value="75">75+ (hot)</option></select>
      <select id="sort" style="max-width:150px;background:#fff"><option value="score">Best fit first</option><option value="new">Newest first</option></select>
    </div>
    ${S.leads.length ? `
    <div class="lead-table">
      <div class="lead-row lead-head"><input type="checkbox" id="selAll" /><span>Fit</span><span>Business</span><span class="col-why">Why</span><span class="col-contact">Reach</span><span class="col-status">Status</span></div>
      ${S.leads.map((l) => `
        <div class="lead-row ${S.selected.has(l.id) ? 'sel' : ''}" data-id="${l.id}">
          <input type="checkbox" data-sel="${l.id}" ${S.selected.has(l.id) ? 'checked' : ''} />
          ${scoreBadge(l.score, l.processed)}
          <div style="min-width:0"><div class="t">${esc(l.name)}</div><div class="s">${esc([l.category, l.city].filter(Boolean).join(' · ') || l.source)}</div></div>
          <div class="why col-why">${esc(l.score_reason || l.signal || (l.processed ? '' : 'Waiting to be scored'))}</div>
          <div class="col-contact">${contactIcons(l)}</div>
          <div class="col-status"><span class="pill ${l.status}">${STATUS_LABEL[l.status] || l.status}</span></div>
        </div>`).join('')}
    </div>` : `<div class="card empty"><div class="big">No leads here</div><p class="muted">Change the filters or go find some.</p><a class="btn" href="#find">Find clients</a></div>`}
    <div class="bulkbar ${S.selected.size ? '' : 'hidden'}" id="bulk">
      <b id="selCount">${S.selected.size} selected</b>
      <button class="btn sm pink" data-bulk="enroll">Add to email sequence</button>
      <select id="bulkStatus" style="width:auto;background:#222;color:#fff;border-radius:999px;padding:7px 12px"><option value="">Move to…</option>${STATUSES.map((s) => `<option value="${s}">${STATUS_LABEL[s]}</option>`).join('')}</select>
      <button class="btn sm" data-bulk="regenerate">Rewrite pitches</button>
      <button class="btn sm" data-bulk="block">Do not contact</button>
      <button class="btn sm" data-bulk="delete">Delete</button>
      <button class="btn sm" data-bulk="clear">Clear</button>
    </div>`);

  $('#has').value = f.has; $('#minScore').value = f.minScore; $('#sort').value = f.sort;
  const waiting = S.leads.filter((l) => !l.processed).length;
  if (waiting && S.stats?.counts) { S.stats.counts.unprocessed = Math.max(S.stats.counts.unprocessed || 0, waiting); setTimeout(ensureScoring, 0); }
  $$('[data-st]').forEach((b) => b.onclick = () => { S.filters.status = b.dataset.st; S.selected.clear(); viewLeads(); });
  let tmr;
  $('#q').oninput = (e) => { clearTimeout(tmr); tmr = setTimeout(() => { S.filters.q = e.target.value; viewLeads().then(() => { const q = $('#q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }); }, 350); };
  for (const k of ['has', 'minScore', 'sort']) $('#' + k).onchange = (e) => { S.filters[k] = e.target.value; viewLeads(); };
  $$('.lead-row[data-id]').forEach((row) => row.onclick = (e) => {
    if (e.target.closest('input,a')) return;
    openLead(+row.dataset.id);
  });
  const syncSel = () => {
    $('#bulk').classList.toggle('hidden', !S.selected.size);
    $('#selCount').textContent = `${S.selected.size} selected`;
    $$('.lead-row[data-id]').forEach((r) => r.classList.toggle('sel', S.selected.has(+r.dataset.id)));
  };
  $$('[data-sel]').forEach((c) => c.onchange = () => { c.checked ? S.selected.add(+c.dataset.sel) : S.selected.delete(+c.dataset.sel); syncSel(); });
  const all = $('#selAll');
  if (all) all.onchange = () => { S.leads.forEach((l) => all.checked ? S.selected.add(l.id) : S.selected.delete(l.id)); $$('[data-sel]').forEach((c) => c.checked = all.checked); syncSel(); };
  $$('[data-bulk]').forEach((b) => b.onclick = () => bulk(b.dataset.bulk, null, b));
  $('#bulkStatus').onchange = (e) => e.target.value && bulk('status', e.target.value);
  $('#sprintBtn').onclick = () => dmSprint();
  $('#addBtn').onclick = () => addLeadModal();
}
async function bulk(action, value, btn) {
  if (action === 'clear') { S.selected.clear(); return viewLeads(); }
  const ids = [...S.selected];
  if (action === 'delete' && !confirm(`Delete ${ids.length} leads for good?`)) return;
  if (action === 'block' && !confirm(`Add ${ids.length} to your do not contact list? Their emails and domains will never be emailed.`)) return;
  if (action === 'enroll' && !confirm(`Queue the email sequence for ${ids.length} leads? First emails go out inside your sending window, capped per day.`)) return;
  busy(btn, true);
  try {
    const r = await api('leads/bulk', { method: 'POST', body: { ids, action, value } });
    if (action === 'enroll') toast(`${r.ok} queued${r.errors.length ? `, ${r.errors.length} skipped (no email or no pitch)` : ''}`, 'ok');
    else if (action === 'regenerate') { toast('Rewriting pitches…'); S.selected.clear(); location.hash = 'find'; setTimeout(() => runScoringOnly(ids, ids.length), 300); return; }
    else toast('Done');
    S.selected.clear();
    await refreshStats();
    viewLeads();
  } catch (e) { toast(e.message, 'err'); busy(btn, false); }
}

function addLeadModal() {
  openModal(`<div class="box-top"><div class="label" style="color:#999">Manual</div><h3 class="h" style="margin-top:6px">Add a lead</h3><button class="btn xs light" data-close style="position:absolute;right:18px;top:18px">✕</button></div>
  <form class="box-body" id="addForm">
    <label class="field"><span>Business name</span><input type="text" name="name" /></label>
    <div class="grid g2">
      <label class="field"><span>Website</span><input type="text" name="website" /></label>
      <label class="field"><span>Instagram handle</span><input type="text" name="instagram" placeholder="@handle" /></label>
      <label class="field"><span>Email</span><input type="email" name="email" /></label>
      <label class="field"><span>City</span><input type="text" name="city" /></label>
    </div>
    <label class="field"><span>Why they're a lead (optional)</span><input type="text" name="signal" placeholder="Saw their new opening on Instagram" /></label>
    <button class="btn pink">Add and write the pitch</button>
  </form>`);
  $('#addForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    busy(btn, true, 'Adding');
    try {
      const r = await api('leads', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      if (!r.added) { toast('Already in your radar'); busy(btn, false); return; }
      busy(btn, true, 'Reading their site and writing');
      await api(`leads/${r.ids[0]}/regenerate`, { method: 'POST', body: {} }).catch((err) => toast(err.message, 'err'));
      closeModal();
      if (route() === 'leads') await viewLeads();
      openLead(r.ids[0]);
    } catch (err) { toast(err.message, 'err'); busy(btn, false); }
  };
}

// ---------------- lead drawer ----------------
function closeDrawer() { const d = $('#drawer'); d.classList.remove('open'); document.body.classList.remove('lock'); }
async function openLead(id) {
  const d = $('#drawer');
  d.innerHTML = `<div class="shade"></div><div class="panel"><div class="panel-top"><div class="label">Loading</div><h2><span class="spin"></span></h2></div></div>`;
  d.classList.add('open'); document.body.classList.add('lock');
  d.querySelector('.shade').onclick = closeDrawer;
  let data;
  try { data = await api('leads/' + id); } catch (e) { toast(e.message, 'err'); return closeDrawer(); }
  renderLead(data);
}
function renderLead({ lead: l, outbox, activity }) {
  const d = $('#drawer');
  const notes = l.site_notes || {};
  const signals = [...(l.signal ? [l.signal] : []), ...(notes.signals || [])];
  const fu = l.followups || [];
  const sentFirst = outbox.some((o) => o.step === 0 && o.status === 'sent');
  const queued = outbox.some((o) => ['scheduled', 'waiting'].includes(o.status));
  d.innerHTML = `<div class="shade"></div><div class="panel">
    <div class="panel-top">
      <button class="btn xs light x" data-close>✕</button>
      <div class="label">${esc({ maps: 'Google Maps', osm: 'OpenStreetMap', web: 'AI web search', signal: 'Hiring post', csv: 'CSV import', manual: 'Added by you', instagram: 'Instagram' }[l.source] || l.source)} · found ${ago(l.created_at)}</div>
      <h2>${esc(l.name)}</h2>
      <div class="row" style="margin-bottom:12px">${scoreBadge(l.score, l.processed)}<div style="font-size:15px;line-height:1.4;color:#ddd;flex:1;min-width:0">${esc(l.score_reason || 'Not scored yet')}</div></div>
      <div class="links">
        ${l.website ? `<a href="${esc(l.website)}" target="_blank" rel="noopener">${esc(l.domain || l.website)}</a>` : ''}
        ${l.maps_url ? `<a href="${esc(l.maps_url)}" target="_blank" rel="noopener">${l.source === 'signal' ? 'Original post' : l.source === 'osm' ? 'On the map' : 'Google Maps'}</a>` : ''}
        ${l.instagram ? `<a href="https://instagram.com/${esc(l.instagram)}" target="_blank" rel="noopener">@${esc(l.instagram)}</a>` : ''}
        ${l.linkedin ? `<a href="${esc(l.linkedin)}" target="_blank" rel="noopener">LinkedIn</a>` : ''}
        ${l.x ? `<a href="${xUrl(l.x)}" target="_blank" rel="noopener">X @${esc(l.x)}</a>` : ''}
        ${l.facebook ? `<a href="${esc(l.facebook)}" target="_blank" rel="noopener">Facebook</a>` : ''}
        ${l.rating ? `<a>${l.rating}★ · ${l.reviews} reviews</a>` : ''}
      </div>
    </div>
    <div class="panel-body">
      ${signals.length || notes.title ? `<div class="card"><div class="label">Why them</div>
        <div class="signals mt">${signals.map((s) => `<span>${esc(s)}</span>`).join('')}</div>
        ${notes.title || notes.description ? `<p class="small muted" style="margin:12px 0 0">${esc(notes.title || '')}${notes.description ? ` · ${esc(notes.description)}` : ''}</p>` : ''}
      </div>` : ''}

      <div class="card">
        <div class="row spread"><div class="label">Status</div>
          <select id="lStatus" style="width:auto">${STATUSES.map((s) => `<option value="${s}" ${l.status === s ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}</select></div>
        <div class="grid g2 mt">
          <label class="field"><span>Email</span><input type="email" id="lEmail" value="${esc(l.email || '')}" placeholder="none found" />
            ${(l.emails || []).length > 1 ? `<span class="hint">Also found: ${(l.emails || []).filter((e) => e !== l.email).map((e) => `<button class="linkbtn" data-pick="${esc(e)}">${esc(e)}</button>`).join(', ')}</span>` : ''}</label>
          <label class="field"><span>Instagram</span><input type="text" id="lIg" value="${esc(l.instagram || '')}" placeholder="handle" /></label>
          <label class="field"><span>LinkedIn URL</span><input type="text" id="lLi" value="${esc(l.linkedin || '')}" /></label>
          <label class="field"><span>X handle</span><input type="text" id="lX" value="${esc(l.x || '')}" /></label>
        </div>
      </div>

      <div class="card">
        <div class="row spread"><div><div class="label">The pitch</div><div class="small muted">${l.piece ? `Using ${esc(l.piece)}` : ''}</div></div>
          <button class="btn xs light" id="regen">Start over</button></div>
        <label class="field mt"><span>Subject</span><input type="text" id="pSubj" value="${esc(l.pitch_subject || '')}" /></label>
        <label class="field mt"><span>Email</span><textarea id="pEmail" rows="8">${esc(l.pitch_email || '')}</textarea><span class="hint">Your signature${S.settings?.profile?.footer ? ' and opt out line are' : ' is'} added when it sends.</span></label>
        <details class="mt"><summary class="label">Follow ups (${fu.length}) ▾</summary>
          <label class="field mt"><span>Follow up 1 · ${(S.settings?.sending?.followupDays || [3, 5])[0]} days later</span><textarea id="pF1" rows="3">${esc(fu[0] || '')}</textarea></label>
          <label class="field mt"><span>Follow up 2 · final nudge</span><textarea id="pF2" rows="2">${esc(fu[1] || '')}</textarea></label>
        </details>
        <label class="field mt"><span>DM version</span><textarea id="pDm" rows="3">${esc(l.pitch_dm || '')}</textarea></label>
        <div class="row mt"><input type="text" id="rwText" placeholder="Tell the AI what to change: shorter, mention packaging, more playful…" style="flex:1" /><button class="btn sm ghost" id="rwBtn">Rewrite</button></div>
        <div class="row mt"><button class="btn sm" id="saveBtn">Save edits</button></div>
      </div>

      <div class="card ink">
        <div class="label">Reach out</div>
        <div class="row mt">
          ${queued || sentFirst ? `<span class="pill ${sentFirst ? 'sent' : 'scheduled'}">${sentFirst ? 'Email sequence running' : 'Email queued'}</span>` : `
            <button class="btn pink" id="sendNow" ${l.email ? '' : 'disabled'}>Send email now</button>
            <button class="btn ghost" id="enroll" ${l.email ? '' : 'disabled'}>Add to sequence</button>`}
        </div>
        ${!l.email ? `<p class="small" style="color:#aaa;margin:10px 0 0">No email found. DM them instead, or add an email above.</p>` : ''}
        <div class="row mt">
          ${l.instagram ? `<button class="btn ghost sm" data-dm="instagram">Copy DM + open Instagram</button>` : ''}
          ${l.linkedin ? `<button class="btn ghost sm" data-dm="linkedin">Copy DM + open LinkedIn</button>` : ''}
          ${l.x ? `<button class="btn ghost sm" data-dm="x">Copy DM + open X</button>` : ''}
          ${!l.instagram && !l.linkedin && !l.x ? `<span class="small" style="color:#888">No social handles yet.</span>` : ''}
        </div>
      </div>

      <div class="card"><label class="field"><span>Notes</span><textarea id="lNotes" rows="3" placeholder="Call notes, what they said, budget…">${esc(l.notes || '')}</textarea></label></div>

      ${outbox.length ? `<div class="card"><div class="label">Email sequence</div><div class="list">
        ${outbox.map((o) => `<div class="li"><span class="pill ${o.status}">${o.status}</span><div class="grow"><div class="t">${o.step === 0 ? 'First email' : 'Follow up ' + o.step} · ${esc(o.subject)}</div>
          <div class="s">${o.status === 'sent' ? 'Sent ' + ago(o.sent_at) : o.status === 'scheduled' ? 'Goes out ' + (new Date(o.send_after) <= new Date() ? 'next run' : 'in ' + until(o.send_after)) : o.status === 'waiting' ? 'After the one before' : esc(o.error || '')}</div></div></div>`).join('')}
      </div></div>` : ''}

      ${activity.length ? `<div class="card"><div class="label">History</div><div class="timeline mt">${activity.map((a) => `<div class="tl"><div class="when">${ago(a.created_at)}</div><div>${esc(a.detail)}</div></div>`).join('')}</div></div>` : ''}
      <div class="row"><button class="btn sm light" id="delLead">Delete lead</button></div>
    </div></div>`;
  d.classList.add('open');
  d.querySelector('.shade').onclick = closeDrawer;
  d.querySelector('[data-close]').onclick = closeDrawer;

  const patch = async (body, msg = 'Saved') => {
    const r = await api('leads/' + l.id, { method: 'PATCH', body });
    Object.assign(l, r);
    toast(msg);
    return r;
  };
  $('#lStatus').onchange = (e) => patch({ status: e.target.value }, 'Moved to ' + STATUS_LABEL[e.target.value]).then(() => softRefresh());
  for (const [sel, key] of [['#lEmail', 'email'], ['#lIg', 'instagram'], ['#lLi', 'linkedin'], ['#lX', 'x'], ['#lNotes', 'notes']]) {
    $(sel).onchange = (e) => patch({ [key]: e.target.value }).then(() => key !== 'notes' && openLead(l.id));
  }
  $$('[data-pick]').forEach((b) => b.onclick = () => patch({ email: b.dataset.pick }).then(() => openLead(l.id)));
  const collect = () => ({ pitch_subject: $('#pSubj').value, pitch_email: $('#pEmail').value, pitch_dm: $('#pDm').value, followups: [$('#pF1').value, $('#pF2').value].filter((x) => x.trim()) });
  $('#saveBtn').onclick = () => patch(collect());
  $('#rwBtn').onclick = async (e) => {
    const instruction = $('#rwText').value.trim();
    if (!instruction) return $('#rwText').focus();
    await patch(collect(), 'Saved, rewriting…');
    busy(e.target, true);
    try { await api(`leads/${l.id}/regenerate`, { method: 'POST', body: { instruction } }); openLead(l.id); }
    catch (err) { toast(err.message, 'err'); busy(e.target, false); }
  };
  $('#regen').onclick = async (e) => {
    if (!confirm('Re-read their website and write a fresh pitch from scratch?')) return;
    busy(e.target, true);
    try { await api(`leads/${l.id}/regenerate`, { method: 'POST', body: { refetch: true } }); openLead(l.id); }
    catch (err) { toast(err.message, 'err'); busy(e.target, false); }
  };
  const sendNow = $('#sendNow');
  if (sendNow) sendNow.onclick = async () => {
    if (!confirm(`Send the first email to ${l.email} right now? Follow ups will go out on their own unless they reply.`)) return;
    await patch(collect(), 'Saved');
    busy(sendNow, true, 'Sending');
    try {
      const r = await api(`leads/${l.id}/enroll`, { method: 'POST', body: { sendNow: true } });
      toast(r.send?.sent ? 'Sent ✓' : (r.send?.note || 'Queued'), r.send?.sent ? 'ok' : '');
      openLead(l.id); softRefresh();
    } catch (err) { toast(err.message, 'err'); busy(sendNow, false); }
  };
  const enroll = $('#enroll');
  if (enroll) enroll.onclick = async () => {
    await patch(collect(), 'Saved');
    busy(enroll, true);
    try { await api(`leads/${l.id}/enroll`, { method: 'POST', body: {} }); toast('Queued. It goes out in your next sending window.', 'ok'); openLead(l.id); softRefresh(); }
    catch (err) { toast(err.message, 'err'); busy(enroll, false); }
  };
  $$('[data-dm]').forEach((b) => b.onclick = async () => {
    const ch = b.dataset.dm;
    await copy($('#pDm').value);
    const url = ch === 'instagram' ? igUrl(l.instagram) : ch === 'linkedin' ? l.linkedin : xUrl(l.x);
    window.open(url, '_blank', 'noopener');
    await api(`leads/${l.id}/touched`, { method: 'POST', body: { channel: ch } });
    toast('DM copied. Paste it and hit send ✓', 'ok');
    softRefresh();
  });
  $('#delLead').onclick = async () => {
    if (!confirm('Delete this lead?')) return;
    await api('leads/' + l.id, { method: 'DELETE' });
    closeDrawer(); softRefresh();
  };
}
function softRefresh() {
  refreshStats().catch(() => {});
  if (route() === 'leads') { const sy = scrollY; viewLeads().then(() => scrollTo(0, sy)); }
}

// ---------------- DM sprint ----------------
async function dmSprint() {
  let pool = S.selected.size ? S.leads.filter((l) => S.selected.has(l.id)) : S.leads;
  pool = pool.filter((l) => l.instagram && l.pitch_dm && ['new', 'queued'].includes(l.status));
  if (!pool.length) return toast('No uncontacted leads with an Instagram handle and a DM in this view.', 'err');
  let i = 0, sent = 0;
  const step = () => {
    if (i >= pool.length) {
      openModal(`<div class="box-top"><div class="label" style="color:#999">Sprint done</div><h3 class="h" style="margin-top:6px">${sent} DMs out</h3></div>
        <div class="box-body"><p class="serif" style="font-size:20px;margin:0">Nice. Replies will show up in your Instagram tab after the next sync.</p><button class="btn" data-close>Close</button></div>`);
      softRefresh();
      return;
    }
    const l = pool[i];
    openModal(`<div class="box-top">
        <div class="label" style="color:#999">DM sprint · ${i + 1} of ${pool.length}</div>
        <h3 class="h" style="margin-top:6px;font-size:34px">${esc(l.name)}</h3>
        <div class="small" style="color:#bbb">@${esc(l.instagram)} · ${esc(l.score_reason || '')}</div>
        <button class="btn xs light" data-close style="position:absolute;right:18px;top:18px">✕</button>
      </div>
      <div class="box-body">
        <textarea id="sprintDm" rows="5" class="sprint-dm" style="background:#fff">${esc(l.pitch_dm)}</textarea>
        <div class="row spread">
          <button class="btn light sm" id="skip">Skip</button>
          <button class="btn pink" id="go">Copy + open DM <span class="kbd" style="border-color:#fff3;color:#fff">Enter</span></button>
        </div>
        <p class="small muted" style="margin:0">Opens their DM in a new tab with the message on your clipboard. Paste, send, come back, hit Enter for the next one.</p>
      </div>`);
    const go = async () => {
      await copy($('#sprintDm').value);
      window.open(igUrl(l.instagram), '_blank', 'noopener');
      api(`leads/${l.id}/touched`, { method: 'POST', body: { channel: 'instagram' } }).catch(() => {});
      sent++; i++; step();
    };
    $('#go').onclick = go;
    $('#skip').onclick = () => { i++; step(); };
    $('#modal').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && document.activeElement?.id !== 'sprintDm') { e.preventDefault(); go(); } };
  };
  step();
}
function openModal(html) {
  const m = $('#modal');
  m.innerHTML = `<div class="box">${html}</div>`;
  m.classList.add('open'); document.body.classList.add('lock');
  $$('[data-close]', m).forEach((b) => b.onclick = closeModal);
  m.onclick = (e) => { if (e.target === m) closeModal(); };
}
function closeModal() { const m = $('#modal'); m.classList.remove('open'); m.innerHTML = ''; m.onkeydown = null; if (!$('#drawer').classList.contains('open')) document.body.classList.remove('lock'); }

// ---------------- WARM (Instagram) ----------------
async function viewWarm() {
  if (!S.settings) S.settings = await api('settings');
  if (!S.stats) await refreshStats();
  const ig = S.settings.instagram;
  const items = ig.connected ? await api('warm?status=' + S.warmTab) : [];
  shell(`
    <div class="section-head">
      <div><div class="label">${ig.connected ? `@${esc(ig.username)} · synced ${ago(ig.lastSync)}` : 'Not connected'}</div><h2 class="h">Instagram warm leads</h2>
      <p class="serif" style="font-size:19px;margin:4px 0 0">People who already noticed you. Comments, DMs and story replies, all in one list.</p></div>
      ${ig.connected ? `<button class="btn pink" id="syncBtn">Sync now</button>` : ''}
    </div>
    ${!ig.connected ? `<div class="card empty"><div class="big">Connect Instagram</div><p class="muted">Connect Instagram in Settings and your comments and DMs land here.</p><a class="btn" href="#settings">Open settings</a></div>` : `
    <div class="tabs">${[['new', 'New'], ['added', 'In pipeline'], ['done', 'Done'], ['all', 'All']].map(([k, l]) => `<button class="tab ${S.warmTab === k ? 'on' : ''}" data-wt="${k}">${l}</button>`).join('')}</div>
    ${(ig.lastErrors || []).length ? `<div class="card flat small mb">Last sync had issues: ${esc(ig.lastErrors.join(' · '))}</div>` : ''}
    <div class="grid g2">${items.length ? items.map((w) => `
      <div class="card" data-w="${esc(w.id)}">
        <div class="row spread"><div class="row"><span class="pill ${w.kind === 'dm' ? 'contacted' : w.kind === 'story_reply' ? 'replied' : 'queued'}">${{ dm: 'DM', comment: 'Comment', story_reply: 'Story reply' }[w.kind] || w.kind}</span>
          <a href="https://instagram.com/${esc(w.username)}" target="_blank" rel="noopener" style="font-weight:500">@${esc(w.username)}</a></div>
          <span class="small muted">${ago(w.happened_at)}</span></div>
        <p class="serif" style="font-size:21px;line-height:1.25;margin:12px 0 6px;overflow-wrap:anywhere">"${esc(w.text)}"</p>
        ${w.context ? `<p class="small muted" style="margin:0 0 6px;overflow-wrap:anywhere">On: ${esc(String(w.context).slice(0, 140))}</p>` : ''}
        <div class="reply-slot"></div>
        <div class="row mt">
          <button class="btn sm" data-wa="reply">Draft reply</button>
          ${w.status !== 'added' ? `<button class="btn sm ghost" data-wa="lead">Add to pipeline</button>` : ''}
          ${w.status !== 'done' ? `<button class="btn sm light" data-wa="done">Done</button>` : ''}
          ${w.permalink ? `<a class="btn sm light" href="${esc(w.permalink)}" target="_blank" rel="noopener">Open</a>` : ''}
        </div>
      </div>`).join('') : `<div class="card empty" style="grid-column:1/-1"><div class="big">All caught up</div><p class="muted">Nothing ${S.warmTab === 'new' ? 'new' : 'here'} right now.</p></div>`}</div>`}`);

  $$('[data-wt]').forEach((b) => b.onclick = () => { S.warmTab = b.dataset.wt; viewWarm(); });
  const sb = $('#syncBtn');
  if (sb) sb.onclick = async () => {
    busy(sb, true, 'Syncing');
    try { const r = await api('warm/sync', { method: 'POST' }); toast(`${r.added} new from Instagram`, 'ok'); S.settings = await api('settings'); await refreshStats(); viewWarm(); }
    catch (e) { toast(e.message, 'err'); busy(sb, false); }
  };
  $$('[data-wa]').forEach((b) => b.onclick = async () => {
    const card = b.closest('[data-w]');
    const id = card.dataset.w;
    const w = items.find((x) => x.id === id);
    if (b.dataset.wa === 'done') { await api('warm/' + encodeURIComponent(id), { method: 'PATCH', body: { status: 'done' } }); card.remove(); refreshStats(); return; }
    if (b.dataset.wa === 'lead') {
      busy(b, true);
      const r = await api(`warm/${encodeURIComponent(id)}/lead`, { method: 'POST' });
      toast(r.added ? 'Added to pipeline' : 'Already in pipeline', 'ok');
      if (r.ids[0]) api(`leads/${r.ids[0]}/regenerate`, { method: 'POST', body: {} }).catch(() => {});
      viewWarm(); return;
    }
    busy(b, true, 'Writing');
    try {
      const r = await api(`warm/${encodeURIComponent(id)}/reply`, { method: 'POST' });
      card.querySelector('.reply-slot').innerHTML = `<textarea rows="3" class="mt">${esc(r.text)}</textarea>
        <div class="row mt"><button class="btn sm pink" data-open>Copy + open DM</button></div>`;
      card.querySelector('[data-open]').onclick = async () => {
        await copy(card.querySelector('textarea').value);
        window.open(igUrl(w.username), '_blank', 'noopener');
        toast('Copied. Paste and send ✓', 'ok');
      };
    } catch (e) { toast(e.message, 'err'); }
    busy(b, false);
  });
}

// ---------------- OUTBOX ----------------
async function viewOutbox() {
  const st = await refreshStats();
  const rows = await api('outbox?status=' + S.outTab);
  const s = st.sending;
  const inWindow = st.localHour >= s.windowStart && st.localHour < s.windowEnd;
  shell(`
    <div class="section-head">
      <div><div class="label">${st.gmail.connected ? `Sending as ${esc(st.gmail.email)}` : 'Gmail not connected'}</div><h2 class="h">Outbox</h2>
      <p class="serif" style="font-size:19px;margin:4px 0 0">${st.sentLast24h} of ${s.dailyCap} sent in the last 24h. Window ${s.windowStart}:00 to ${s.windowEnd}:00 ${esc(s.timezone)} (${inWindow ? 'open now' : 'closed now'}).</p></div>
      <div class="row">
        <button class="btn sm ghost" id="chk">Check replies</button>
        <button class="btn sm pink" id="due">Send due now</button>
      </div>
    </div>
    ${!st.gmail.connected ? `<div class="card pink mb"><b>Connect Gmail</b> in Settings to start sending. ${st.gmail.needsReconnect ? 'The connection expired, one click fixes it.' : ''} <a href="#settings" style="color:#fff">Open settings →</a></div>` : ''}
    <div class="tabs">${[['scheduled', 'Up next'], ['waiting', 'Follow ups waiting'], ['sent', 'Sent'], ['failed', 'Failed'], ['cancelled', 'Cancelled']].map(([k, l]) => `<button class="tab ${S.outTab === k ? 'on' : ''}" data-ot="${k}">${l}</button>`).join('')}</div>
    <div class="card">${rows.length ? `<div class="list">${rows.map((o) => `
      <div class="li">
        <span class="pill ${o.status}">${o.step === 0 ? '1st' : 'F' + o.step}</span>
        <div class="grow click" data-lead="${o.lead_id}" style="cursor:pointer"><div class="t">${esc(o.lead_name)} · ${esc(o.subject)}</div>
        <div class="s">${esc(o.to_email)} · ${o.status === 'sent' ? 'sent ' + ago(o.sent_at) : o.status === 'scheduled' ? (new Date(o.send_after) <= new Date() ? 'due now' : 'due in ' + until(o.send_after)) : o.status === 'failed' ? esc(o.error) : o.status}</div></div>
        ${o.status === 'scheduled' ? `<button class="btn xs" data-now="${o.id}">Send now</button><button class="btn xs light" data-cancel="${o.id}">Cancel</button>` : ''}
        ${o.status === 'waiting' ? `<button class="btn xs light" data-cancel="${o.id}">Cancel</button>` : ''}
        ${o.status === 'failed' ? `<button class="btn xs" data-retry="${o.id}">Retry</button>` : ''}
      </div>`).join('')}</div>` : `<div class="empty"><div class="big">Empty</div><p class="muted">Queue leads from the Leads tab and they show up here.</p></div>`}</div>`);

  $$('[data-ot]').forEach((b) => b.onclick = () => { S.outTab = b.dataset.ot; viewOutbox(); });
  $$('[data-lead]').forEach((el) => el.onclick = () => openLead(+el.dataset.lead));
  $$('[data-now]').forEach((b) => b.onclick = async () => {
    busy(b, true);
    try { const r = await api(`outbox/${b.dataset.now}/send-now`, { method: 'POST' }); toast(r.sent ? 'Sent ✓' : (r.note || 'Not sent'), r.sent ? 'ok' : 'err'); viewOutbox(); }
    catch (e) { toast(e.message, 'err'); busy(b, false); }
  });
  $$('[data-cancel]').forEach((b) => b.onclick = async () => { await api('outbox/' + b.dataset.cancel, { method: 'DELETE' }); viewOutbox(); });
  $$('[data-retry]').forEach((b) => b.onclick = async () => { await api(`outbox/${b.dataset.retry}/retry`, { method: 'POST' }); toast('Back in the queue'); viewOutbox(); });
  $('#due').onclick = async (e) => {
    const force = !inWindow && confirm('Your sending window is closed right now. Send anyway?');
    if (!inWindow && !force) return;
    busy(e.target, true, 'Sending');
    try { const r = await api('outbox/send-due', { method: 'POST', body: { force } }); toast(r.note || `${r.sent} sent${r.failed ? `, ${r.failed} failed` : ''}`, r.sent ? 'ok' : ''); viewOutbox(); }
    catch (err) { toast(err.message, 'err'); busy(e.target, false); }
  };
  $('#chk').onclick = async (e) => {
    busy(e.target, true, 'Checking');
    try { const r = await api('outbox/check-replies', { method: 'POST' }); toast(`Checked ${r.checked} threads, ${r.replies || 0} new replies`, r.replies ? 'ok' : ''); viewOutbox(); }
    catch (err) { toast(err.message, 'err'); busy(e.target, false); }
  };
}

// ---------------- SETTINGS ----------------
const TZS = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Rome', 'Europe/Berlin', 'Europe/Paris', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Bangkok', 'Asia/Singapore', 'Australia/Sydney'];
async function viewSettings() {
  const s = S.settings = await api('settings');
  if (!S.stats) await refreshStats().catch(() => {});
  const hp = hashParams();
  if (hp.get('gmail')) {
    const g = hp.get('gmail');
    toast(g === 'ok' ? 'Gmail connected ✓' : 'Gmail: ' + g, g === 'ok' ? 'ok' : 'err');
    history.replaceState(null, '', '#settings');
  }
  if (hp.get('instagram')) {
    const g = hp.get('instagram');
    toast(g === 'ok' ? 'Instagram connected ✓' : 'Instagram: ' + g, g === 'ok' ? 'ok' : 'err');
    history.replaceState(null, '', '#settings');
  }
  const p = s.profile, snd = s.sending, disc = s.discovery;
  const tick = (b) => `<div class="tick">${b ? '✓' : ''}</div>`;
  shell(`
    <div class="section-head"><div><div class="label">Make it yours</div><h2 class="h">Settings</h2></div></div>
    <div class="split">
      <div class="grid" style="align-content:start">

        <div class="card" id="setup">
          <div class="label">Setup checklist</div>
          <h3 class="h" style="margin-top:6px">Connect your accounts</h3>

          <div class="check ${s.keys.gemini ? 'done' : ''}">${tick(s.keys.gemini)}<div class="grow">
            <b>Gemini key</b> <span class="small muted">· scores leads, writes pitches, runs AI web search</span>
            <details ${s.keys.gemini ? '' : 'open'}><summary class="small linkbtn">How</summary><ol>
              <li>Open <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> and sign in.</li>
              <li>Click <b>Create API key</b>, copy it and paste it below. The free tier is plenty.</li></ol></details>
            <div class="row mt"><input type="password" id="kGemini" placeholder="${s.keys.gemini ? 'Saved · paste to replace' : 'Paste Gemini key'}" style="flex:1" /><button class="btn sm" data-key="gemini">Save</button></div>
          </div></div>

          <div class="check ${s.keys.places ? 'done' : ''}">${tick(s.keys.places)}<div class="grow">
            <b>Google Maps key</b> <span class="small muted">· optional, the free map works without it</span>
            <details ${s.keys.places ? '' : 'open'}><summary class="small linkbtn">How</summary><ol>
              <li>Go to <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud</a> and create a project called <b>Client Radar</b>.</li>
              <li>Turn on <a href="https://console.cloud.google.com/apis/library/places.googleapis.com" target="_blank" rel="noopener">Places API (New)</a> and <a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noopener">Gmail API</a> for that project.</li>
              <li>Maps needs a billing account with a card on it. Normal use stays inside Google's free monthly allowance. Set a small <a href="https://console.cloud.google.com/billing/budgets" target="_blank" rel="noopener">budget alert</a> so nothing surprises you.</li>
              <li>In <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Credentials</a>, click <b>Create credentials > API key</b>, restrict it to Places API (New), copy it here.</li></ol></details>
            <div class="row mt"><input type="password" id="kPlaces" placeholder="${s.keys.places ? 'Saved · paste to replace' : 'Paste Maps API key'}" style="flex:1" /><button class="btn sm" data-key="places">Save</button></div>
          </div></div>

          <div class="check ${s.gmail.connected ? 'done' : ''}">${tick(s.gmail.connected)}<div class="grow">
            <b>Gmail</b> <span class="small muted">· ${s.gmail.connected ? 'sending as ' + esc(s.gmail.email) : 'sends your emails and spots replies'}</span>
            <details ${s.gmail.connected ? '' : 'open'}><summary class="small linkbtn">How</summary><ol>
              <li>Same Google Cloud project. Open <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noopener">Google Auth Platform</a>, click <b>Get started</b>. App name <b>Client Radar</b>, your email, audience <b>External</b>.</li>
              <li>Under <b>Audience</b>, click <b>Publish app</b>. If you leave it in Testing, Google logs Gmail out every 7 days.</li>
              <li>Under <b>Clients</b>, create an OAuth client, type <b>Web application</b>. Add this redirect URI:<br><code>${esc(s.redirectUri)}</code> <button class="linkbtn" data-copy="${esc(s.redirectUri)}">copy</button></li>
              <li>Paste the Client ID and secret below, save, then hit <b>Connect Gmail</b>. Google will warn the app isn't verified. It's yours, so click <b>Advanced > Go to Client Radar</b>.</li></ol></details>
            <div class="grid g2 mt"><input type="text" id="kGid" placeholder="${s.keys.googleClientId ? 'Client ID saved' : 'OAuth Client ID'}" /><input type="password" id="kGsec" placeholder="${s.keys.googleClientSecret ? 'Secret saved' : 'Client secret'}" /></div>
            <div class="row mt"><button class="btn sm" id="saveG">Save</button>
              ${s.keys.googleClientId && s.keys.googleClientSecret ? `<a class="btn sm pink" href="/api/google/auth">${s.gmail.connected ? 'Reconnect Gmail' : s.gmail.needsReconnect ? 'Reconnect Gmail' : 'Connect Gmail'}</a>` : ''}
              ${s.gmail.connected ? `<button class="btn sm light" id="discG">Disconnect</button>` : ''}</div>
          </div></div>

          <div class="check ${s.instagram.connected ? 'done' : ''}">${tick(s.instagram.connected)}<div class="grow">
            <b>Instagram</b> <span class="small muted">· ${s.instagram.connected ? '@' + esc(s.instagram.username) : 'pulls comments, DMs and story replies'}</span>
            <details ${s.instagram.connected ? '' : 'open'}><summary class="small linkbtn">How (one time)</summary><ol>
              <li>Go to <a href="https://developers.facebook.com/apps/creation/" target="_blank" rel="noopener">Meta for Developers</a>, create an app, pick the use case <b>Manage messaging and content on Instagram</b> and connect your business portfolio.</li>
              <li>Open <b>Use cases > Customize > API setup with Unified login</b>. Create a configuration and register this redirect URL:<br><code>${esc(s.igRedirectUri)}</code> <button class="linkbtn" data-copy="${esc(s.igRedirectUri)}">copy</button></li>
              <li>Copy the <b>Configuration ID</b> from that screen, plus the <b>App ID</b> and <b>App secret</b> from <b>App settings > Basic</b>. Paste all three below and save.</li>
              <li>Add your Instagram account as an <b>Instagram Tester</b> under App roles and accept the invite on Instagram.</li>
              <li>Hit <b>Connect Instagram</b>, log in on Meta's own screen and pick your Instagram account. Your password never touches this app.</li></ol></details>
            <div class="grid g2 mt"><input type="text" id="kIgId" placeholder="${s.keys.igAppId ? 'App ID saved' : 'Meta App ID'}" /><input type="password" id="kIgSec" placeholder="${s.keys.igAppSecret ? 'Secret saved' : 'Meta App secret'}" /></div>
            <div class="mt"><input type="text" id="kIgCfg" placeholder="${s.keys.igConfigId ? 'Configuration ID saved' : 'Configuration ID'}" /></div>
            <div class="row mt"><button class="btn sm" id="saveIgApp">Save</button>
              ${s.keys.igAppId && s.keys.igAppSecret && s.keys.igConfigId ? `<a class="btn sm pink" href="/api/instagram/auth">${s.instagram.connected ? 'Reconnect Instagram' : 'Connect Instagram'}</a>` : ''}
              ${s.instagram.connected ? `<button class="btn sm light" id="discIg">Disconnect</button>` : ''}</div>
            <details class="mt"><summary class="small linkbtn">Or paste an access token instead</summary>
              <div class="row mt"><input type="password" id="kIg" placeholder="${s.instagram.connected ? 'Connected · paste to replace' : 'Paste Instagram token'}" style="flex:1" /><button class="btn sm" id="saveIg">Connect</button></div>
            </details>
          </div></div>

          <div class="check ${s.cron.state?.lastRun ? 'done' : ''}">${tick(s.cron.state?.lastRun)}<div class="grow">
            <b>Autopilot schedule</b> <span class="small muted">· ${s.cron.state?.lastRun ? 'last ran ' + ago(s.cron.state.lastRun) : 'runs every hour from GitHub'}</span>
            <details ${s.cron.state?.lastRun ? '' : 'open'}><summary class="small linkbtn">How</summary><ol>
              <li>${s.cron.secretSet ? '✓ CRON_SECRET is set in Vercel.' : 'In Vercel, add an environment variable <b>CRON_SECRET</b> (any long random text) and redeploy.'}</li>
              <li>In your GitHub repo, go to <b>Settings > Secrets and variables > Actions</b> and add two secrets: <b>APP_URL</b> = <code>${esc(s.origin)}</code> and <b>CRON_SECRET</b> = the same text as in Vercel.</li>
              <li>Open the <b>Actions</b> tab, pick <b>Autopilot</b>, click <b>Run workflow</b> once to test.</li></ol></details>
            <div class="row mt"><button class="btn sm" id="runCron">Run autopilot now</button></div>
            ${s.cron.state?.lastResult ? `<details class="mt"><summary class="small linkbtn">Last run details</summary><pre class="code" style="white-space:pre-wrap;display:block;padding:10px">${esc(JSON.stringify(s.cron.state.lastResult, null, 1))}</pre></details>` : ''}
          </div></div>
        </div>

        <form class="card" id="profileForm">
          <div class="label">You</div>
          <h3 class="h" style="margin-top:6px">How the AI pitches you</h3>
          <div class="grid g2 mt">
            <label class="field"><span>Your name</span><input type="text" name="name" value="${esc(p.name)}" /></label>
            <label class="field"><span>Studio</span><input type="text" name="studio" value="${esc(p.studio)}" /></label>
          </div>
          <label class="field mt"><span>What you do</span><input type="text" name="services" value="${esc(p.services)}" /></label>
          <label class="field mt"><span>Portfolio link</span><input type="text" name="portfolio" value="${esc(p.portfolio)}" /></label>
          <div class="field mt"><span>Case studies the AI can point to</span>
            <div id="pieces" class="grid" style="gap:8px">${(p.pieces || []).map((x) => pieceRow(x)).join('')}</div>
            <button type="button" class="linkbtn small" id="addPiece" style="align-self:flex-start;margin-top:4px">+ Add case study</button>
            <span class="hint">Tags tell it when to use which (a bakery gets Bunhaus). Add Behance or site links so the email can link straight to it.</span></div>
          <label class="field mt"><span>Your voice</span><textarea name="voice" rows="5" placeholder="Paste 2 or 3 DMs or emails you wrote that got replies. The AI copies how you sound.">${esc(p.voice)}</textarea></label>
          <div class="grid g2 mt">
            <label class="field"><span>Email signature</span><textarea name="signature" rows="3">${esc(p.signature)}</textarea></label>
            <label class="field"><span>Opt out line (first email only)</span><textarea name="footer" rows="3">${esc(p.footer)}</textarea></label>
          </div>
          <button class="btn mt">Save profile</button>
        </form>
      </div>

      <div class="grid" style="align-content:start">
        <form class="card ink" id="sendForm">
          <div class="label" style="color:#999">Autopilot</div>
          <h3 class="h" style="margin-top:6px">Sending rules</h3>
          <label class="toggle mt"><input type="checkbox" name="autopilot" ${snd.autopilot ? 'checked' : ''} /><span class="sw"></span><span>Send to high scoring leads on its own</span></label>
          <p class="small" style="color:#aaa;margin:8px 0 0">Off means you review and queue every lead yourself. On means leads that score at or above your bar and have an email get queued automatically.</p>
          <div class="grid g2 mt">
            <label class="field"><span style="color:#aaa">Min score for autopilot</span><input type="number" name="autopilotMinScore" min="0" max="100" value="${snd.autopilotMinScore}" /></label>
            <label class="field"><span style="color:#aaa">Max emails per day</span><input type="number" name="dailyCap" min="1" max="150" value="${snd.dailyCap}" /></label>
            <label class="field"><span style="color:#aaa">Send from (hour)</span><input type="number" name="windowStart" min="0" max="23" value="${snd.windowStart}" /></label>
            <label class="field"><span style="color:#aaa">Until (hour)</span><input type="number" name="windowEnd" min="1" max="24" value="${snd.windowEnd}" /></label>
          </div>
          <label class="field mt"><span style="color:#aaa">In this time zone (your prospects')</span><select name="timezone" style="background:#1a1a1a;color:#fff">${[...new Set([snd.timezone, ...TZS])].map((t) => `<option ${t === snd.timezone ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
          <div class="grid g2 mt">
            <label class="field"><span style="color:#aaa">Follow up 1 after (days)</span><input type="number" name="f1" min="1" max="30" value="${(snd.followupDays || [3, 5])[0]}" /></label>
            <label class="field"><span style="color:#aaa">Follow up 2 after (days)</span><input type="number" name="f2" min="1" max="30" value="${(snd.followupDays || [3, 5])[1]}" /></label>
          </div>
          <p class="small" style="color:#aaa">Keep it under about 40 a day on a normal Gmail so it stays out of spam. Follow ups stop the moment someone replies.</p>
          <button class="btn pink mt">Save rules</button>
        </form>

        <form class="card" id="discForm">
          <div class="label">Discovery</div>
          <label class="toggle mt"><input type="checkbox" name="autoDaily" ${disc.autoDaily ? 'checked' : ''} /><span class="sw"></span><span>Rerun saved searches once a day</span></label>
          <label class="field mt"><span>Gemini model</span><input type="text" name="aiModel" list="models" value="${esc(disc.aiModel)}" />
            <datalist id="models"><option>gemini-3.5-flash-lite</option><option>gemini-3.5-flash</option></datalist>
            <span class="hint">If Google retires a model, the app switches to the one Google recommends on its own.</span></label>
          <button class="btn mt">Save</button>
        </form>

        <div class="card">
          <div class="label">Do not contact</div>
          <p class="small muted" style="margin:4px 0 10px">Emails or domains that should never get anything. Anyone who replies "no" goes here.</p>
          <div class="row"><input type="text" id="blockIn" placeholder="email or domain.com" style="flex:1" /><button class="btn sm" id="blockAdd">Add</button></div>
          <div class="list mt" id="blockList"></div>
        </div>
      </div>
    </div>`);

  // keys
  $$('[data-key]').forEach((b) => b.onclick = async () => {
    const k = b.dataset.key;
    const v = $(k === 'gemini' ? '#kGemini' : '#kPlaces').value.trim();
    if (!v) return toast('Paste the key first', 'err');
    await api('settings', { method: 'POST', body: { keys: { [k]: v } } });
    toast('Key saved ✓', 'ok'); viewSettings();
  });
  $('#saveG').onclick = async () => {
    const keys = { googleClientId: $('#kGid').value.trim(), googleClientSecret: $('#kGsec').value.trim() };
    if (!keys.googleClientId && !keys.googleClientSecret) return toast('Paste the client ID and secret', 'err');
    await api('settings', { method: 'POST', body: { keys } });
    toast('Saved ✓ Now hit Connect Gmail', 'ok'); viewSettings();
  };
  const dg = $('#discG'); if (dg) dg.onclick = async () => { if (confirm('Disconnect Gmail? Sending stops.')) { await api('google/disconnect', { method: 'POST' }); viewSettings(); } };
  $('#saveIg').onclick = async (e) => {
    const token = $('#kIg').value.trim();
    if (!token) return toast('Paste the token first', 'err');
    busy(e.target, true, 'Checking');
    try { const r = await api('instagram/connect', { method: 'POST', body: { token } }); toast(`Connected @${r.username} ✓`, 'ok'); viewSettings(); }
    catch (err) { toast(err.message, 'err'); busy(e.target, false); }
  };
  $('#saveIgApp').onclick = async () => {
    const keys = { igAppId: $('#kIgId').value.trim(), igAppSecret: $('#kIgSec').value.trim(), igConfigId: $('#kIgCfg').value.trim() };
    if (!keys.igAppId && !keys.igAppSecret && !keys.igConfigId) return toast('Paste the app ID, secret and configuration ID', 'err');
    await api('settings', { method: 'POST', body: { keys } });
    toast('Saved ✓ Now hit Connect Instagram', 'ok'); viewSettings();
  };
  const di = $('#discIg'); if (di) di.onclick = async () => { if (confirm('Disconnect Instagram?')) { await api('instagram/disconnect', { method: 'POST' }); viewSettings(); } };
  $('#runCron').onclick = async (e) => {
    busy(e.target, true, 'Running');
    try { const r = await api('cron', { method: 'POST' }); toast(`Autopilot ran: ${r.processed || 0} scored, ${r.send?.sent || 0} sent`, 'ok'); viewSettings(); }
    catch (err) { toast(err.message, 'err'); busy(e.target, false); }
  };
  $$('[data-copy]').forEach((b) => b.onclick = async () => { await copy(b.dataset.copy); toast('Copied'); });

  // profile
  const piecesEl = $('#pieces');
  const wirePieces = () => $$('[data-rm]', piecesEl).forEach((b) => b.onclick = () => b.closest('.piece-row').remove());
  wirePieces();
  $('#addPiece').onclick = () => { piecesEl.insertAdjacentHTML('beforeend', pieceRow({})); wirePieces(); };
  $('#profileForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const pieces = $$('.piece-row', piecesEl).map((r) => ({ title: $('[data-f=title]', r).value.trim(), url: $('[data-f=url]', r).value.trim(), tags: $('[data-f=tags]', r).value.trim() })).filter((x) => x.title);
    await api('settings', { method: 'POST', body: { profile: { name: fd.name, studio: fd.studio, services: fd.services, portfolio: fd.portfolio, voice: fd.voice, signature: fd.signature, footer: fd.footer, pieces } } });
    toast('Profile saved ✓', 'ok');
  };
  $('#sendForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const sending = {
      autopilot: f.autopilot.checked, autopilotMinScore: +f.autopilotMinScore.value, dailyCap: +f.dailyCap.value,
      windowStart: +f.windowStart.value, windowEnd: +f.windowEnd.value, timezone: f.timezone.value, followupDays: [+f.f1.value, +f.f2.value],
    };
    if (sending.windowEnd <= sending.windowStart) return toast('The window has to end after it starts', 'err');
    await api('settings', { method: 'POST', body: { sending } });
    await refreshStats();
    toast('Rules saved ✓', 'ok');
    viewSettings();
  };
  $('#discForm').onsubmit = async (e) => {
    e.preventDefault();
    await api('settings', { method: 'POST', body: { discovery: { autoDaily: e.target.autoDaily.checked, aiModel: e.target.aiModel.value.trim() || 'gemini-3.5-flash-lite' } } });
    toast('Saved ✓', 'ok');
  };
  // blocklist
  const loadBlock = async () => {
    const rows = await api('blocklist');
    $('#blockList').innerHTML = rows.length ? rows.map((r) => `<div class="li"><div class="grow t">${esc(r.value)}</div><button class="btn xs light" data-unblock="${esc(r.value)}">Remove</button></div>`).join('') : '<div class="small muted">Empty</div>';
    $$('[data-unblock]').forEach((b) => b.onclick = async () => { await api('blocklist/' + encodeURIComponent(b.dataset.unblock), { method: 'DELETE' }); loadBlock(); });
  };
  loadBlock();
  $('#blockAdd').onclick = async () => {
    const v = $('#blockIn').value.trim(); if (!v) return;
    await api('blocklist', { method: 'POST', body: { value: v } }); $('#blockIn').value = ''; loadBlock();
  };
}
function pieceRow(x) {
  return `<div class="piece-row">
    <input type="text" data-f="title" placeholder="Project name" value="${esc(x.title || '')}" />
    <input type="text" class="pr-url" data-f="url" placeholder="Link" value="${esc(x.url || '')}" />
    <input type="text" class="pr-tags" data-f="tags" placeholder="fits: cafe, bakery" value="${esc(x.tags || '')}" />
    <button type="button" class="btn xs light" data-rm>✕</button>
  </div>`;
}

// ---------------- boot ----------------
(async function boot() {
  let me = {};
  try { me = await (await fetch('/api/me')).json(); } catch {}
  if (!me.authed) return renderLogin();
  try { S.settings = await api('settings'); } catch {}
  render();
})();
