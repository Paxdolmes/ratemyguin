import assert from 'node:assert/strict';
import { test } from 'node:test';

import { aboutText, metaDescription, request, SCHEMA, toSort, vibesFromMessage } from './lib/vibes.mjs';

const pub = {
  id: '00000000-0000-0000-0000-0000000000b1',
  name: 'The Bell',
  city: 'London',
  about: 'A proper traditional pub, est. 1856.\nRoaring log fires all winter long\nAll the big games on our 6 screens',
};

const reply = (vibes, extra = {}) => ({
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: JSON.stringify({ vibes }) }],
  usage: { input_tokens: 400, output_tokens: 60 },
  ...extra,
});

test('the description and the lines about what a pub is like are kept, the rest dropped', () => {
  const html = `<head><meta name="description" content="Historic riverside pub &amp; kitchen"><meta property="og:description" content='Historic riverside pub &amp; kitchen'></head>`;
  assert.deepEqual(metaDescription(html), ['Historic riverside pub & kitchen']);
  const about = aboutText(['Historic riverside pub'], ['Opening times\nCosy snug with an open fire\nBook now\nLive music every Saturday night\nSky and TNT Sports on four screens\nAllergen info']);
  assert.equal(about, 'Historic riverside pub\nCosy snug with an open fire\nLive music every Saturday night\nSky and TNT Sports on four screens');
  assert.ok(aboutText([], ['x'.repeat(100) + ' cosy\n'.repeat(1)]).length <= 2000);
  assert.ok(aboutText([], [Array.from({ length: 200 }, (_, i) => `Live music night ${i}`).join('\n')]).length <= 2000);
});

test('the request sends the description and asks for JSON', () => {
  const r = request('claude-haiku-5-5', pub);
  assert.equal(r.model, 'claude-haiku-5-5');
  assert.deepEqual(r.output_config.format, { type: 'json_schema', schema: SCHEMA });
  assert.match(r.messages[0].content, /^Pub: The Bell, London\n\nA proper traditional pub/);
});

test('a vibe counts only with a quote that is really on the page', () => {
  const got = vibesFromMessage(
    reply([
      { vibe: 'Traditional', quote: 'A proper traditional pub' },
      { vibe: 'Cosy', quote: 'roaring log fires  all winter' }, // spacing and case don't matter
      { vibe: 'Lively', quote: 'Famous for its legendary parties' }, // not on the page: dropped
      { vibe: 'Sports', quote: 'All the big games on our 6 screens' },
      { vibe: 'Sports', quote: 'big games' }, // one quote a vibe
      { vibe: 'Smoky', quote: 'est. 1856' }, // not a vibe we have
    ]),
    pub,
  );
  assert.deepEqual(got, {
    pub_id: pub.id,
    vibes: ['Cosy', 'Sports', 'Traditional'],
    quotes: { Traditional: 'A proper traditional pub', Cosy: 'roaring log fires  all winter', Sports: 'All the big games on our 6 screens' },
  });
});

test("nothing clear means no vibes; a reply that can't be used means none saved", () => {
  assert.deepEqual(vibesFromMessage(reply([]), pub), { pub_id: pub.id, vibes: [], quotes: {} });
  assert.equal(vibesFromMessage(reply([], { stop_reason: 'max_tokens' }), pub), null);
  assert.equal(vibesFromMessage({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'not json' }] }, pub), null);
  assert.equal(vibesFromMessage(null, pub), null);
});

test('each pub is sorted once: only pubs with a description that were never sorted', () => {
  const pubs = [
    { id: 'a', about: 'Cosy snug' }, // sorted last week: not again, even if its site changed
    { id: 'b', about: 'Live music every Friday' }, // new this week
    { id: 'c', about: '' }, // no description yet
    { id: 'd' }, // site didn't answer
  ];
  assert.deepEqual(toSort(pubs, new Set(['a'])).map((p) => p.id), ['b']);
  assert.deepEqual(toSort(pubs, new Set()).map((p) => p.id), ['a', 'b']);
});
