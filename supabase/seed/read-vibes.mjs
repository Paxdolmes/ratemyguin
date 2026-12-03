// Sorts pubs into Cosy, Lively, Sports and Traditional from what their own websites say, with
// Claude through the Batch API at half price. Only pubs whose description changed since the
// last read are sent, so after the first run a week costs very little. Every vibe must come
// with words quoted from the pub's page, and one whose quote isn't on the page is thrown away.
// Does nothing without an ANTHROPIC_API_KEY.
//
//   node read-vibes.mjs this-week.jsonl last-read.jsonl   on success, copies this week's file
//                                                         over last-read.jsonl
//
// The model is OFFERS_MODEL (default claude-haiku-5-5), as for offers. Also needs
// SUPABASE_ACCESS_TOKEN and PROJECT_REF.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

import Anthropic from '@anthropic-ai/sdk';

import { jsonb, query } from './lib/db.mjs';
import { cost, DEFAULT_MODEL } from './lib/reader.mjs';
import { report } from './lib/report.mjs';
import { request, vibesFromMessage } from './lib/vibes.mjs';

const model = process.env.OFFERS_MODEL || DEFAULT_MODEL;
const MAX_PUBS = 3000; // a ceiling on one week's spend
const money = (d) => (d == null ? '' : d < 0.01 ? ' Cost under 1 cent.' : ` Cost about $${d.toFixed(2)}.`);
const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const readJsonl = (f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

report('### Cosy, Lively, Sports and Traditional');
if (!process.env.ANTHROPIC_API_KEY) {
  report("- Skipped: add an ANTHROPIC_API_KEY repository secret to sort pubs by their websites.");
  process.exit(0);
}
const [thisWeek, lastRead] = process.argv.slice(2);
if (!thisWeek || !lastRead) throw new Error('Usage: node read-vibes.mjs this-week.jsonl last-read.jsonl');

const pubs = readJsonl(thisWeek);
const before = new Map((existsSync(lastRead) ? readJsonl(lastRead) : []).map((p) => [p.id, p.about_hash]));
const changed = pubs.filter((p) => p.about && before.get(p.id) !== p.about_hash).slice(0, MAX_PUBS);
if (changed.length === 0) {
  report("- No pub's description changed since the last read.");
  process.exit(0);
}

const client = new Anthropic();
let batch = await client.messages.batches.create({
  requests: changed.map((p) => ({ custom_id: p.id, params: request(model, p) })),
});
console.log(`Batch ${batch.id}: ${changed.length} pubs`);
const deadline = Date.now() + 100 * 60_000;
while (batch.processing_status !== 'ended') {
  if (Date.now() > deadline) {
    await client.messages.batches.cancel(batch.id).catch(() => {});
    throw new Error(`Batch ${batch.id} wasn't done after 100 minutes, so nothing was saved. Next week's run tries these pubs again.`);
  }
  await new Promise((ok) => setTimeout(ok, 30_000));
  batch = await client.messages.batches.retrieve(batch.id);
}

const byId = new Map(changed.map((p) => [p.id, p]));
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
  else failed++;
}

let saved = 0;
for (let i = 0; i < rows.length; i += 500) {
  const [{ n: k }] = await query(`select private.save_web_vibes(${jsonb(rows.slice(i, i + 500))}) as n`);
  saved += k;
}
// Remember what was read, so next week only changed descriptions are sent. Pubs that couldn't
// be read are left out, so they're tried again.
if (failed === 0) copyFileSync(thisWeek, lastRead);
else {
  const done = new Set(rows.map((r) => r.pub_id));
  const keep = pubs.map((p) => (byId.has(p.id) && !done.has(p.id) ? { ...p, about_hash: before.get(p.id) ?? null } : p));
  writeFileSync(lastRead, keep.map((p) => JSON.stringify(p)).join('\n'));
}

const tally = (v) => rows.filter((r) => r.vibes.includes(v)).length;
report(`- ${n(changed.length, 'pub')} with new or changed descriptions read by ${model}; ${saved} saved: ` +
  `${tally('Traditional')} Traditional, ${tally('Cosy')} Cosy, ${tally('Lively')} Lively, ${tally('Sports')} Sports, ` +
  `${rows.filter((r) => r.vibes.length === 0).length} not clear from their website` +
  `${failed ? `; ${n(failed, 'pub')} couldn't be read and will be tried next week` : ''}.${money(cost(model, usage, { batch: true }))}`);
