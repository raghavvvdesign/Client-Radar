// Free lead source: OpenStreetMap. No key, no card.
// Nominatim turns the place name into coordinates, Overpass finds businesses around it.
import { httpError } from './db.js';
import { fetchWithTimeout, BASES } from './http.js';

const UA = 'ClientRadar/1.0 (private lead finder; https://raghavvv.design)';

// Category -> Overpass tag filters. Each entry is a list of [key, value-regex].
export const OSM_CATEGORIES = {
  cafe: { label: 'Café / coffee shop', tags: [['amenity', '^cafe$'], ['shop', '^coffee$']] },
  bakery: { label: 'Bakery / pastry', tags: [['shop', '^(bakery|pastry|confectionery)$']] },
  bar: { label: 'Bar / pub / cocktail bar', tags: [['amenity', '^(bar|pub|biergarten)$']] },
  restaurant: { label: 'Restaurant', tags: [['amenity', '^restaurant$']] },
  fastfood: { label: 'Fast food / takeaway', tags: [['amenity', '^fast_food$']] },
  tea: { label: 'Tea / matcha', tags: [['shop', '^tea$'], ['cuisine', 'tea|bubble_tea|matcha']] },
  dessert: { label: 'Ice cream / desserts', tags: [['amenity', '^ice_cream$'], ['shop', '^(ice_cream|chocolate)$']] },
  brewery: { label: 'Brewery / winery / distillery', tags: [['craft', '^(brewery|winery|distillery)$'], ['shop', '^(wine|alcohol)$']] },
  deli: { label: 'Deli / specialty food shop', tags: [['shop', '^(deli|cheese|butcher|greengrocer|organic|farm|spices)$']] },
  beauty: { label: 'Salon / barber / beauty', tags: [['shop', '^(hairdresser|beauty|cosmetics|perfumery)$']] },
  fashion: { label: 'Clothing / boutique', tags: [['shop', '^(clothes|boutique|shoes|jewelry|bag)$']] },
  florist: { label: 'Florist / plants', tags: [['shop', '^(florist|garden_centre)$']] },
  fitness: { label: 'Gym / yoga / studio', tags: [['leisure', '^(fitness_centre|sports_centre)$'], ['sport', 'yoga|pilates']] },
  hotel: { label: 'Hotel / B&B', tags: [['tourism', '^(hotel|guest_house|hostel|motel)$']] },
  health: { label: 'Dentist / clinic', tags: [['amenity', '^(dentist|clinic|doctors|veterinary)$']] },
  shop: { label: 'Gift / home / book shop', tags: [['shop', '^(gift|interior_decoration|houseware|books|stationery|art|craft)$']] },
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

function radiusFor(place, km) {
  if (km) return Math.min(Math.max(+km, 1), 40) * 1000;
  // A city-sized bounding box gets a wider circle than a neighbourhood.
  const [s, n, w, e] = place.bbox || [];
  if ([s, n, w, e].every(Number.isFinite)) {
    const span = Math.max(n - s, e - w) * 111; // rough km
    return Math.min(Math.max(span * 500, 3000), 15000);
  }
  return 8000;
}

const pick = (t, ...keys) => { for (const k of keys) if (t[k]) return String(t[k]).split(';')[0].trim(); return ''; };

export async function osmSearch({ category = 'cafe', location, radiusKm, requireContact = true, nameContains = '', limit = 40 }) {
  const cat = OSM_CATEGORIES[category];
  if (!cat) throw httpError(400, 'Pick a business type.');
  if (!location) throw httpError(400, 'Add a city or area.');
  const place = await geocode(location);
  const r = Math.round(radiusFor(place, radiusKm));
  const around = `(around:${r},${place.lat},${place.lon})`;
  const nameFilter = nameContains ? `["name"~"${String(nameContains).replace(/["\\]/g, '')}",i]` : '["name"]';
  const parts = cat.tags.map(([k, v]) => `nwr["${k}"~"${v}"]${nameFilter}${around};`).join('\n');
  const query = `[out:json][timeout:25];\n(\n${parts}\n);\nout center tags 400;`;

  let data, lastErr;
  for (const base of BASES.overpass()) {
    try {
      data = await getJson(`${base}/api/interpreter`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
      }, 30000);
      break;
    } catch (e) { lastErr = e; }
  }
  if (!data) throw httpError(502, 'OpenStreetMap is busy right now. Try again in a minute. (' + (lastErr?.message || '').slice(0, 80) + ')');

  const seen = new Set();
  const out = [];
  for (const el of data.elements || []) {
    const t = el.tags || {};
    if (!t.name) continue;
    // Chains carry a brand tag in OSM. Skip them, independents are the clients.
    if (t.brand || t['brand:wikidata'] || t.operator?.match(/starbucks|mcdonald|subway|costa|dunkin|tim hortons/i)) continue;
    const website = pick(t, 'website', 'contact:website', 'url');
    const instagram = pick(t, 'contact:instagram', 'instagram');
    const email = pick(t, 'email', 'contact:email');
    const facebook = pick(t, 'contact:facebook', 'facebook');
    if (requireContact && !website && !instagram && !email && !facebook) continue;
    const key = (t.name + '|' + (t['addr:street'] || '')).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
    out.push({
      source: 'osm',
      source_ref: `${el.type}/${el.id}`,
      name: t.name,
      category: cat.label.split(' / ')[0] + (t.cuisine ? ` · ${t.cuisine.replace(/_/g, ' ').replace(/;/g, ', ')}` : ''),
      city: t['addr:city'] || location.split(',')[0].trim(),
      address: [street, t['addr:city'], t['addr:postcode']].filter(Boolean).join(', '),
      website,
      email,
      instagram,
      facebook,
      phone: pick(t, 'phone', 'contact:phone'),
      maps_url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    });
  }
  // Most reachable first: email > website > instagram
  const rank = (x) => (x.email ? 4 : 0) + (x.website ? 2 : 0) + (x.instagram ? 1 : 0);
  out.sort((a, b) => rank(b) - rank(a));
  return { items: out.slice(0, Math.min(+limit || 40, 80)), total: out.length, radius: r, place: place.name };
}
