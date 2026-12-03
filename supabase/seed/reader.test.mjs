import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cost, offersFromMessage, request, sameOffer, SCHEMA, score } from './lib/reader.mjs';

const pub = {
  id: '00000000-0000-0000-0000-0000000000a1',
  name: 'The Bell',
  city: 'London',
  pages: [
    { url: 'https://thebell.example/', text: 'Wing Wednesday: 10 wings £8' },
    { url: 'https://thebell.example/offers', text: 'Pie and a pint £15 every Thursday' },
  ],
};

const reply = (offers, extra = {}) => ({
  stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ offers }) }],
  usage: { input_tokens: 900, output_tokens: 120 },
  ...extra,
});

test('the request sends every page with its address and asks for JSON', () => {
  const r = request('claude-haiku-5-5', pub, 'Wednesday 2 December 2026');
  assert.equal(r.model, 'claude-haiku-5-5');
  assert.deepEqual(r.output_config.format, { type: 'json_schema', schema: SCHEMA });
  assert.equal(r.output_config.effort, 'low');
  assert.equal(request('claude-haiku-5-5', pub, 'Wednesday 2 December 2026', 'medium').output_config.effort, 'medium');
  const text = r.messages[0].content;
  assert.match(text, /^Today is Wednesday 2 December 2026\./);
  assert.match(text, /Pub: The Bell, London/);
  assert.match(text, /Page: https:\/\/thebell\.example\/offers\nPie and a pint £15/);
  assert.deepEqual(SCHEMA.properties.offers.items.required, ['kind', 'title', 'details', 'days', 'source_url']);
});

test('offers come out of the text block, checked', () => {
  const got = offersFromMessage(reply([
    { kind: 'food', title: 'Pie and a pint for £15', details: '', days: [4], source_url: 'https://thebell.example/offers' },
    { kind: 'food', title: '10 wings for £8', details: 'Wednesdays from 5pm', days: [3], source_url: 'https://thebell.example/' },
    { kind: 'pint', title: 'Bottomless prosecco brunch', details: '', days: [6], source_url: 'https://thebell.example/' },
    { kind: 'food', title: 'Steak night', details: '', days: [5], source_url: 'https://elsewhere.example/' },
  ]), pub);
  assert.deepEqual(got.map((o) => o.title), ['Pie and a pint for £15', '10 wings for £8']);
  assert.equal(got[0].pub_id, pub.id);
  assert.equal(got[0].details, null);
});

test('refusals, cut-off replies and broken JSON give nothing', () => {
  const offer = { kind: 'food', title: 'Pie and a pint for £15', details: '', days: [4], source_url: 'https://thebell.example/offers' };
  assert.deepEqual(offersFromMessage(reply([offer], { stop_reason: 'refusal' }), pub), []);
  assert.deepEqual(offersFromMessage(reply([offer], { stop_reason: 'max_tokens' }), pub), []);
  assert.deepEqual(offersFromMessage({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"offers": [' }] }, pub), []);
  assert.deepEqual(offersFromMessage(null, pub), []);
});

test('at most six offers a pub a week', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ kind: 'food', title: `Deal number ${i} for £${i + 5}`, details: '', days: [1], source_url: 'https://thebell.example/' }));
  assert.equal(offersFromMessage(reply(many), pub).length, 6);
});

test('the accuracy check matches offers worded differently', () => {
  assert.ok(sameOffer({ title: 'A kilo of wings for £14' }, { title: '1kg of chicken wings, £14' }));
  assert.ok(sameOffer({ title: 'Pie & a pint for £15' }, { title: 'Pie and a pint for £15' }));
  assert.ok(!sameOffer({ title: 'Pie and a pint for £15' }, { title: 'Pie and a pint for £12' }));
  const expected = [{ pub_id: 'p1', name: 'The Bell', offers: [
    { title: 'Pie and a pint for £15', days: [4] },
    { title: '£5 pints on Thursdays', days: [4] },
  ] }];
  const found = new Map([['p1', [
    { title: 'Pie & a pint, £15', days: [4] },
    { title: 'Quiz night prize £50', days: [2] },
  ]]]);
  const s = score(expected, found);
  assert.equal(s.total, 2);
  assert.equal(s.found, 1);
  assert.equal(s.daysRight, 1);
  assert.deepEqual(s.missed, ['The Bell: £5 pints on Thursdays']);
  assert.deepEqual(s.extra, ['The Bell: Quiz night prize £50']);
});

test('cost is worked out from tokens, half price in a batch', () => {
  const usage = { input_tokens: 1_000_000, output_tokens: 100_000 };
  assert.equal(cost('claude-haiku-5-5', usage), 0.15);
  assert.equal(cost('claude-opus-5-5', usage, { batch: true }), 3);
  assert.equal(cost('some-other-model', usage), null);
});
