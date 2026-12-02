// Loads pubs from OpenStreetMap into the live database, a city at a time. The pubs go into a
// staging table, then private.finish_osm_import() applies the whole city in one go: new pubs
// are added, renamed ones updated, redrawn ones keep their ratings and pubs missing for two
// weeks are marked closed (see the weekly_refresh migration). Safe to run again.
// Usage: SUPABASE_ACCESS_TOKEN=… PROJECT_REF=… node osm-pubs.mjs london [dublin manchester] | all
// Data © OpenStreetMap contributors, ODbL.
import { randomUUID } from 'node:crypto';

import { lit, query } from './lib/db.mjs';
import { AREAS, checkComplete, overpassQuery, pubRows, stagingSql } from './lib/osm.mjs';
import { report } from './lib/report.mjs';

const args = process.argv.slice(2);
const keys = args.length === 0 ? ['london'] : args.includes('all') ? Object.keys(AREAS) : args;
for (const k of keys) if (!AREAS[k]) throw new Error(`Unknown area ${k}. Use ${Object.keys(AREAS).join(', ')} or all.`);

// The public Overpass servers are often busy, so try a few with backoff.
const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
async function overpass(q) {
  let last;
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = SERVERS[attempt % SERVERS.length];
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'ratemyGuin-weekly/1.0 (+https://ratemyguin.com)' },
        body: new URLSearchParams({ data: q }),
      });
      if (r.ok) {
        const json = await r.json();
        checkComplete(json);
        return json;
      }
      last = `${url} ${r.status}: ${(await r.text()).slice(0, 200)}`;
    } catch (err) {
      last = `${url}: ${err.message}`;
    }
    const wait = 5000 * 2 ** attempt;
    console.log(`Overpass busy (${last.split('\n')[0]}), retrying in ${wait / 1000}s`);
    await new Promise((ok) => setTimeout(ok, wait));
  }
  throw new Error(`Overpass failed: ${last}`);
}

async function load(key) {
  const area = AREAS[key];
  const { elements } = await overpass(overpassQuery(area));
  const rows = pubRows(elements, area);
  console.log(`${rows.length} named pubs found in ${area.city}`);
  const run = randomUUID();
  try {
    for (let i = 0; i < rows.length; i += 500) await query(stagingSql(run, rows.slice(i, i + 500)));
    const [{ result }] = await query(`select private.finish_osm_import(${lit(run)}, ${lit(area.city)}) as result`);
    const r = typeof result === 'string' ? JSON.parse(result) : result;
    report(`- **${area.city}**: ${r.in_load} pubs on the map. ${r.added} new, ${r.renamed} renamed, ${r.reopened} reopened, ` +
      `${r.closed} closed, ${r.moved} redrawn${r.first_load ? ' (first load, so none announced as new)' : ''}.`);
  } catch (err) {
    await query(`delete from private.osm_pub_import where run_id = ${lit(run)}`).catch(() => {});
    throw err;
  }
}

report('### Pubs from OpenStreetMap');
let failed = 0;
for (const [i, key] of keys.entries()) {
  if (i > 0) await new Promise((ok) => setTimeout(ok, 10_000)); // be gentle with the public Overpass servers
  try {
    await load(key);
  } catch (err) {
    failed++;
    report(`- **${AREAS[key].city}**: not updated. ${err.message.split('\n')[0]}`);
  }
}
if (failed) process.exit(1);
