// Weekly: visits pubs' own websites (respecting robots.txt, one page at a time per site) and
//  * saves the text around offers to a file (the workflow keeps it on the scrape-data branch)
//    for the Claude reader, read-offers.mjs, with a fingerprint so only changed pages are re-read;
//  * saves what the pages say the pub is like (its description, fires, live music, sport...)
//    for read-vibes.mjs, which sorts pubs into Cosy, Lively, Sports and Traditional;
//  * finds each pub's "Book a table" link and saves it. A link the pub set itself always wins.
// Usage: SUPABASE_ACCESS_TOKEN=… PROJECT_REF=… node scrape-offers.mjs out.jsonl [limit]
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import { jsonb, query } from './lib/db.mjs';
import { findBookingLink } from './lib/offers.mjs';
import { report } from './lib/report.mjs';
import { aboutText, metaDescription } from './lib/vibes.mjs';
import { allowed, get, links, pool, text } from './lib/web.mjs';

const [out = 'offer-pages.jsonl', limitArg = '8000'] = process.argv.slice(2);

const pubs = await query(`select id, name, website, city from public.pubs
  where website is not null and closed_at is null order by id limit ${Number(limitArg)}`);
console.log(`${pubs.length} pubs with websites`);

const KEY = /(offer|deal|special|happy hour|quiz|£\s?\d|half price|% off|two for|2 for|pie|roast|burger|steak night|curry night|wings|bottomless|live music|comedy|karaoke|sunday|monday|tuesday|wednesday|thursday|friday|saturday)/i;
const LINK = /(offer|deal|special|whats-?on|what-s-on|events?|happening|food|kitchen)/i;
// One more page, for what the pub is like only.
const ABOUT = /(about|our-?story|history|heritage|the-?pub)/i;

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
  const homeText = text(home.html);
  const pages = [{ url: home.url, text: snippets(homeText) }];
  const pageTexts = [homeText];
  let booking = findBookingLink(home.html, home.url);
  const sameSite = (pattern) => (u) => {
    try {
      const x = new URL(u);
      return x.origin === origin && pattern.test(x.pathname);
    } catch {
      return false;
    }
  };
  const onHome = [...new Set(links(home.html, home.url).map((l) => l.url))];
  const more = onHome.filter(sameSite(LINK)).slice(0, 3);
  for (const url of more) {
    if (!(await allowed(url))) continue;
    const p = await get(url);
    if (!p) continue;
    const pageText = text(p.html);
    pages.push({ url: p.url, text: snippets(pageText) });
    pageTexts.push(pageText);
    booking ??= findBookingLink(p.html, p.url);
  }
  const aboutPage = onHome.find((u) => sameSite(ABOUT)(u) && !more.includes(u) && u !== home.url);
  if (aboutPage && (await allowed(aboutPage))) {
    const p = await get(aboutPage);
    if (p) pageTexts.push(text(p.html));
  }
  const kept = pages.filter((p) => p.text);
  const fingerprint = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);
  const hash = fingerprint(kept.map((p) => `${p.url}\n${p.text}`).join('\n'));
  const about = aboutText(metaDescription(home.html), pageTexts);
  return { ...pub, pages: kept, booking_url: booking, hash, about, about_hash: about ? fingerprint(about) : null };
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
const withAbout = read.filter((r) => r.about);
const saved = read.filter((r) => r.pages.length || r.about);
writeFileSync(out, saved.map(({ booking_url, ...r }) => JSON.stringify(r)).join('\n'));

let changed = 0;
const rows = read.map((r) => ({ pub_id: r.id, url: r.booking_url }));
for (let i = 0; i < rows.length; i += 1000) {
  const [{ n }] = await query(`select private.save_booking_links(${jsonb(rows.slice(i, i + 1000))}) as n`);
  changed += n;
}

report('### Pub websites');
report(`- ${pubs.length} pub websites: ${read.length} read, ${robots} ask robots not to, ${unreadable} didn't answer.`);
report(`- ${withOffers.length} mention offers or events, and ${withAbout.length} say what the pub is like (saved for reading). ${read.filter((r) => r.booking_url).length} have a booking link; ${changed} booking links changed this week.`);
