// Loads pubs from OpenStreetMap into the live database, a city at a time. The pubs go into a
// staging table, then private.finish_osm_import() applies the whole city in one go: new pubs
// are added, renamed ones updated, redrawn ones keep their ratings and pubs missing for two
// weeks are marked closed (see the weekly_refresh migration). Safe to run again.
// Usage: SUPABASE_ACCESS_TOKEN=… PROJECT_REF=… node osm-pubs.mjs london [dublin] | all
// Data © OpenStreetMap contributors, ODbL.
import { randomUUID } from 'node:crypto';

import { lit, query } from './lib/db.mjs';
import { AREAS, overpassQuery, pubRows, stagingSql } from './lib/osm.mjs';
import { overpass } from './lib/overpass.mjs';
import { report } from './lib/report.mjs';

const args = process.argv.slice(2);
const keys = args.length === 0 ? ['london'] : args.includes('all') ? Object.keys(AREAS) : args;
for (const k of keys) if (!AREAS[k]) throw new Error(`Unknown area ${k}. Use ${Object.keys(AREAS).join(', ')} or all.`);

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
const failed = [];
for (const [i, key] of keys.entries()) {
  if (i > 0) await new Promise((ok) => setTimeout(ok, 10_000)); // be gentle with the public Overpass servers
  try {
    await load(key);
  } catch (err) {
    const why = err.message.split('\n')[0];
    failed.push({ key, why });
    report(`- **${AREAS[key].city}**: not updated. ${why}`);
  }
}
// A city that couldn't be updated this week (usually because the map servers were busy) keeps
// its pubs as they were, and next Monday tries again, so that's a warning. Three weeks without an
// update is a real problem.
let stale = 0;
for (const { key, why } of failed) {
  const { city } = AREAS[key];
  const [{ days }] = await query(
    `select floor(extract(epoch from now() - max(osm_seen_at)) / 86400)::int as days from public.pubs where city = ${lit(city)}`,
  );
  if (days == null || days >= 20) {
    stale++;
    console.log(`::error::${city}'s pubs haven't been updated from OpenStreetMap ${days == null ? 'yet' : `for ${days} days`}. ${why}`);
  } else {
    console.log(`::warning::${city}'s pubs weren't updated this week, so they stay as they were ` +
      `(last updated ${days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`}). Next Monday tries again. ${why}`);
  }
}
if (stale) process.exit(1);
