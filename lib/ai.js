import { gemini, parseJsonLoose } from './gemini.js';
import { cleanCopy } from './http.js';

const BANNED = `"elevate", "leverage", "synergy", "game-changer", "take your brand to the next level", "stand out from the crowd", "I hope this email finds you well", "I came across", "I stumbled upon", "reach out", "touch base", "in today's competitive landscape", "unlock", "seamless", "delve", "cutting-edge"`;

function profileBlock(p) {
  const pieces = (p.pieces || [])
    .filter((x) => x.title)
    .map((x) => `- ${x.title}${x.url ? ` (${x.url})` : ''}${x.tags ? ` [fits: ${x.tags}]` : ''}`)
    .join('\n');
  return `SENDER
Name: ${p.name}
Studio: ${p.studio}
Services: ${p.services}
Portfolio: ${p.portfolio}
Case studies to pick from:
${pieces || '- (none listed, just link the portfolio)'}
${p.voice ? `\nHow the sender actually writes (match this voice):\n${p.voice}\n` : ''}`;
}

function leadBlock(l) {
  const n = l.site_notes || {};
  return {
    id: l.id,
    name: l.name,
    category: l.category,
    city: l.city || l.address,
    website: l.website || null,
    instagram: l.instagram ? '@' + l.instagram : null,
    google_rating: l.rating ? `${l.rating} (${l.reviews} reviews)` : null,
    why_found: l.signal || null,
    site_title: n.title || null,
    site_description: n.description || null,
    site_headline: n.h1 || null,
    site_platform: n.platform || null,
    site_signals: n.signals || [],
    site_text_sample: n.sample ? n.sample.slice(0, 450) : null,
  };
}

// Score a batch of leads and write the outreach for each in one Gemini call (saves free-tier quota).
export async function scoreAndPitch(leads, profile) {
  const prompt = `You help a freelance designer find and pitch clients. For EACH business below:
1. Score 0 to 100 how good a prospect it is for the sender's services. High = clear need (new or upcoming opening, rebrand, outdated or DIY branding, weak or no website, growing small business) AND it's an independent business. Low = big chain, franchise, corporate, already has polished pro branding, or not a business at all.
2. Write the outreach.

${profileBlock(profile)}
WRITING RULES (strict)
- Sound like a real person typing, casual and warm, not salesy. Short sentences. Plain words.
- Never use em dashes or en dashes. Use commas or full stops.
- Never use these phrases: ${BANNED}.
- Open with something specific and TRUE about their business taken from the data given (their name, what they sell, a line from their site, their reviews, a signal). Never invent facts. If data is thin, keep the opener simple and honest.
- Mention the single most relevant case study by name (include its link if one is given, otherwise the portfolio link).
- One clear, low pressure question at the end (e.g. "Open to me sending over a couple of quick ideas?").
- email: 60 to 110 words, no greeting line like "Dear", start with "Hi" plus the business or owner name if known. No sign off, no signature (added automatically).
- subject: 2 to 6 words, lowercase is fine, human, no clickbait, no emojis.
- dm: Instagram DM version, under 300 characters, friendlier, no links.
- followup1: sent 3 days later in the same thread, 2 to 3 sentences, adds one small new idea or observation.
- followup2: final short check in, 1 to 2 sentences, easy out.

BUSINESSES (JSON)
${JSON.stringify(leads.map(leadBlock), null, 1)}

Reply with ONLY a JSON array, one object per business, same ids:
[{"id": 1, "score": 0, "reason": "one short line on why this score", "piece": "case study title you used", "subject": "", "email": "", "dm": "", "followup1": "", "followup2": ""}]`;

  const { text } = await gemini(prompt, { json: true, temperature: 0.8 });
  const arr = parseJsonLoose(text);
  if (!Array.isArray(arr)) throw new Error('AI reply could not be read. Try again.');
  return arr.map((r) => ({
    id: Number(r.id),
    score: Math.max(0, Math.min(100, parseInt(r.score, 10) || 0)),
    reason: cleanCopy(r.reason || ''),
    piece: r.piece || '',
    subject: cleanCopy(r.subject || ''),
    email: cleanCopy(r.email || ''),
    dm: cleanCopy(r.dm || ''),
    followups: [cleanCopy(r.followup1 || ''), cleanCopy(r.followup2 || '')].filter(Boolean),
  }));
}

// AI web search: real businesses with a reason to need a designer right now.
export async function webDiscover({ niche, location, count = 10, focus = '' }, profile) {
  const prompt = `Use Google Search to find ${count} real, currently operating independent ${niche} businesses in ${location} that would likely hire a freelance designer for: ${profile.services}.
Prioritise businesses that: ${focus || 'opened in the last 12 months or are about to open, are rebranding or expanding, are running a crowdfunding campaign, or have clearly outdated, DIY or inconsistent branding'}.
Skip chains, franchises and big companies. Only include businesses you actually found in search results, never make any up.
For each, find their website and Instagram handle if they exist, and a public contact email if one is listed.
Reply with ONLY a JSON array:
[{"name": "", "city": "", "website": "", "instagram": "", "email": "", "signal": "short reason they're a good prospect right now", "source_url": "page where you found this"}]`;
  const { text, sources } = await gemini(prompt, { search: true, temperature: 0.4 });
  const arr = parseJsonLoose(text);
  if (!Array.isArray(arr)) return { items: [], sources };
  return { items: arr.filter((x) => x && x.name), sources };
}

// Hiring signals: people publicly asking for a designer right now.
export async function hiringSignals({ keywords, regions = '', days = 30 }, profile) {
  const prompt = `Use Google Search to find recent public posts (last ${days} days if possible) where a business owner or founder is looking to hire a designer for: ${keywords || profile.services}.
Look across X/Twitter, LinkedIn posts, Reddit (r/forhire, r/smallbusiness, r/entrepreneur, r/startups), Facebook groups, Indie Hackers, Product Hunt and similar.
${regions ? `Prefer people in: ${regions}.` : ''}
Good examples: "looking for someone to design our logo", "need a brand identity for my new cafe", "hiring a packaging designer", "any designer recs for a rebrand".
Skip posts by designers advertising themselves, job boards for full time roles, and anything you can't link to. Never make posts up.
Reply with ONLY a JSON array:
[{"name": "person or business name", "platform": "", "post_url": "", "snippet": "what they asked for, in your own words", "posted": "date if known", "contact": "email, handle or profile url if visible", "signal": "one line why it's a fit"}]`;
  const { text, sources } = await gemini(prompt, { search: true, temperature: 0.4 });
  const arr = parseJsonLoose(text);
  if (!Array.isArray(arr)) return { items: [], sources };
  return { items: arr.filter((x) => x && (x.post_url || x.name)), sources };
}

// Rewrite one lead's pitch with a custom instruction ("make it shorter", "mention packaging").
export async function rewritePitch(lead, profile, instruction) {
  const prompt = `${profileBlock(profile)}
Here is an outreach draft for ${lead.name}:
SUBJECT: ${lead.pitch_subject}
EMAIL:
${lead.pitch_email}
DM:
${lead.pitch_dm}

Business data: ${JSON.stringify(leadBlock(lead))}

Rewrite it following this instruction: "${instruction}".
Keep the same rules: casual, human, no em dashes, no buzzwords, true facts only, ends with a low pressure question.
Reply with ONLY JSON: {"subject": "", "email": "", "dm": ""}`;
  const { text } = await gemini(prompt, { json: true, temperature: 0.8 });
  const r = parseJsonLoose(text) || {};
  return { subject: cleanCopy(r.subject || lead.pitch_subject), email: cleanCopy(r.email || lead.pitch_email), dm: cleanCopy(r.dm || lead.pitch_dm) };
}

// Draft a reply to a warm Instagram lead (comment/DM/story reply).
export async function warmReply(item, profile) {
  const prompt = `${profileBlock(profile)}
Someone interacted with the sender's Instagram:
Type: ${item.kind}
From: @${item.username}
They said: "${item.text}"
${item.context ? `On the post: "${String(item.context).slice(0, 300)}"` : ''}

Write a short, natural reply the sender can send back as a DM (under 250 characters) that thanks them in a real way and, only if it fits, opens a door to working together. No em dashes, no buzzwords. Reply with ONLY the message text.`;
  const { text } = await gemini(prompt, { temperature: 0.8 });
  return cleanCopy(text.replace(/^["']|["']$/g, '').trim());
}
