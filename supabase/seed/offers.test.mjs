import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { cleanOffer, findBookingLink, offerStillShown } from './lib/offers.mjs';
import { disallowRules, text } from './lib/web.mjs';

// The 39 offers checked by hand on 3 November 2026, with the pages they came from.
const november = JSON.parse(readFileSync(new URL('./fixtures/offers-2026-11-03.json', import.meta.url), 'utf8'));

test('every November offer is found again on its own page', () => {
  let found = 0;
  let total = 0;
  for (const pub of november) {
    for (const o of pub.offers) {
      const page = pub.pages.find((p) => p.url.replace(/\/$/, '') === o.source_url.replace(/\/$/, ''));
      total++;
      if (offerStillShown(o, page.text)) found++;
    }
  }
  assert.equal(total, 39);
  assert.equal(found, 39);
});

test('prices and days must match exactly', () => {
  const offer = { title: '£5 pints on Thursdays' };
  assert.ok(offerStillShown(offer, 'Every Thursday: £5.00 pints of Guinness'));
  assert.ok(!offerStillShown(offer, 'Every Thursday: £5.50 pints'), '£5 is not £5.50');
  assert.ok(!offerStillShown(offer, 'Every Thursday: £50 pint jugs'), '£5 is not £50');
  assert.ok(!offerStillShown(offer, '£5 pints on Tuesdays'), 'the day changed');
  assert.ok(!offerStillShown({ title: '50% off food on Mondays' }, '150% more food on Mondays'), '50% is not 150%');
  assert.ok(offerStillShown({ title: '50% off food on Mondays' }, 'MONDAYS - 50 % OFF ALL FOOD'));
  assert.ok(!offerStillShown({ title: 'Happy hour, 4 to 7pm' }, 'Live music on Fridays'));
  assert.ok(!offerStillShown({ title: '' }, 'anything'));
});

test('booking links: booking systems first, then the pub\'s own booking page', () => {
  const base = 'https://thebell.example/';
  assert.equal(
    findBookingLink('<a href="/book-a-table">Book a table</a> <a href="https://www.opentable.co.uk/r/the-bell-london?ref=1">Reserve</a>', base),
    'https://www.opentable.co.uk/r/the-bell-london?ref=1',
  );
  assert.equal(findBookingLink('<a href="/reservations/">Book a table</a>', base), 'https://thebell.example/reservations/');
  assert.equal(findBookingLink('<iframe src="https://widget.resdiary.com/TheBell/Book"></iframe>', base), 'https://widget.resdiary.com/TheBell/Book');
  assert.equal(findBookingLink('<a href="/quiz">Book tickets for the quiz</a> <a href="/rooms">Book a room</a>', base), null);
  assert.equal(findBookingLink('<a href="mailto:hi@thebell.example">Reservations</a>', base), null);
  assert.equal(findBookingLink('<p>No links here</p>', base), null);
});

test('offers read by Claude are checked before they go in', () => {
  const urls = ['https://thebell.example/offers'];
  const good = { kind: 'food', title: ' Pie and a pint  for £15 ', details: 'Every Thursday', days: [4, 4], source_url: urls[0] };
  assert.deepEqual(cleanOffer(good, urls), { kind: 'food', title: 'Pie and a pint for £15', details: 'Every Thursday', days: [4], source_url: urls[0] });
  assert.equal(cleanOffer({ ...good, title: 'Bottomless brunch' }, urls), null, 'irresponsible');
  assert.equal(cleanOffer({ ...good, title: 'Buy 2 get 1 free on pints' }, urls), null, 'irresponsible');
  assert.equal(cleanOffer({ ...good, days: [7] }, urls), null, 'no such day');
  assert.equal(cleanOffer({ ...good, kind: 'cocktail' }, urls), null, 'unknown kind');
  assert.equal(cleanOffer({ ...good, source_url: 'https://elsewhere.example/' }, urls), null, 'must come from a page we read');
  assert.equal(cleanOffer({ ...good, title: 'x'.repeat(61) }, urls), null, 'too long');
});

test('robots.txt rules for us and for everyone', () => {
  const rules = disallowRules('User-agent: Googlebot\nDisallow: /g\n\nUser-agent: *\nDisallow: /private # staff only\nDisallow:\n');
  assert.deepEqual(rules, ['/private']);
});

test('page text keeps prices and drops scripts', () => {
  assert.equal(text('<p>Pie &amp; a pint&nbsp;&pound;15</p><script>var x = 1</script>'), 'Pie & a pint £15');
});
