import { getKey, getSetting, httpError } from './db.js';
import { fetchJson, BASES, sleep } from './http.js';

// Call Gemini. If `search` is true, Google Search grounding is turned on.
// Returns { text, sources }.
export async function gemini(prompt, { search = false, json = false, temperature = 0.7 } = {}) {
  const key = await getKey('gemini');
  if (!key) throw httpError(400, 'Add your Gemini API key in Settings first.');
  const { aiModel } = await getSetting('discovery');
  const model = aiModel || 'gemini-2.5-flash';
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature },
  };
  if (search) body.tools = [{ google_search: {} }];
  else if (json) body.generationConfig.responseMimeType = 'application/json';

  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const data = await fetchJson(
        `${BASES.gemini()}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) },
        55000,
      );
      const cand = data.candidates?.[0];
      const text = (cand?.content?.parts || []).map((p) => p.text || '').join('');
      const sources = (cand?.groundingMetadata?.groundingChunks || [])
        .map((c) => c.web && { title: c.web.title, url: c.web.uri })
        .filter(Boolean);
      return { text, sources };
    } catch (e) {
      lastErr = e;
      if (e.status === 429 || e.status === 503) {
        await sleep(4000 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  if (lastErr?.status === 429) throw httpError(429, 'Gemini free limit hit for now. Give it a minute and try again (or switch the model in Settings).');
  throw httpError(502, 'Gemini error: ' + lastErr?.message);
}

// Pull the first JSON array/object out of a model reply (handles ```json fences and chatter).
export function parseJsonLoose(text) {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const src = fenced ? fenced[1] : text;
  try { return JSON.parse(src); } catch {}
  const start = src.search(/[\[{]/);
  if (start < 0) return null;
  const open = src[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(src.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}
