import { getKey, httpError } from './db.js';
import { fetchJson, BASES } from './http.js';

const FIELDS = [
  'places.id', 'places.displayName', 'places.formattedAddress', 'places.websiteUri',
  'places.nationalPhoneNumber', 'places.internationalPhoneNumber', 'places.rating', 'places.userRatingCount',
  'places.googleMapsUri', 'places.primaryTypeDisplayName', 'places.businessStatus', 'places.addressComponents',
  'nextPageToken',
].join(',');

// Google Places API (New) text search. Up to 20 results per page, 3 pages max.
export async function placesSearch(query, { pages = 1, minRating, maxReviews } = {}) {
  const key = await getKey('places');
  if (!key) throw httpError(400, 'Add your Google Maps (Places) API key in Settings first.');
  const out = [];
  let pageToken;
  for (let i = 0; i < Math.min(pages, 3); i++) {
    const body = { textQuery: query, pageSize: 20 };
    if (pageToken) body.pageToken = pageToken;
    let data;
    try {
      data = await fetchJson(`${BASES.places()}/v1/places:searchText`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': FIELDS },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw httpError(502, 'Google Maps search failed: ' + e.message);
    }
    for (const p of data.places || []) {
      if (p.businessStatus && p.businessStatus !== 'OPERATIONAL') continue;
      if (minRating && p.rating && p.rating < minRating) continue;
      if (maxReviews && p.userRatingCount > maxReviews) continue;
      const comp = p.addressComponents || [];
      const city = (comp.find((c) => c.types?.includes('locality')) || comp.find((c) => c.types?.includes('postal_town')) || {}).longText || '';
      out.push({
        source: 'maps',
        source_ref: p.id,
        name: p.displayName?.text || '',
        category: p.primaryTypeDisplayName?.text || '',
        address: p.formattedAddress || '',
        city,
        website: p.websiteUri || '',
        phone: p.internationalPhoneNumber || p.nationalPhoneNumber || '',
        rating: p.rating ?? null,
        reviews: p.userRatingCount ?? null,
        maps_url: p.googleMapsUri || '',
      });
    }
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}
