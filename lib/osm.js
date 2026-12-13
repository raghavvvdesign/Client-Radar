// Free lead source: OpenStreetMap. No key, no card.
// Uses Nominatim (OpenStreetMap's search) with extra tags for website, email and socials.
import { httpError } from './db.js';
import { fetchWithTimeout, BASES } from './http.js';

const UA = 'ClientRadar/1.0 (private lead finder; https://raghavvv.design)';

// Category -> search phrases Nominatim understands ("cafe in Austin").
export const OSM_CATEGORIES = {
  cafe: { label: 'Café / coffee shop', phrases: ['cafe', 'coffee shop'] },
  bakery: { label: 'Bakery / pastry', phrases: ['bakery', 'pastry shop', 'confectionery'] },
  bar: { label: 'Bar / pub / cocktail bar', phrases: ['bar', 'pub'] },
  restaurant: { label: 'Restaurant', phrases: ['restaurant'] },
  fastfood: { label: 'Fast food / takeaway', phrases: ['fast food'] },
  tea: { label: 'Tea / matcha', phrases: ['tea shop', 'bubble tea', 'matcha'] },
  dessert: { label: 'Ice cream / desserts', phrases: ['ice cream', 'chocolate shop', 'dessert'] },
  brewery: { label: 'Brewery / winery / distillery', phrases: ['brewery', 'winery', 'wine shop'] },
  deli: { label: 'Deli / specialty food shop', phrases: ['deli', 'cheese shop', 'butcher', 'greengrocer'] },
  beauty: { label: 'Salon / barber / beauty', phrases: ['hairdresser', 'beauty salon', 'barber'] },
  fashion: { label: 'Clothing / boutique', phrases: ['clothes shop', 'boutique', 'shoe shop', 'jewelry shop'] },
  florist: { label: 'Florist / plants', phrases: ['florist', 'garden centre'] },
  fitness: { label: 'Gym / yoga / studio', phrases: ['gym', 'fitness centre', 'yoga'] },
  hotel: { label: 'Hotel / B&B', phrases: ['hotel', 'guest house'] },
  health: { label: 'Dentist / clinic', phrases: ['dentist', 'clinic', 'veterinary'] },
  shop: { label: 'Gift / home / book shop', phrases: ['gift shop', 'book shop', 'interior decoration shop', 'art shop'] },
};

async function getJson(url, opts = {}, ms = 25000) {
  const r = await fetchWithTimeout(url, { ...opts, headers: { 'user-agent': UA, accept: 'application/json', ...(opts.headers || {}) } }, ms);
  const text = await r.text();
  if (!r.ok) {
    const e = new Error(`${r.status} ${text.slice(0, 200)}`);
    e.status = r.status;
    throw e;
  }
  return JSON.parse(text);
}

export async function geocode(place) {
  const q = new URLSearchParams({ q: place, format: 'json', limit: '1', addressdetails: '0' });
  let res;
  try {
    res = await getJson(`${BASES.nominatim()}/search?${q}`, {}, 12000);
  } catch (e) {
    throw httpError(502, "Couldn't look up that place on OpenStreetMap right now. Try again in a minute.");
  }
  if (!res.length) throw httpError(400, `OpenStreetMap couldn't find "${place}". Try a city name like "Austin, TX".`);
  const r = res[0];
  return { lat: +r.lat, lon: +r.lon, name: r.display_name, bbox: (r.boundingbox || []).map(Number) };
}

const pick = (t, ...keys) => { for (const k of keys) if (t[k]) return String(t[k]).split(';')[0].trim(); return ''; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function nominatimPage(params) {
  const q = new URLSearchParams({ format: 'jsonv2', extratags: '1', addressdetails: '1', limit: '40', ...params });
  return getJson(`${BASES.nominatim()}/search?${q}`, {}, 15000);
}

// Nominatim asks for at most 1 request a second, so this is paced and capped.
export async function osmSearch({ category = 'cafe', location, radiusKm, requireContact = true, nameContains = '', limit = 40 }) {
  const cat = OSM_CATEGORIES[category];
  if (!cat) throw httpError(400, 'Pick a business type.');
  if (!location) throw httpError(400, 'Add a city or area.');
  let box = null;
  if (radiusKm) {
    const place = await geocode(location);
    const d = Math.min(Math.max(+radiusKm, 1), 40) / 111;
    const dl = d / Math.max(0.2, Math.cos((place.lat * Math.PI) / 180));
    box = { viewbox: `${place.lon - dl},${place.lat + d},${place.lon + dl},${place.lat - d}`, bounded: '1' };
    await sleep(1100);
  }
  const raw = [];
  let calls = 0, failures = 0;
  for (const phrase of cat.phrases.slice(0, 4)) {
    const seenIds = [];
    for (let page = 0; page < 2 && calls < 7; page++) {
      if (calls) await sleep(1100);
      calls++;
      let res;
      try {
        res = await nominatimPage({
          q: box ? phrase : `${phrase} in ${location}`,
          ...(box || {}),
          ...(seenIds.length ? { exclude_place_ids: seenIds.join(',') } : {}),
        });
      } catch { failures++; break; }
      raw.push(...res);
      seenIds.push(...res.map((x) => x.place_id));
      if (res.length < 40) break;
    }
  }
  if (!raw.length && failures) throw httpError(502, 'OpenStreetMap search is busy right now. Try again in a minute.');
  if (!raw.length) throw httpError(400, `Nothing found for that on OpenStreetMap. Try a bigger city, or another business type.`);

  const seen = new Set();
  const out = [];
  const needle = String(nameContains || '').toLowerCase();
  for (const el of raw) {
    const t = el.extratags || {};
    const a = el.address || {};
    const name = el.name || t.name;
    if (!name) continue;
    if (['boundary', 'place', 'highway', 'landuse'].includes(el.category)) continue;
    if (needle && !name.toLowerCase().includes(needle)) continue;
    // Chains carry a brand tag in OSM. Skip them, independents are the clients.
    if (t.brand || t['brand:wikidata'] || /starbucks|mcdonald|subway|costa|dunkin|tim hortons|domino|pizza hut|kfc|burger king/i.test(name)) continue;
    const website = pick(t, 'website', 'contact:website', 'url');
    const instagram = pick(t, 'contact:instagram', 'instagram');
    const email = pick(t, 'email', 'contact:email');
    const facebook = pick(t, 'contact:facebook', 'facebook');
    if (requireContact && !website && !instagram && !email && !facebook) continue;
    const key = `${el.osm_type}/${el.osm_id}`;
    const key2 = (name + '|' + (a.road || '')).toLowerCase();
    if (seen.has(key) || seen.has(key2)) continue;
    seen.add(key); seen.add(key2);
    const city = a.city || a.town || a.village || a.suburb || location.split(',')[0].trim();
    out.push({
      source: 'osm',
      source_ref: key,
      name,
      category: cat.label.split(' / ')[0] + (t.cuisine ? ` · ${t.cuisine.replace(/_/g, ' ').replace(/;/g, ', ')}` : ''),
      city,
      address: [[a.house_number, a.road].filter(Boolean).join(' '), city, a.postcode].filter(Boolean).join(', '),
      website,
      email,
      instagram,
      facebook,
      phone: pick(t, 'phone', 'contact:phone'),
      maps_url: `https://www.openstreetmap.org/${el.osm_type}/${el.osm_id}`,
    });
  }
  const rank = (x) => (x.email ? 4 : 0) + (x.website ? 2 : 0) + (x.instagram ? 1 : 0);
  out.sort((a, b) => rank(b) - rank(a));
  return { items: out.slice(0, Math.min(+limit || 40, 80)), total: out.length };
}
