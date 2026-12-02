import assert from 'node:assert/strict';
import { test } from 'node:test';

import { goneTokens, pushBatches } from './send-digest.mjs';

test('digest messages go 100 to a request and open Offers near me', () => {
  const rows = Array.from({ length: 205 }, (_, i) => ({ token: `ExponentPushToken[${i}]`, title: 'This week in London', body: '3 new offers.' }));
  const batches = pushBatches(rows);
  assert.deepEqual(batches.map((b) => b.length), [100, 100, 5]);
  assert.deepEqual(batches[0][0], { to: 'ExponentPushToken[0]', title: 'This week in London', body: '3 new offers.', sound: 'default', data: { path: '/offers' } });
});

test('phones that uninstalled the app are forgotten, other errors are not', () => {
  const messages = [{ to: 'a' }, { to: 'b' }, { to: 'c' }];
  const tickets = [
    { status: 'ok', id: '1' },
    { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
    { status: 'error', message: 'too big', details: { error: 'MessageTooBig' } },
  ];
  assert.deepEqual(goneTokens(messages, tickets), ['b']);
});
