import { getKey, getSetting, patchSetting, log, httpError } from './db.js';
import { fetchJson, BASES, sleep } from './http.js';

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const SEARCH_BILLING_MSG = "AI web search and Hiring posts use Google Search, and Google only allows that on Gemini keys with billing turned on. Your key's free AI still works, so Free map, scoring and pitch writing are fine. To unlock these two, turn on billing for the key's project in Google AI Studio.";
// Models to try for Google Search grounding, in order, when one is out of free search quota.
const SEARCH_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.1-flash-lite'];

// Call Gemini. If `search` is true, Google Search grounding is turned on.
// Returns { text, sources }.
export async function gemini(prompt, { search = false, json = false, temperature = 0.7 } = {}) {
  const key = await getKey('gemini');
  if (!key) throw httpError(400, 'Add your Gemini API key in Settings first.');
  const disc = await getSetting('discovery');
  const aiModel = disc.aiModel;
  let model = (search && disc.searchModel) || aiModel || DEFAULT_MODEL;
  const fallbacks = search ? SEARCH_MODELS.filter((m) => m !== model) : [];
  if (search && disc.searchBlockedUntil && disc.searchBlockedUntil > Date.now()) throw httpError(402, SEARCH_BILLING_MSG);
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
      if (search && model !== disc.searchModel && model !== aiModel) await patchSetting('discovery', { searchModel: model });
      const cand = data.candidates?.[0];
      const text = (cand?.content?.parts || []).map((p) => p.text || '').join('');
      const sources = (cand?.groundingMetadata?.groundingChunks || [])
        .map((c) => c.web && { title: c.web.title, url: c.web.uri })
        .filter(Boolean);
      return { text, sources };
    } catch (e) {
      lastErr = e;
      // Google retires models over time. Its error names the replacement, so switch to it and remember it.
      const isConfigured = model === (aiModel || DEFAULT_MODEL);
      const next = isConfigured && (e.status === 404 || e.status === 400) && /no longer available|not found|deprecated|retired/i.test(e.message)
        ? ([...e.message.matchAll(/models\/(gemini-[a-z0-9.\-]*[a-z0-9])/gi)].map((m) => m[1]).find((m) => m !== model)
          || (model !== DEFAULT_MODEL ? DEFAULT_MODEL : null))
        : null;
      if (next && next !== model) {
        await log(null, 'ai', `Gemini model ${model} retired, switched to ${next}`);
        model = next;
        await patchSetting('discovery', { aiModel: next });
        continue;
      }
      if (e.status === 429 && search && fallbacks.length) {
        // Web search quota is per model family, so another model often still has room.
        model = fallbacks.shift();
        attempt--;
        continue;
      }
      if ((e.status === 404 || e.status === 400) && search && fallbacks.length && !isConfigured) {
        model = fallbacks.shift();
        attempt--;
        continue;
      }
      if (e.status === 429) {
        const q = quotaInfo(e);
        // Only a short per-minute wait is worth retrying inside one request.
        if (q.kind === 'minute' && q.retrySec <= 20 && attempt < 2) { await sleep((q.retrySec + 1) * 1000); continue; }
        break;
      }
      if (e.status === 503) { await sleep(4000 * (attempt + 1)); continue; }
      break;
    }
  }
  if (lastErr?.status === 429 && search && /plan and billing/i.test(lastErr.message)) {
    // Every model refused Google Search: this key has no free search. Stop retrying for a day.
    await patchSetting('discovery', { searchBlockedUntil: Date.now() + 24 * 3600e3, searchModel: null });
    await log(null, 'ai', 'Google Search grounding needs billing on this Gemini key. AI web search and Hiring posts paused for 24h.');
    throw httpError(402, SEARCH_BILLING_MSG);
  }
  if (lastErr?.status === 429) {
    const q = quotaInfo(lastErr);
    await log(null, 'ai', `Gemini limit (${model}${search ? ', web search' : ''}): ${q.id || 'unknown'} ${q.limit ?? ''} | ${String(lastErr.message).slice(0, 400)}`);
    throw httpError(429, quotaMessage(q, model, search));
  }
  throw httpError(502, 'Gemini error: ' + lastErr?.message);
}

// Read Google's quota error: which limit was hit and how long to wait.
export function quotaInfo(e) {
  const err = e?.data?.error || {};
  const details = err.details || [];
  const v = details.flatMap((d) => d.violations || [])[0] || {};
  const retry = details.find((d) => d.retryDelay)?.retryDelay || '';
  const id = v.quotaId || v.quotaMetric || '';
  const limitMatch = String(err.message || e?.message || '').match(/limit:\s*(\d+)/i);
  const limit = v.quotaValue != null ? Number(v.quotaValue) : limitMatch ? Number(limitMatch[1]) : null;
  const kind = /day/i.test(id) ? 'day' : /minute/i.test(id) ? 'minute' : /search|ground/i.test(id) ? 'search' : 'unknown';
  return { id, kind, limit, retrySec: parseInt(retry, 10) || 30, search: /search|ground/i.test(id + ' ' + (err.message || '')) };
}

function quotaMessage(q, model, search) {
  if (q.limit === 0) {
    return search
      ? `Google gives this key no free web search on ${model}. AI web search and Hiring posts need billing on the key's Google project. Free map, scoring and pitches still work.`
      : `Google gives this key no free use of ${model}. Pick another model in Settings > Discovery, or check the key in AI Studio.`;
  }
  if (q.kind === 'day') {
    return `Today's free Gemini allowance${search ? ' for web search' : ''} is used up (${q.limit ?? '?'} a day on ${model}). It resets around 1:30 pm IST. Free map searches still work, and leads get scored once it resets.`;
  }
  if (q.kind === 'minute') return `Gemini's per-minute free limit hit. Try again in about ${q.retrySec} seconds.`;
  return `Gemini free limit hit (${q.id || 'unknown limit'}). Try again in a few minutes.`;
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
