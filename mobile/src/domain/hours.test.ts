import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { clock, localTime, openState, parseHours, weekLines } from './hours.ts';

const PUB = 'Mo-Th 12:00-23:00; Fr,Sa 12:00-01:00; Su 12:00-22:30';
const label = (hours: string, iso: string) => openState(parseHours(hours), new Date(iso))?.label ?? null;

// 3 December 2026 is a Thursday, in winter (GMT).
test('open now, and when it closes', () => {
  assert.equal(label(PUB, '2026-12-03T20:00:00Z'), 'Open now · closes 11pm');
  assert.equal(label(PUB, '2026-12-03T22:15:00Z'), 'Closing soon · 11pm');
  assert.equal(label(PUB, '2026-12-04T21:00:00Z'), 'Open now · closes 1am'); // Friday, open late
  assert.equal(label(PUB, '2026-12-05T00:30:00Z'), 'Closing soon · 1am'); // still Friday night
});

test('closed, and when it opens', () => {
  assert.equal(label(PUB, '2026-12-03T10:00:00Z'), 'Closed · opens 12pm');
  assert.equal(label(PUB, '2026-12-03T23:30:00Z'), 'Closed · opens tomorrow 12pm');
  assert.equal(label('Mo-Fr 12:00-15:00,17:00-23:00', '2026-12-03T16:00:00Z'), 'Closed · opens 5pm');
  assert.equal(label('Mo-Fr 16:00-23:00; Sa,Su off', '2026-12-05T13:00:00Z'), 'Closed · opens Mon 4pm');
  assert.equal(label('Mo-Su off', '2026-12-05T13:00:00Z'), 'Closed');
});

test('British Summer Time', () => {
  assert.deepEqual(localTime(new Date('2026-07-01T21:30:00Z')), { year: 2026, month: 7, date: 1, day: 2, minutes: 22 * 60 + 30 });
  assert.equal(label('Mo-Su 12:00-23:00', '2026-07-01T21:30:00Z'), 'Closing soon · 11pm');
  assert.equal(label('Mo-Su 12:00-23:00', '2026-07-01T22:30:00Z'), 'Closed · opens tomorrow 12pm');
  // The clocks go forward at 01:00 GMT on the last Sunday in March (29 March 2026)...
  assert.equal(localTime(new Date('2026-03-29T00:30:00Z')).minutes, 30);
  assert.equal(localTime(new Date('2026-03-29T01:30:00Z')).minutes, 150);
  // ...and back on the last Sunday in October (25 October 2026).
  assert.equal(localTime(new Date('2026-10-25T00:30:00Z')).minutes, 90);
  assert.equal(localTime(new Date('2026-10-25T01:30:00Z')).minutes, 90);
});

test('every day, 24 hours, and special dates', () => {
  assert.equal(label('12:00–23:00', '2026-12-06T13:00:00Z'), 'Open now · closes 11pm'); // a long dash, as phones type it
  assert.equal(label('24/7', '2026-12-03T04:00:00Z'), 'Open 24 hours');
  assert.equal(label('Mo-Su 12:00-23:00; Dec 25 off', '2026-12-25T14:00:00Z'), 'Closed · opens tomorrow 12pm');
  assert.equal(label('Mo-Su 12:00-23:00; Dec 25 off', '2026-12-24T14:00:00Z'), 'Open now · closes 11pm');
  assert.equal(label('Mo-Su 12:00-23:00; Dec 24 12:00-18:00', '2026-12-24T14:00:00Z'), 'Open now · closes 6pm');
});

test('a late night that runs on into the next morning', () => {
  assert.equal(label('Fr 12:00-24:00; Sa 00:00-02:00,12:00-23:00', '2026-12-04T23:00:00Z'), 'Open now · closes 2am');
});

test('the ways people write it', () => {
  assert.deepEqual(parseHours('Mon-Fri 12:00-23:00')?.week[0], [{ from: 720, to: 1380 }]);
  assert.deepEqual(parseHours('Monday-Friday 12:00-23:00')?.week[4], [{ from: 720, to: 1380 }]);
  assert.deepEqual(parseHours('mo-fr 12:00 - 23:00; SA,SU 11:00-23:30')?.week[5], [{ from: 660, to: 1410 }]);
  assert.deepEqual(parseHours('Mo-Th 12:00-23:00, Fr-Sa 12:00-00:00')?.week[4], [{ from: 720, to: 1440 }]);
  assert.deepEqual(parseHours('Mo-Su 12:00-23:00; Mo off')?.week[0], []);
  assert.deepEqual(parseHours('Su,PH 12:00-22:30; PH off')?.week[6], [{ from: 720, to: 1350 }]);
  assert.deepEqual(parseHours('Fr-Mo 18:00-23:00')?.week.map((d) => d.length), [1, 0, 0, 0, 1, 1, 1]);
  assert.deepEqual(parseHours('Mo-Su 12:00-16:00, 15:00-23:00')?.week[2], [{ from: 720, to: 1380 }]);
});

test("anything else isn't guessed at", () => {
  for (const text of ['Mo-Fr 12:00-23:00 "kitchen until 9"', 'sunrise-sunset', 'by appointment', 'Mo-Fr', 'Jan-Mar Mo-Su 12:00-22:00', 'Mo-Fr 12:00-23:00 || "ring the bell"', '', null]) {
    assert.equal(parseHours(text), null, String(text));
  }
});

test('the week in a few lines', () => {
  assert.deepEqual(weekLines(parseHours(PUB)!), [
    { days: 'Mon–Thu', times: '12pm–11pm' },
    { days: 'Fri–Sat', times: '12pm–1am' },
    { days: 'Sun', times: '12pm–10:30pm' },
  ]);
  assert.deepEqual(weekLines(parseHours('12:00-23:00')!), [{ days: 'Every day', times: '12pm–11pm' }]);
  assert.deepEqual(weekLines(parseHours('24/7')!), [{ days: 'Every day', times: '24 hours' }]);
  assert.deepEqual(weekLines(parseHours('Mo off; Tu-Su 12:00-23:00')!)[0], { days: 'Mon', times: 'Closed' });
  assert.equal(clock(0), 'midnight');
  assert.equal(clock(690), '11:30am');
  assert.equal(clock(720), '12pm');
  assert.equal(clock(1500), '1am');
});

test('the website has the same copy', () => {
  const app = readFileSync(new URL('./hours.ts', import.meta.url), 'utf8');
  const web = readFileSync(new URL('../../../web/lib/hours.ts', import.meta.url), 'utf8');
  assert.equal(web, app, 'Copy mobile/src/domain/hours.ts over web/lib/hours.ts');
});
