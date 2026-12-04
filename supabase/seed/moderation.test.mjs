import assert from 'node:assert/strict';
import { test } from 'node:test';

import { escape, reportEmail } from './lib/moderation.mjs';

const report = (over = {}) => ({
  reported_at: '2026-12-04T09:00:00Z',
  reason: 'offensive',
  detail: null,
  rating_id: '00000000-0000-0000-0000-0000000000a1',
  pub_id: '00000000-0000-0000-0000-0000000000b1',
  pub_name: 'The Bell',
  note: 'Awful pint',
  has_photo: false,
  note_hidden: false,
  photo_hidden: false,
  removed: false,
  reports: 1,
  ...over,
});

test('no reports, no email', () => {
  assert.equal(reportEmail([]), null);
});

test('one block per rating, with every reason, its status and how to take it down', () => {
  const mail = reportEmail([
    report({ detail: 'Rude about the barman' }),
    report({ reason: 'fake', reports: 2, note_hidden: true }),
    report({ rating_id: '00000000-0000-0000-0000-0000000000a2', pub_name: 'The Crown', note: null, has_photo: true, reason: 'photo' }),
  ]);
  assert.equal(mail.subject, '2 reported ratings to look at');
  assert.match(mail.html, /The Bell<\/a><\/b>\. Reported 2 times in all\. Hidden until you look: the note\./);
  assert.match(mail.html, /<li>Offensive: “Rude about the barman”<\/li><li>Fake<\/li>/);
  assert.match(mail.html, /The Crown<\/a><\/b>\. Reported 1 time in all\. Still showing\./);
  assert.match(mail.html, /No note\.<\/p><p>It has a photo\./);
  assert.match(mail.html, /actions\/workflows\/moderate\.yml/);
  assert.match(reportEmail([report()]).subject, /^1 reported rating to look at$/);
});

test("what people wrote can't change the email", () => {
  const mail = reportEmail([report({ note: '<a href="https://evil.example">click</a>', detail: '"><script>x</script>', pub_name: 'The <b>Bell</b>' })]);
  assert.ok(!mail.html.includes('<a href="https://evil.example">'));
  assert.ok(!mail.html.includes('<script>'));
  assert.match(mail.html, /&lt;a href=&quot;https:\/\/evil\.example&quot;&gt;click&lt;\/a&gt;/);
  assert.equal(escape(`<&>"'`), '&lt;&amp;&gt;&quot;&#39;');
});
