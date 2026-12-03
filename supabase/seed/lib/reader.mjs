// Reading offers off pubs' websites with Claude: the prompt, the output schema and the
// checks on what comes back. Used by read-offers.mjs, tested in reader.test.mjs.
import { cleanOffer, offerTokens } from './offers.mjs';

// The cheapest model first, as agreed; set the OFFERS_MODEL repository variable to change it.
export const DEFAULT_MODEL = 'claude-haiku-5-5';

// Dollars per million input and output tokens at standard rates (Batch API is half).
const PRICES = { 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20] };

/** What a run cost in dollars, or null for a model without a price here. */
export function cost(model, usage, { batch = false } = {}) {
  const p = PRICES[model];
  if (!p) return null;
  return ((usage.input_tokens * p[0] + usage.output_tokens * p[1]) / 1e6) * (batch ? 0.5 : 1);
}

export const SYSTEM = `You help keep a pub guide's "Offers near me" list accurate. You get text from one UK or Irish pub's own website: lines around anything that looked like an offer, from up to four pages, each under its web address.

List the deals a customer could use at this pub now or every week: food deals ("Pie and a pint for £15", "50% off food on Mondays"), drink prices ("£5 pints on Thursdays", "Happy hour, 4 to 7pm") and other money-off deals.

Leave out:
- events with no deal attached (quiz nights, live music, karaoke, sport on TV), menus and normal prices, gift vouchers, private hire, and Christmas or party bookings
- anything dated in the past, and anything you would have to guess at
- promotions that push people to drink more or faster, such as bottomless or unlimited drinks, buy-one-get-one-free drinks or free shots, which UK rules ban

For each deal:
- kind: "food", "pint" (any drink deal), "event" (an event with a deal attached) or "other"
- title: at most 60 characters, plain English, price included, like "Pie and a pint for £15"
- details: one short line of times or conditions, such as "Weekdays, 12 to 3pm" or "For loyalty card members"; an empty string if there are none
- days: the days it runs, 0 for Sunday to 6 for Saturday; all seven if the page doesn't say
- source_url: the address of the page it came from, exactly as given

If there are no deals, return an empty list.`;

export const SCHEMA = {
  type: 'object',
  properties: {
    offers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['food', 'pint', 'event', 'other'] },
          title: { type: 'string' },
          details: { type: 'string' },
          days: { type: 'array', items: { type: 'integer', enum: [0, 1, 2, 3, 4, 5, 6] } },
          source_url: { type: 'string' },
        },
        required: ['kind', 'title', 'details', 'days', 'source_url'],
        additionalProperties: false,
      },
    },
  },
  required: ['offers'],
  additionalProperties: false,
};

/** "Wednesday 2 December 2026", in London. */
export const londonDate = (d = new Date()) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }).format(d);

/** How hard Claude thinks before answering. Lower costs less; the check says whether it's as good.
 *  On 3 December 2026 Haiku 5.5 found 37 of the 39 hand-checked offers at low effort, and 36 at
 *  medium for about half as much again, so the weekly run uses low. */
export const DEFAULT_EFFORT = 'low';

/** The Messages API request for one pub's pages. */
export function request(model, pub, today, effort = DEFAULT_EFFORT) {
  const pages = pub.pages.map((p) => `Page: ${p.url}\n${p.text}`).join('\n\n');
  return {
    model,
    max_tokens: 8000,
    system: SYSTEM,
    output_config: { effort, format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: `Today is ${today}.\nPub: ${pub.name}${pub.city ? `, ${pub.city}` : ''}\n\n${pages}` }],
  };
}

/** The usable offers in one of Claude's replies (at most six a pub), each with its pub id. */
export function offersFromMessage(message, pub) {
  if (!message || message.stop_reason !== 'end_turn') return [];
  const block = message.content?.find((b) => b.type === 'text');
  if (!block) return [];
  let data;
  try {
    data = JSON.parse(block.text);
  } catch {
    return [];
  }
  const urls = pub.pages.map((p) => p.url);
  return (Array.isArray(data?.offers) ? data.offers : [])
    .map((o) => cleanOffer(o, urls))
    .filter(Boolean)
    .slice(0, 6)
    .map((o) => ({ pub_id: pub.id ?? pub.pub_id, ...o }));
}

// ── The accuracy check ──────────────────────────────────────────────────────

/** Two offers are the same when their prices match and they share most of their words. */
export function sameOffer(a, b) {
  const x = offerTokens(a.title);
  const y = offerTokens(b.title);
  if ([...x.money].sort().join() !== [...y.money].sort().join()) return false;
  const shared = x.words.filter((w) => y.words.includes(w)).length;
  return shared >= Math.max(1, Math.ceil(Math.min(x.words.length, y.words.length) * 0.5));
}

/** How Claude's offers compare with the ones checked by hand. */
export function score(expected, found) {
  const out = { total: 0, found: 0, daysRight: 0, missed: [], extra: [] };
  for (const pub of expected) {
    const got = found.get(pub.pub_id) ?? [];
    const used = new Set();
    for (const o of pub.offers) {
      out.total++;
      const i = got.findIndex((g, k) => !used.has(k) && sameOffer(g, o));
      if (i < 0) {
        out.missed.push(`${pub.name}: ${o.title}`);
        continue;
      }
      used.add(i);
      out.found++;
      if ([...got[i].days].sort().join() === [...o.days].sort().join()) out.daysRight++;
    }
    got.forEach((g, k) => used.has(k) || out.extra.push(`${pub.name}: ${g.title}`));
  }
  return out;
}
