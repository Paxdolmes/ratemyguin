// Weekly: visits pubs' own websites (respecting robots.txt, one page at a time per site) and
//  * saves the text around offers to a file (the workflow keeps it on the scrape-data branch)
//    for the Claude reader, read-offers.mjs, with a fingerprint so only changed pages are re-read;
//  * finds each pub's "Book a table" link and saves it. A link the pub set itself always wins.
// Usage: SUPABASE_ACCESS_TOKEN=… PROJECT_REF=… node scrape-offers.mjs out.jsonl [limit]
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import { jsonb, query } from './lib/db.mjs';
import { findBookingLink } from './lib/offers.mjs';
import { report } from './lib/report.mjs';
import { allowed, get, links, pool, text } from './lib/web.mjs';

const [out = 'offer-pages.jsonl', limitArg = '8000'] = process.argv.slice(2);

const pubs = await query(`select id, name, website, city from public.pubs
  where website is not null and closed_at is null order by id limit ${Number(limitArg)}`);
console.log(`${pubs.length} pubs with websites`);

const KEY = /(offer|deal|special|happy hour|quiz|£\s?\d|half price|% off|two for|2 for|pie|roast|burger|steak night|curry night|wings|bottomless|live music|comedy|karaoke|sunday|monday|tuesday|wednesday|thursday|friday|saturday)/i;
const LINK = /(offer|deal|special|whats-?on|what-s-on|events?|happening|food|kitchen)/i;

// Only the lines that look like offers, with a little context.
function snippets(t) {
  const lines = t.split('\n').map((l) => l.trim()).filter((l) => l.length > 3 && l.length < 400);
  const keep = new Set();
  lines.forEach((l, i) => {
    if (KEY.test(l)) for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 1); j++) keep.add(j);
  });
  return [...keep].sort((a, b) => a - b).map((i) => lines[i]).join('\n').slice(0, 2500);
}

async function visit(pub) {
  const site = /^https?:/i.test(pub.website.trim()) ? pub.website.trim() : `https://${pub.website.trim()}`;
  if (!(await allowed(site))) return { ...pub, robots: true };
  const home = await get(site);
  if (!home) return null;
  const origin = new URL(home.url).origin;
  const pages = [{ url: home.url, text: snippets(text(home.html)) }];
  let booking = findBookingLink(home.html, home.url);
  const more = [...new Set(links(home.html, home.url).map((l) => l.url).filter((u) => {
    try {
      const x = new URL(u);
      return x.origin === origin && LINK.test(x.pathname);
    } catch {
      return false;
    }
  }))].slice(0, 3);
  for (const url of more) {
    if (!(await allowed(url))) continue;
    const p = await get(url);
    if (!p) continue;
    pages.push({ url: p.url, text: snippets(text(p.html)) });
    booking ??= findBookingLink(p.html, p.url);
  }
  const kept = pages.filter((p) => p.text);
  const hash = createHash('sha1').update(kept.map((p) => `${p.url}\n${p.text}`).join('\n')).digest('hex').slice(0, 16);
  return { ...pub, pages: kept, booking_url: booking, hash };
}

const read = [];
let robots = 0;
let unreadable = 0;
await pool(pubs, 16, async (pub) => {
  const r = await visit(pub);
  if (!r) unreadable++;
  else if (r.robots) robots++;
  else read.push(r);
});

const withOffers = read.filter((r) => r.pages.length);
writeFileSync(out, withOffers.map(({ booking_url, ...r }) => JSON.stringify(r)).join('\n'));

let changed = 0;
const rows = read.map((r) => ({ pub_id: r.id, url: r.booking_url }));
for (let i = 0; i < rows.length; i += 1000) {
  const [{ n }] = await query(`select private.save_booking_links(${jsonb(rows.slice(i, i + 1000))}) as n`);
  changed += n;
}

report('### Pub websites');
report(`- ${pubs.length} pub websites: ${read.length} read, ${robots} ask robots not to, ${unreadable} didn't answer.`);
report(`- ${withOffers.length} mention offers or events (saved for reading). ${read.filter((r) => r.booking_url).length} have a booking link; ${changed} booking links changed this week.`);
