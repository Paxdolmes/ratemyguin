// Reads new offers off pubs' websites with Claude and adds them as offers "From the pub's
// website", with a link to the page, for four weeks (the weekly re-check renews them while the
// page still shows them). Only pubs whose pages changed since the last read are sent, through
// the Batch API at half price. Does nothing without an ANTHROPIC_API_KEY.
//
//   node read-offers.mjs this-week.jsonl last-read.jsonl   the weekly run; on success it copies
//                                                          this week's file over last-read.jsonl
//   node read-offers.mjs --check                           accuracy check against the 39 offers
//                                                          checked by hand in November
//
// The model is OFFERS_MODEL (default claude-haiku-5-5), and OFFERS_EFFORT (low, medium or
// high; default in lib/reader.mjs) sets how hard it thinks. The weekly run also needs
// SUPABASE_ACCESS_TOKEN and PROJECT_REF.
import { copyFileSync, existsSync, readFileSync } from 'node:fs';

import Anthropic from '@anthropic-ai/sdk';

import { jsonb, query } from './lib/db.mjs';
import { cost, DEFAULT_EFFORT, DEFAULT_MODEL, londonDate, offersFromMessage, request, score } from './lib/reader.mjs';
import { report } from './lib/report.mjs';
import { pool } from './lib/web.mjs';

const model = process.env.OFFERS_MODEL || DEFAULT_MODEL;
const effort = process.env.OFFERS_EFFORT || DEFAULT_EFFORT; // low, medium or high
const MAX_PUBS = 2500; // a ceiling on one week's spend
const money = (d) => (d == null ? '' : d < 0.01 ? ' Cost under 1 cent.' : ` Cost about $${d.toFixed(2)}.`);
const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const readJsonl = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

report('### New offers read by Claude');
if (!process.env.ANTHROPIC_API_KEY) {
  report('- Skipped: add an ANTHROPIC_API_KEY repository secret to read new offers each week.');
  process.exit(0);
}
const client = new Anthropic();

if (process.argv[2] === '--check') {
  // The pages from 3 November, and the offers a person found on them.
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/offers-2026-11-03.json', import.meta.url), 'utf8'));
  const found = new Map();
  const usage = { input_tokens: 0, output_tokens: 0 };
  await pool(fixture, 4, async (pub) => {
    const message = await client.messages.create(request(model, pub, 'Tuesday 3 November 2026', effort));
    usage.input_tokens += message.usage.input_tokens;
    usage.output_tokens += message.usage.output_tokens;
    found.set(pub.pub_id, offersFromMessage(message, pub));
  });
  const s = score(fixture, found);
  const share = Math.round((s.found / s.total) * 100);
  report(`- **${model}** (${effort} effort) found ${s.found} of the ${s.total} offers checked by hand in November (${share}%), ` +
    `${s.daysRight} of those on the right days.${money(cost(model, usage))}`);
  report(share >= 80 ? '- Good enough to run every week.' : '- Not good enough yet: try a more capable model with the OFFERS_MODEL variable.');
  if (s.missed.length) report(`- Missed: ${s.missed.join('; ')}`);
  if (s.extra.length) report(`- Also found (not in the hand-checked list, so check a few by eye): ${s.extra.join('; ')}`);
  process.exit(0);
}

const [thisWeek, lastRead] = process.argv.slice(2);
if (!thisWeek || !lastRead) throw new Error('Usage: node read-offers.mjs this-week.jsonl last-read.jsonl');
const pubs = readJsonl(thisWeek);
const before = new Map((existsSync(lastRead) ? readJsonl(lastRead) : []).map((p) => [p.id, p.hash]));
const changed = pubs.filter((p) => p.pages?.length && before.get(p.id) !== p.hash).slice(0, MAX_PUBS);
if (changed.length === 0) {
  report('- No pub pages changed since the last read.');
  process.exit(0);
}

const today = londonDate();
let batch = await client.messages.batches.create({
  requests: changed.map((p) => ({ custom_id: p.id, params: request(model, p, today, effort) })),
});
console.log(`Batch ${batch.id}: ${changed.length} pubs`);
const deadline = Date.now() + 100 * 60_000;
while (batch.processing_status !== 'ended') {
  if (Date.now() > deadline) {
    await client.messages.batches.cancel(batch.id).catch(() => {});
    throw new Error(`Batch ${batch.id} wasn't done after 100 minutes, so nothing was added. Next week's run tries these pubs again.`);
  }
  await new Promise((ok) => setTimeout(ok, 30_000));
  batch = await client.messages.batches.retrieve(batch.id);
}

const byId = new Map(changed.map((p) => [p.id, p]));
const rows = [];
const usage = { input_tokens: 0, output_tokens: 0 };
let failed = 0;
for await (const r of await client.messages.batches.results(batch.id)) {
  if (r.result.type !== 'succeeded') {
    failed++;
    continue;
  }
  usage.input_tokens += r.result.message.usage.input_tokens;
  usage.output_tokens += r.result.message.usage.output_tokens;
  const pub = byId.get(r.custom_id);
  if (pub) rows.push(...offersFromMessage(r.result.message, pub));
}

let added = 0;
for (let i = 0; i < rows.length; i += 200) {
  const [{ n }] = await query(`select private.add_web_offers(${jsonb(rows.slice(i, i + 200))}) as n`);
  added += n;
}
// Remember what was read, so next week only changed pages are sent.
copyFileSync(thisWeek, lastRead);
report(`- ${n(changed.length, 'pub')} with changed pages read by ${model}: ${n(rows.length, 'offer')} found, ` +
  `${added} new to us and added for four weeks${failed ? `; ${n(failed, 'pub')} couldn't be read` : ''}.${money(cost(model, usage, { batch: true }))}`);
