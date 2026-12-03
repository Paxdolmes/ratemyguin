// Sorting pubs into Cosy, Lively, Sports and Traditional from what their own websites say:
// the lines worth keeping from a page, which pubs to sort, the prompt, the output schema and
// the checks on what comes back. Used by scrape-offers.mjs and read-vibes.mjs, tested in
// vibes.test.mjs.
import { text } from './web.mjs';

export const VIBES = ['Traditional', 'Cosy', 'Lively', 'Sports'];

// Lines that say what a pub is like.
const VIBE_LINE = new RegExp(
  [
    'cos[yi]', 'snug', 'fire(place|side)?s?\\b', 'log burner', 'wood burner', 'candle', 'intimate', 'warm welcome',
    'traditional', 'historic', 'heritage', 'victorian', 'georgian', 'edwardian', 'tudor', 'medieval', 'coaching inn',
    'since 1[5-9]\\d\\d', 'est(ablished|\\.)?( in)? 1[5-9]\\d\\d', 'built in 1[5-9]\\d\\d', 'oldest', 'listed', 'old[- ]fashioned',
    'proper pub', 'classic pub', 'real ales?', 'cask', 'locals?\\b', 'community', 'neighbourhood',
    'lively', 'buzz', 'vibrant', 'party', 'parties', '\\bdjs?\\b', 'live music', 'live band', 'bands\\b', 'karaoke',
    'dance', 'late licen[cs]e', 'open late', 'cocktails',
    'sport', 'screens?\\b', 'big games?', 'every match', 'match ?days?', 'football', 'rugby', 'cricket', 'darts',
    'pool table', 'sky\\b', '\\btnt\\b', 'premier league', 'six nations', 'champions league', '\\bgaa\\b', 'hurling',
    'atmosphere', 'relaxed', 'quiet', 'friendly',
  ].join('|'),
  'i',
);

/** The page's own description, from its meta tags. */
export function metaDescription(html) {
  const out = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/(name|property)\s*=\s*["'](description|og:description)["']/i.test(m[0])) continue;
    const c = /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(m[0]);
    const v = text(c?.[1] ?? c?.[2] ?? '').replace(/\s+/g, ' ').trim();
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

/** What a pub's pages say about it: their descriptions, then lines about fires, music, sport,
 *  history and the like. At most 2,000 characters. */
export function aboutText(descriptions, pageTexts) {
  const lines = [...descriptions];
  for (const t of pageTexts) {
    for (const raw of t.split('\n')) {
      const l = raw.trim();
      if (l.length > 3 && l.length < 400 && VIBE_LINE.test(l) && !lines.includes(l)) lines.push(l);
    }
  }
  let out = '';
  for (const l of lines) {
    if (out.length + l.length + 1 > 2000) break;
    out += `${out ? '\n' : ''}${l}`;
  }
  return out;
}

export const SYSTEM = `You help a pub guide sort pubs so people can find the kind of pub they're after. You get text from one UK or Irish pub's own website: its description and lines that mention what it's like.

Say which of these fit the pub:
- Traditional: a classic or historic pub, such as an old building or long history, a traditional interior, real ales, or a pub that calls itself traditional
- Cosy: small, snug or intimate, with real fires, snugs, candlelight, or that calls itself cosy
- Lively: a buzzing place for a night out, such as regular live music, DJs, karaoke, late opening or parties
- Sports: shows live sport on TV, such as big screens, Sky or TNT Sports, or every match

Only choose one the text clearly supports, and quote the words that show it, copied exactly from the text (at most 100 characters). Don't go by the pub's name alone, and don't guess from what pubs are usually like. A one-off event isn't enough for Lively, and a single big match isn't enough for Sports. If the text says nothing about what the pub is like, return an empty list.`;

export const SCHEMA = {
  type: 'object',
  properties: {
    vibes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          vibe: { type: 'string', enum: VIBES },
          quote: { type: 'string' },
        },
        required: ['vibe', 'quote'],
        additionalProperties: false,
      },
    },
  },
  required: ['vibes'],
  additionalProperties: false,
};

/** The pubs to sort this week: each pub is sorted once, when we first have its description.
 *  `sorted` holds the ids of pubs already sorted. */
export function toSort(pubs, sorted) {
  return pubs.filter((p) => p.about && !sorted.has(p.id));
}

/** The Messages API request for one pub's description. */
export function request(model, pub) {
  return {
    model,
    // Haiku 5.5 thinks before it answers (adaptive, on by default), so leave room for that.
    max_tokens: 4000,
    system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: `Pub: ${pub.name}${pub.city ? `, ${pub.city}` : ''}\n\n${pub.about}` }],
  };
}

const squash = (s) => s.toLowerCase().replace(/[‘’`]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

/** The vibes in one of Claude's replies whose quote really is on the pub's page, with the
 *  quotes: { pub_id, vibes, quotes }. Null if the reply can't be used. */
export function vibesFromMessage(message, pub) {
  if (!message || message.stop_reason !== 'end_turn') return null;
  const block = message.content?.find((b) => b.type === 'text');
  if (!block) return null;
  let data;
  try {
    data = JSON.parse(block.text);
  } catch {
    return null;
  }
  if (!Array.isArray(data?.vibes)) return null;
  const page = squash(pub.about ?? '');
  const quotes = {};
  for (const v of data.vibes) {
    const quote = String(v?.quote ?? '').trim();
    if (!VIBES.includes(v?.vibe) || quotes[v.vibe] || quote.length < 4 || quote.length > 200) continue;
    if (!page.includes(squash(quote))) continue; // not on the page: thrown away, never guessed
    quotes[v.vibe] = quote;
  }
  return { pub_id: pub.id, vibes: Object.keys(quotes).sort(), quotes };
}
