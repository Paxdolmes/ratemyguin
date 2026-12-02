// Offers and booking links on pubs' websites. Pure functions, tested in offers.test.mjs.
import { links } from './web.mjs';

// ── Is an offer still on its page? ─────────────────────────────────────────
// Prices and percentages in the offer's title must all appear on the page, and most of its
// other words. Strict on purpose: a missed renewal only means the offer lapses a little early.

const STOP = new Set(('the and for with from every each our your all any per only just get one two three four five six ' +
  'seven eight nine ten its are you can our off now new this that than into onto out over all day days week weeks ' +
  'weekly offer offers deal deals special specials').split(' '));

/** £5, £5.00 and "£ 5" all read as £5; 20 % reads as 20%; curly quotes and dashes straightened. */
export function normalise(s) {
  return s
    .toLowerCase()
    .replace(/[‘’]/g, "'").replace(/[–—]/g, '-')
    .replace(/&/g, ' and ')
    .replace(/£\s+/g, '£')
    .replace(/(\d+)\.00\b/g, '$1')
    .replace(/(\d+)\s+%/g, '$1%')
    .replace(/\s+/g, ' ');
}

const DAYS = /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday|weekend)$/;
const stem = (w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

export function offerTokens(title) {
  const t = normalise(title);
  const money = [...t.matchAll(/£\d+(?:\.\d{2})?|\d+%/g)].map((m) => m[0]);
  const words = [...new Set((t.replace(/£\d+(?:\.\d{2})?|\d+%/g, ' ').match(/[a-z]{3,}/g) ?? []).filter((w) => !STOP.has(w)).map(stem))];
  return { money, words };
}

export function offerStillShown(offer, pageText) {
  const page = normalise(pageText);
  const pageWords = new Set((page.match(/[a-z]{3,}/g) ?? []).map(stem));
  const { money, words } = offerTokens(offer.title);
  if (money.length === 0 && words.length === 0) return false;
  for (const m of money) {
    // £5 must not match £5.50 or £50, and 50% must not match 150%.
    const re = new RegExp(`(?<![\\d.])${m.replace(/[.$]/g, '\\$&')}(?![\\d.]\\d|\\d)`);
    if (!re.test(page)) return false;
  }
  if (words.length === 0) return true;
  // A day the offer names (Thursdays, weekdays) must be on the page too.
  if (words.some((w) => DAYS.test(w) && !pageWords.has(w))) return false;
  const seen = words.filter((w) => pageWords.has(w)).length;
  return seen >= Math.ceil(words.length * (money.length ? 0.6 : 0.75));
}

// ── Booking links ──────────────────────────────────────────────────────────

/** Table booking systems UK and Irish pubs use. */
export const BOOKING_HOSTS = [
  'opentable.co.uk', 'opentable.com', 'opentable.ie', 'resdiary.com', 'designmynight.com', 'sevenrooms.com',
  'collinsbookings.com', 'tablein.com', 'resos.com', 'tock.com', 'resy.com', 'quandoo.co.uk', 'quandoo.com',
  'thefork.co.uk', 'thefork.com', 'eat-app.co', 'tablebooker.com', 'favouritetable.com', 'tableo.com',
  'dojo.app', 'bookings.zonal.co.uk', 'liveres.co.uk', 'sevenrooms.co.uk',
];

const isBookingHost = (host) => BOOKING_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
const BOOK_LABEL = /\b(book (a |your )?table|table booking|book online|reserve (a )?table|reservations?|make a booking|book now)\b/i;
const NOT_TABLES = /\b(tickets?|events?|rooms?|stay|hotel|party|parties|function|christmas|gift|voucher|private hire)\b/i;

/** The best "Book a table" link on a page, or null. Booking-system links beat the pub's own pages. */
export function findBookingLink(html, base) {
  let best = null;
  for (const l of links(html, base)) {
    let u;
    try {
      u = new URL(l.url);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    const host = u.hostname.replace(/^www\./, '');
    let score = 0;
    if (isBookingHost(host)) score = l.frame ? 3 : 4;
    else if (BOOK_LABEL.test(l.label) && !NOT_TABLES.test(l.label)) score = /\/(book|booking|reserv|table)/i.test(u.pathname) ? 2 : 1;
    if (score > (best?.score ?? 0)) best = { url: u.href, score };
  }
  return best?.url ?? null;
}

// ── New offers read by Claude: the checks every one must pass ──────────────

// Same rule as private.responsible_offer() in the database: nothing that pushes people to drink more.
const IRRESPONSIBLE = /(bottomless|unlimited|all[- ]you[- ]can[- ]drink|free (pint|drink|round|shot)s?|buy \w+ get|\b(2|two) ?(for|4) ?(1|one)\b|bogof|down it|down in one|chug|drinking game|shots?\b|as much as|drink more|get drunk|wasted|hammered)/i;

/** An offer as Claude returned it, checked and tidied, or null if it can't be used. */
export function cleanOffer(o, pageUrls) {
  if (!o || typeof o !== 'object') return null;
  const title = String(o.title ?? '').replace(/\s+/g, ' ').trim();
  const details = o.details == null ? null : String(o.details).replace(/\s+/g, ' ').trim() || null;
  const days = [...new Set((Array.isArray(o.days) ? o.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (title.length < 3 || title.length > 60) return null;
  if (details && details.length > 200) return null;
  if (!['food', 'pint', 'event', 'other'].includes(o.kind)) return null;
  if (days.length === 0) return null;
  if (!pageUrls.includes(o.source_url)) return null;
  if (IRRESPONSIBLE.test(`${title} ${details ?? ''}`)) return null;
  return { kind: o.kind, title, details, days, source_url: o.source_url };
}
