// Sorts pubs into Cosy, Lively, Sports and Traditional from what their own websites say, with
// Claude through the Batch API at half price. Each pub is sorted once: the first run reads
// every pub with a description, and after that only pubs never sorted before (new pubs, or
// sites that didn't answer until now), so a week costs next to nothing. Every vibe must come
// with words quoted from the pub's page, and one whose quote isn't on the page is thrown away.
// Does nothing without an ANTHROPIC_API_KEY.
//
//   node read-vibes.mjs this-week.jsonl
//
// The model is OFFERS_MODEL (default claude-haiku-5-5), as for offers. Also needs
// SUPABASE_ACCESS_TOKEN and PROJECT_REF.
import { readFileSync } from 'node:fs';

import Anthropic from '@anthropic-ai/sdk';

import { jsonb, query } from './lib/db.mjs';
import { cost, DEFAULT_MODEL } from './lib/reader.mjs';
import { report } from './lib/report.mjs';
import { request, toSort, vibesFromMessage } from './lib/vibes.mjs';

const model = process.env.OFFERS_MODEL || DEFAULT_MODEL;
const MAX_PUBS = 3000; // a ceiling on one week's spend
const money = (d) => (d == null ? '' : d < 0.01 ? ' Cost under 1 cent.' : ` Cost about $${d.toFixed(2)}.`);
const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

report('### Cosy, Lively, Sports and Traditional');
if (!process.env.ANTHROPIC_API_KEY) {
  report('- Skipped: add an ANTHROPIC_API_KEY repository secret to sort pubs by their websites.');
  process.exit(0);
}
const [thisWeek] = process.argv.slice(2);
if (!thisWeek) throw new Error('Usage: node read-vibes.mjs this-week.jsonl');

const pubs = readFileSync(thisWeek, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
// Pubs already sorted (even those whose website said nothing clear) aren't read again.
const sorted = new Set((await query('select id from public.pubs where web_vibes_read_at is not null')).map((r) => r.id));
const pending = toSort(pubs, sorted).slice(0, MAX_PUBS);
if (pending.length === 0) {
  report(`- No new pubs to sort this week (${sorted.size} sorted already).`);
  process.exit(0);
}

const client = new Anthropic();
let batch = await client.messages.batches.create({
  requests: pending.map((p) => ({ custom_id: p.id, params: request(model, p) })),
});
console.log(`Batch ${batch.id}: ${pending.length} pubs`);
const deadline = Date.now() + 100 * 60_000;
while (batch.processing_status !== 'ended') {
  if (Date.now() > deadline) {
    await client.messages.batches.cancel(batch.id).catch(() => {});
    throw new Error(`Batch ${batch.id} wasn't done after 100 minutes, so nothing was saved. Next week's run tries these pubs again.`);
  }
  await new Promise((ok) => setTimeout(ok, 30_000));
  batch = await client.messages.batches.retrieve(batch.id);
}

const byId = new Map(pending.map((p) => [p.id, p]));
const rows = [];
const usage = { input_tokens: 0, output_tokens: 0 };
let failed = 0;
for await (const r of await client.messages.batches.results(batch.id)) {
  const pub = byId.get(r.custom_id);
  const row = r.result.type === 'succeeded' && pub ? vibesFromMessage(r.result.message, pub) : null;
  if (r.result.type === 'succeeded') {
    usage.input_tokens += r.result.message.usage.input_tokens;
    usage.output_tokens += r.result.message.usage.output_tokens;
  }
  if (row) rows.push(row);
  else failed++; // not saved, so tried again next week
}

let saved = 0;
for (let i = 0; i < rows.length; i += 500) {
  const [{ n: k }] = await query(`select private.save_web_vibes(${jsonb(rows.slice(i, i + 500))}) as n`);
  saved += k;
}

const tally = (v) => rows.filter((r) => r.vibes.includes(v)).length;
report(`- ${n(pending.length, 'pub')} sorted for the first time by ${model}; ${saved} saved: ` +
  `${tally('Traditional')} Traditional, ${tally('Cosy')} Cosy, ${tally('Lively')} Lively, ${tally('Sports')} Sports, ` +
  `${rows.filter((r) => r.vibes.length === 0).length} not clear from their website` +
  `${failed ? `; ${n(failed, 'pub')} couldn't be read and will be tried next week` : ''}.${money(cost(model, usage, { batch: true }))}`);
