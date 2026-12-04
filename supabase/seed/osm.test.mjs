import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AREAS, checkComplete, overpassQuery, pubRow, pubRows, stagingSql } from './lib/osm.mjs';
import { overpass, overpassError, SERVERS } from './lib/overpass.mjs';

const london = AREAS.london;

test('a pub point becomes a row with its details', () => {
  const row = pubRow({
    type: 'node', id: 42, lat: 51.48, lon: -0.19,
    tags: {
      name: 'The Settle Inn', 'addr:housenumber': '14', 'addr:street': 'Munster Road', 'addr:suburb': 'Fulham',
      opening_hours: 'Mo-Su 12:00-23:00', website: 'settleinn.example', 'contact:phone': '+44 20 7946 0000; +44 20 7946 0001',
      reservation: 'recommended', beer_garden: 'yes', tv: 'yes', wheelchair: 'yes', start_date: '2024-05',
    },
  }, london);
  assert.equal(row.osm_id, 'node/42');
  assert.equal(row.address, '14 Munster Road');
  assert.equal(row.neighbourhood, 'Fulham');
  assert.equal(row.website, 'https://settleinn.example');
  assert.equal(row.phone, '+44 20 7946 0000');
  assert.equal(row.reservation, 'recommended');
  assert.deepEqual(row.osm_features, ['beer_garden', 'sport', 'step_free']);
  assert.deepEqual(row.osm_vibes, []);
  assert.equal(row.opened_on, '2024-05-01');
});

test('the map says what a pub is like only from what it records', () => {
  const vibes = (tags) => pubRow({ type: 'node', id: 1, lat: 51.5, lon: -0.1, tags: { name: 'The Bell', ...tags } }, london).osm_vibes;
  assert.deepEqual(vibes({ heritage: '2', listed_status: 'Grade II' }), ['Traditional']);
  assert.deepEqual(vibes({ HE_ref: '1066085' }), ['Traditional']);
  assert.deepEqual(vibes({ historic: 'pub' }), ['Traditional']);
  assert.deepEqual(vibes({ live_music: 'yes' }), ['Lively']);
  assert.deepEqual(vibes({ karaoke: 'yes', heritage: '2' }), ['Traditional', 'Lively']);
  assert.deepEqual(vibes({ heritage: 'no', live_music: 'no', historic: 'no' }), []);
  assert.deepEqual(vibes({ name: 'Ye Olde Traditional Cosy Inn' }), []); // never from the name
});

test('buildings use their centre, and odd tags are left out', () => {
  const row = pubRow({ type: 'way', id: 7, center: { lat: 53.35, lon: -6.26 }, tags: { name: ' The Long Hall ', reservation: 'maybe', phone: 'x'.repeat(50) } }, AREAS.dublin);
  assert.equal(row.osm_id, 'way/7');
  assert.equal(row.name, 'The Long Hall');
  assert.equal(row.lat, 53.35);
  assert.equal(row.address, 'Dublin');
  assert.equal(row.reservation, null);
  assert.equal(row.phone, null);
});

test('pubs without a name or a position are skipped, and duplicates merged', () => {
  assert.equal(pubRow({ type: 'node', id: 1, lat: 51, lon: 0, tags: {} }, london), null);
  assert.equal(pubRow({ type: 'relation', id: 2, tags: { name: 'Nowhere' } }, london), null);
  const rows = pubRows([
    { type: 'node', id: 3, lat: 51, lon: 0, tags: { name: 'A' } },
    { type: 'node', id: 3, lat: 51, lon: 0, tags: { name: 'A again' } },
    { type: 'node', id: 4, lat: 51, lon: 0, tags: { name: 'B' } },
  ], london);
  assert.deepEqual(rows.map((r) => r.name), ['A again', 'B']);
});

test('the query asks for every kind of shape in the area', () => {
  assert.match(overpassQuery(london), /nwr\["amenity"="pub"\]\(51\.28,-0\.51,51\.7,0\.33\);out center tags;/);
});

test('a partial Overpass answer is refused', () => {
  assert.throws(() => checkComplete({ elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 181 seconds.' }), /partial/);
  assert.throws(() => checkComplete({ remark: 'ok' }), /no elements/);
  assert.doesNotThrow(() => checkComplete({ elements: [] }));
});

test('staging SQL embeds text safely', () => {
  const sql = stagingSql('00000000-0000-0000-0000-000000000001', [
    { osm_id: 'node/1', name: "O'Neill's", address: '1 Road', country: 'Ireland', lon: -6.2, lat: 53.3, osm_features: [] },
  ]);
  assert.match(sql, /O''Neill''s/);
  assert.match(sql, /coalesce\(r\.osm_vibes, '\{\}'\)/);
  assert.match(sql, /SRID=4326;POINT\(-6\.2 53\.3\)/);
});

// What overpass-api.de sends when it's busy, sometimes with a 200.
const busyPage = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
<head><meta http-equiv="content-type" content="text/html; charset=utf-8" lang="en"/><title>OSM3S Response</title></head>
<body>
<p>The data included in this document is from www.openstreetmap.org. The data is made available under ODbL.</p>
<p><strong style="color:#FF0000">Error</strong>: runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout. The server is probably too busy to handle your request. </p>
</body>
</html>`;

test("an Overpass error page is read for what it says", () => {
  assert.equal(
    overpassError(busyPage),
    'runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout. The server is probably too busy to handle your request.',
  );
  assert.equal(overpassError('<html><head><title>502</title></head><body><h1>502 Bad Gateway</h1></body></html>'), '502 Bad Gateway');
  assert.equal(overpassError('# 502 Gateway Timeout'), '# 502 Gateway Timeout');
  assert.equal(overpassError(''), 'an empty answer');
});

test('a busy server is skipped for the next one, and an answer that looks fine is checked', async (t) => {
  const answers = [
    () => new Response(busyPage, { status: 200 }), // an error page marked as a success
    () => new Response('# 502 Gateway Timeout', { status: 502 }),
    () => new Response(JSON.stringify({ elements: [{ type: 'node', id: 1 }] }), { status: 200 }),
  ];
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(url);
    return answers[asked.length - 1]();
  });
  const log = [];
  const got = await overpass('[out:json];node(1);out;', { firstWaitMs: 1, log: (l) => log.push(l) });
  assert.deepEqual(got.elements, [{ type: 'node', id: 1 }]);
  assert.deepEqual(asked, SERVERS);
  assert.match(log[0], /^Overpass busy \(overpass-api\.de 200: runtime error: .*too busy/);
  assert.match(log[1], /^Overpass busy \(overpass\.kumi\.systems 502: # 502 Gateway Timeout\)/);
});

test('after the last try, the error says what the last server said', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ remark: 'runtime error: Query timed out', elements: [] })));
  await assert.rejects(
    overpass('x', { attempts: 2, firstWaitMs: 1, log: () => {} }),
    /map servers were busy\. The last said: overpass\.kumi\.systems: Overpass gave a partial answer: runtime error: Query timed out/,
  );
});
