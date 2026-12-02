import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AREAS, checkComplete, overpassQuery, pubRow, pubRows, stagingSql } from './lib/osm.mjs';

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
  assert.equal(row.opened_on, '2024-05-01');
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
  assert.match(sql, /SRID=4326;POINT\(-6\.2 53\.3\)/);
});
