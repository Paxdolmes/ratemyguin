import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { busyReport, isBusy, isVibe } from './vibes.ts';

const NOW = Date.parse('2026-12-03T21:00:00Z');
const ago = (mins: number) => new Date(NOW - mins * 60_000).toISOString();

test('how busy, and how long ago someone said so', () => {
  assert.equal(busyReport('busy', ago(20), NOW), 'Busy · reported 20 min ago');
  assert.equal(busyReport('packed', ago(0), NOW), 'Packed · reported just now');
  assert.equal(busyReport('quiet', ago(-2), NOW), 'Quiet · reported just now'); // the phone's clock is a little behind
  assert.equal(busyReport('steady', ago(75), NOW), 'Steady · reported over an hour ago');
});

test('nothing to show without a report from the last two hours', () => {
  assert.equal(busyReport('busy', ago(120), NOW), null);
  assert.equal(busyReport(null, ago(5), NOW), null);
  assert.equal(busyReport('busy', null, NOW), null);
  assert.equal(busyReport('heaving', ago(5), NOW), null);
  assert.equal(busyReport('toString', ago(5), NOW), null);
});

test('only the four vibes and four answers we know', () => {
  assert.ok(isVibe('Cosy') && !isVibe('cosy') && !isVibe('Smoky') && !isVibe(null));
  assert.ok(isBusy('packed') && !isBusy('Packed') && !isBusy('constructor'));
});

test('the website has the same copy', () => {
  const app = readFileSync(new URL('./vibes.ts', import.meta.url), 'utf8');
  const web = readFileSync(new URL('../../../web/lib/vibes.ts', import.meta.url), 'utf8');
  assert.equal(web, app, 'Copy mobile/src/domain/vibes.ts over web/lib/vibes.ts');
});
