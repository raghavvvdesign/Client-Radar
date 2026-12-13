import { fetchWithTimeout } from './http.js';

const SOCIAL_HOSTS = /(^|\.)(instagram\.com|facebook\.com|fb\.com|linkedin\.com|twitter\.com|x\.com|tiktok\.com|linktr\.ee|youtube\.com|wa\.me|ubereats\.com|doordash\.com|grubhub\.com|yelp\.com|tripadvisor\.[a-z.]+|google\.[a-z.]+|goo\.gl|maps\.app\.goo\.gl|order\.online|toasttab\.com|square\.site)$/i;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

export function normalizeUrl(u) {
  if (!u) return '';
  let s = String(u).trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const url = new URL(s);
    return url.toString();
  } catch {
    return '';
  }
}

export function domainOf(u) {
  const n = normalizeUrl(u);
  if (!n) return null;
  try {
    const h = new URL(n).host.toLowerCase().replace(/^www\./, '');
    if (SOCIAL_HOSTS.test(h)) return null;
    return h;
  } catch {
    return null;
  }
}

export function handleFrom(u, host) {
  if (!u) return '';
  const s = String(u).trim();
  if (host === 'instagram' && /^@?[a-z0-9._]{2,30}$/i.test(s) && !s.includes('.com')) return s.replace(/^@/, '').toLowerCase();
  if (host === 'x' && /^@?[a-z0-9_]{1,15}$/i.test(s)) return s.replace(/^@/, '').toLowerCase();
  const re = {
    instagram: /instagram\.com\/([a-z0-9._]{2,30})/i,
    x: /(?:twitter|x)\.com\/([a-z0-9_]{1,15})/i,
  }[host];
  const m = re && s.match(re);
  if (!m) return '';
  const h = m[1].toLowerCase();
  if (['p', 'reel', 'reels', 'explore', 'stories', 'accounts', 'share', 'intent', 'home', 'tv', 'i'].includes(h)) return '';
  return h;
}

const BAD_EMAIL = /(\.(png|jpe?g|gif|webp|svg|css|js)$)|example\.|sentry|wixpress|domain\.com|email\.com|yourname|@2x|godaddy|squarespace\.com|shopify\.com|wordpress\.com|u00/i;

function extractEmails(html, domain) {
  const found = new Set();
  const mailto = html.matchAll(/mailto:([^"'?\s>]+)/gi);
  for (const m of mailto) found.add(decodeURIComponent(m[1]).toLowerCase());
  const text = html.replace(/<[^>]+>/g, ' ');
  for (const m of text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) found.add(m[0].toLowerCase());
  // [at] [dot] obfuscation
  for (const m of text.matchAll(/([a-z0-9._%+-]+)\s*[\[(]\s*at\s*[\])]\s*([a-z0-9-]+)\s*[\[(]\s*dot\s*[\])]\s*([a-z]{2,})/gi)) {
    found.add(`${m[1]}@${m[2]}.${m[3]}`.toLowerCase());
  }
  const list = [...found].filter((e) => !BAD_EMAIL.test(e) && e.length < 80);
  // prefer emails on the business's own domain, then hello/info style
  list.sort((a, b) => score(b) - score(a));
  function score(e) {
    let s = 0;
    if (domain && e.endsWith('@' + domain)) s += 10;
    if (/^(hello|hi|info|contact|team|owner|studio|office|admin|enquiries|inquiries)@/.test(e)) s += 3;
    if (/^(noreply|no-reply|privacy|legal|abuse|support|careers|jobs)@/.test(e)) s -= 8;
    return s;
  }
  return list.slice(0, 5);
}

function pick(html, re) {
  const m = html.match(re);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

async function getHtml(url) {
  try {
    const r = await fetchWithTimeout(url, { headers: { 'user-agent': UA, accept: 'text/html' }, redirect: 'follow' }, 8000);
    if (!r.ok) return null;
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('html')) return null;
    const text = await r.text();
    return { html: text.slice(0, 600000), finalUrl: r.url };
  } catch {
    return null;
  }
}

// Look at a business website and pull out contact details plus "why they might need a designer" signals.
export async function enrichWebsite(website) {
  const out = { emails: [], instagram: '', linkedin: '', x: '', facebook: '', notes: {} };
  const url = normalizeUrl(website);
  if (!url) {
    out.notes.signals = ['No website listed'];
    return out;
  }
  const domain = domainOf(url);
  if (!domain) {
    // website field is really a social profile
    out.instagram = handleFrom(url, 'instagram');
    out.notes.signals = ['Only a social profile, no real website'];
    return out;
  }
  const home = await getHtml(url);
  if (!home) {
    out.notes.signals = ["Website didn't load (broken or very slow)"];
    return out;
  }
  let html = home.html;
  const signals = [];
  out.notes.title = pick(html, /<title[^>]*>([^<]{0,200})/i);
  out.notes.description = pick(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{0,300})/i) ||
    pick(html, /<meta[^>]+content=["']([^"']{0,300})["'][^>]+name=["']description["']/i);
  const h1 = pick(html, /<h1[^>]*>([\s\S]{0,300}?)<\/h1>/i).replace(/<[^>]+>/g, '').trim();
  if (h1) out.notes.h1 = h1.slice(0, 160);

  const platform = /wix\.com|wixstatic/i.test(html) ? 'Wix'
    : /squarespace/i.test(html) ? 'Squarespace'
    : /cdn\.shopify|shopify/i.test(html) ? 'Shopify'
    : /wp-content|wordpress/i.test(html) ? 'WordPress'
    : /webflow/i.test(html) ? 'Webflow'
    : /framer/i.test(html) ? 'Framer'
    : /godaddy|websitebuilder/i.test(html) ? 'GoDaddy builder' : '';
  if (platform) out.notes.platform = platform;
  if (/GoDaddy|Wix/.test(platform)) signals.push(`Site built on ${platform}`);
  if (!/<meta[^>]+name=["']viewport/i.test(html)) signals.push('Site is not mobile friendly (no viewport tag)');
  if (!home.finalUrl.startsWith('https')) signals.push('Site has no HTTPS');
  const years = [...html.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)].map((m) => +m[1]).filter((y) => y > 1995 && y < 2100);
  if (years.length) {
    const y = Math.max(...years);
    out.notes.copyright = y;
    if (y <= new Date().getFullYear() - 3) signals.push(`Footer still says © ${y}`);
  }
  if (/coming soon|under construction|launching soon/i.test(html)) signals.push('Site says "coming soon"');
  if (/grand opening|now open|newly opened|opening soon|soft open/i.test(html)) signals.push('Mentions a new opening');

  const links = [...html.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1]);
  for (const l of links) {
    if (!out.instagram) out.instagram = handleFrom(l, 'instagram');
    if (!out.x) out.x = handleFrom(l, 'x');
    if (!out.linkedin && /linkedin\.com\/(company|in)\//i.test(l)) out.linkedin = l.split('?')[0];
    if (!out.facebook && /facebook\.com\/(?!sharer|share|dialog|plugins|tr)/i.test(l)) out.facebook = l.split('?')[0];
  }

  out.emails = extractEmails(html, domain);
  if (!out.emails.length) {
    const base = new URL(home.finalUrl);
    const contactLink = links.find((l) => /contact|about|reach|get-in-touch|enquir|inquir/i.test(l) && !/^mailto|^tel/i.test(l));
    const tries = [contactLink, '/contact', '/contact-us', '/about'].filter(Boolean);
    for (const t of tries.slice(0, 3)) {
      let u;
      try { u = new URL(t, base).toString(); } catch { continue; }
      if (domainOf(u) !== domain) continue;
      const page = await getHtml(u);
      if (page) {
        out.emails = extractEmails(page.html, domain);
        if (!out.instagram) {
          for (const m of page.html.matchAll(/href=["']([^"']+)["']/gi)) {
            out.instagram = handleFrom(m[1], 'instagram');
            if (out.instagram) break;
          }
        }
        if (out.emails.length) break;
      }
    }
  }
  if (!out.emails.length) signals.push('No email on the site (contact form or DMs only)');
  out.notes.signals = signals;
  // Keep a small text sample for the AI to reference something real.
  out.notes.sample = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&amp;|&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 700);
  return out;
}
