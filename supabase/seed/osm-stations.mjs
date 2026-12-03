// Loads London's Tube, Overground, Elizabeth line, DLR, tram and rail stations from
// OpenStreetMap, for "nearest station" on each pub. Usage as osm-pubs.mjs.
// Data © OpenStreetMap contributors, ODbL.

import { query } from './lib/db.mjs';
import { overpass } from './lib/overpass.mjs';
import { report } from './lib/report.mjs';

const [s, w, n, e] = [51.28, -0.51, 51.70, 0.33];
const overpassQuery = `[out:json][timeout:180];(
  nwr["railway"="station"](${s},${w},${n},${e});
  nwr["railway"="halt"](${s},${w},${n},${e});
  node["railway"="tram_stop"]["network"~"Tramlink"](${s},${w},${n},${e});
);out center tags;`;

report('### London stations');
let elements;
try {
  ({ elements } = await overpass(overpassQuery, { attempts: 4 }));
} catch (err) {
  // Stations hardly change, so a busy week keeps last week's. Only having none is a problem.
  const [{ n: have }] = await query('select count(*)::int as n from public.stations');
  report(`- Not updated. ${err.message.split('\n')[0]}`);
  if (have === 0) throw err;
  console.log(`::warning::London's stations weren't updated this week, so the ${have} already loaded stay. Next Monday tries again.`);
  process.exit(0);
}

const kindOf = (t) => {
  const net = `${t.network ?? ''};${t.operator ?? ''};${t.line ?? ''}`;
  if (t.station === 'subway' || /Underground/i.test(net)) return 'tube';
  if (/Elizabeth/i.test(net)) return 'elizabeth';
  if (/Docklands|DLR/i.test(net)) return 'dlr';
  if (/Overground/i.test(net)) return 'overground';
  if (t.railway === 'tram_stop' || /Tramlink/i.test(net)) return 'tram';
  return 'rail';
};
const q = (v) => (v == null || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
// A station is often mapped twice (a point and an outline), so keep one per name and line type.
const seen = new Set();
const rows = [];
for (const el of [...elements].sort((a, b) => (a.type === 'node' ? 0 : 1) - (b.type === 'node' ? 0 : 1))) {
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (!el.tags?.name || lat == null || lon == null) continue;
  const name = el.tags.name.replace(/ (Underground|Rail|DLR) Station$/i, '').replace(/ Station$/i, '');
  const kind = kindOf(el.tags);
  if (seen.has(`${name}|${kind}`)) continue;
  seen.add(`${name}|${kind}`);
  rows.push(`(${q(name)}, ${q(kind)}, 'SRID=4326;POINT(${lon} ${lat})', ${q(`${el.type}/${el.id}`)})`);
}
console.log(`${rows.length} stations found`);

for (let i = 0; i < rows.length; i += 500) {
  await query(`insert into public.stations (name, kind, location, osm_id) values ${rows.slice(i, i + 500).join(',\n')}
on conflict (osm_id) do update set name = excluded.name, kind = excluded.kind, location = excluded.location;`);
}
report(`- ${rows.length} stations loaded.`);
