// Weekly: offers found on pubs' websites stay up while the page still shows them.
// Each offer's page is read again. Still there: it runs four more weeks. Gone, or the page
// can't be read: it lapses on its end date. Lapsed offers are checked for eight weeks, so
// one that comes back is shown again.
// Usage: SUPABASE_ACCESS_TOKEN=… PROJECT_REF=… node recheck-offers.mjs
import { lit, query } from './lib/db.mjs';
import { offerStillShown } from './lib/offers.mjs';
import { report } from './lib/report.mjs';
import { allowed, get, pool, text } from './lib/web.mjs';

const offers = await query(`select o.id, o.title, o.source_url, o.ends_on < current_date as lapsed
  from public.offers o join public.pubs p on p.id = o.pub_id
  where o.source = 'web' and o.source_url is not null and p.closed_at is null and o.ends_on >= current_date - 56`);

const byUrl = new Map();
for (const o of offers) byUrl.set(o.source_url, [...(byUrl.get(o.source_url) ?? []), o]);

const still = [];
let unreadable = 0;
await pool([...byUrl.keys()], 8, async (url) => {
  const list = byUrl.get(url);
  const page = (await allowed(url)) ? await get(url) : null;
  if (!page) {
    unreadable += list.length;
    return;
  }
  const t = text(page.html);
  for (const o of list) if (offerStillShown(o, t)) still.push(o);
});

let renewed = 0;
if (still.length) {
  [{ n: renewed }] = await query(`select private.renew_web_offers(array[${still.map((o) => lit(o.id)).join(',')}]::uuid[]) as n`);
}
const revived = still.filter((o) => o.lapsed).length;
report('### Offers from pubs\' websites');
report(`- ${offers.length} offers checked on ${byUrl.size} pages: ${renewed} still advertised, so renewed for four weeks` +
  `${revived ? ` (${revived} of them back after lapsing)` : ''}; ${offers.length - still.length - unreadable} no longer on the page; ` +
  `${unreadable} on pages we couldn't read this week.`);
