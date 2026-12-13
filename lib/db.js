import postgres from 'postgres';

// Strip query params (Supabase's Vercel integration adds ones like ?supa=... that Postgres rejects); SSL is set below.
const url = (process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || '').split('?')[0];

let _sql;
export function sql() {
  if (!url) throw httpError(500, 'Database not connected yet. Add Supabase from the Storage tab in Vercel, then redeploy.');
  if (!_sql) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    _sql = postgres(url, {
      max: 1,
      prepare: false, // works with Supabase / pgbouncer transaction pooler
      ssl: local ? false : 'require',
      idle_timeout: 20,
      connect_timeout: 15,
      onnotice: () => {},
    });
  }
  return _sql;
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

let ready;
export function ensureSchema() {
  if (!ready) ready = migrate().catch((e) => { ready = null; throw e; });
  return ready;
}

async function migrate() {
  const db = sql();
  await db.unsafe(`
    create table if not exists settings (
      key text primary key,
      value jsonb not null,
      updated_at timestamptz default now()
    );
    create table if not exists searches (
      id serial primary key,
      name text,
      source text not null,
      params jsonb not null default '{}',
      auto boolean default true,
      last_run timestamptz,
      last_count int default 0,
      created_at timestamptz default now()
    );
    create table if not exists leads (
      id serial primary key,
      source text,
      source_ref text,
      search_id int,
      domain text,
      name text,
      category text,
      city text,
      address text,
      website text,
      phone text,
      email text,
      emails jsonb default '[]',
      instagram text,
      linkedin text,
      x text,
      facebook text,
      maps_url text,
      rating real,
      reviews int,
      signal text,
      site_notes jsonb default '{}',
      processed boolean default false,
      score int,
      score_reason text,
      piece text,
      status text default 'new',
      pitch_subject text,
      pitch_email text,
      pitch_dm text,
      followups jsonb default '[]',
      notes text,
      contacted_via jsonb default '[]',
      created_at timestamptz default now(),
      updated_at timestamptz default now()
    );
    create unique index if not exists leads_source_ref on leads (source, source_ref);
    create unique index if not exists leads_domain on leads (domain) where domain is not null;
    create index if not exists leads_status on leads (status);
    create table if not exists outbox (
      id serial primary key,
      lead_id int references leads(id) on delete cascade,
      step int default 0,
      to_email text,
      subject text,
      body text,
      send_after timestamptz default now(),
      status text default 'scheduled',
      gmail_id text,
      thread_id text,
      message_id text,
      error text,
      sent_at timestamptz,
      created_at timestamptz default now()
    );
    create index if not exists outbox_due on outbox (status, send_after);
    create table if not exists warm (
      id text primary key,
      kind text,
      username text,
      text text,
      permalink text,
      context text,
      happened_at timestamptz,
      status text default 'new',
      lead_id int,
      created_at timestamptz default now()
    );
    create table if not exists activity (
      id serial primary key,
      lead_id int,
      kind text,
      detail text,
      created_at timestamptz default now()
    );
    create table if not exists blocklist (
      value text primary key,
      created_at timestamptz default now()
    );
  `);
  // Supabase exposes the public schema over its Data API. Row level security with no policies
  // locks that door; the app itself connects as the owner role and isn't affected.
  for (const t of ['settings', 'searches', 'leads', 'outbox', 'warm', 'activity', 'blocklist']) {
    try { await db.unsafe(`alter table ${t} enable row level security`); } catch {}
  }
}

const DEFAULTS = {
  profile: {
    name: 'Raghav',
    studio: 'raghavvv.design',
    services: 'brand identity, logo design, packaging, mascots, social media content',
    portfolio: 'https://raghavvv.design',
    pieces: [
      { title: 'Bunhaus (sourdough bakery)', url: '', tags: 'bakery, cafe, food, bread' },
      { title: 'AlVentuno (cafe and cocktail bar, Lecce)', url: '', tags: 'bar, cocktail, cafe, restaurant, hospitality' },
      { title: 'NŌMU (matcha brand, mascot + packaging)', url: '', tags: 'tea, beverage, packaging, mascot, dtc' },
      { title: 'NutriChef Bangkok (packaging)', url: '', tags: 'food, packaging, health, cpg' },
    ],
    voice: '',
    signature: 'Raghav\nraghavvv.design',
    footer: "If this isn't for you, just reply 'no' and I won't follow up.",
  },
  sending: {
    dailyCap: 30,
    windowStart: 9,
    windowEnd: 17,
    timezone: 'America/Chicago',
    followupDays: [3, 5],
    autopilot: false,
    autopilotMinScore: 75,
  },
  discovery: { autoDaily: true, aiModel: 'gemini-3.5-flash-lite' },
  keys: {},
  google: {},
  instagram: {},
  cronState: {},
};

export async function getSetting(key) {
  const rows = await sql()`select value from settings where key = ${key}`;
  const def = DEFAULTS[key];
  if (!rows.length) return structuredClone(def ?? {});
  const v = rows[0].value;
  if (def && !Array.isArray(def) && typeof def === 'object') return { ...structuredClone(def), ...v };
  return v;
}

export async function setSetting(key, value) {
  await sql()`insert into settings (key, value, updated_at) values (${key}, ${sql().json(value)}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
  return value;
}

export async function patchSetting(key, patch) {
  const cur = await getSetting(key);
  return setSetting(key, { ...cur, ...patch });
}

export async function log(leadId, kind, detail) {
  try {
    await sql()`insert into activity (lead_id, kind, detail) values (${leadId ?? null}, ${kind}, ${String(detail ?? '').slice(0, 1000)})`;
  } catch {}
}

export async function getKey(name) {
  const envMap = { gemini: 'GEMINI_API_KEY', places: 'GOOGLE_PLACES_API_KEY' };
  if (process.env[envMap[name]]) return process.env[envMap[name]];
  const keys = await getSetting('keys');
  return keys[name] || '';
}
