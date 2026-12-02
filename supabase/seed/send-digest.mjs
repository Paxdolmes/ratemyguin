// Weekly: sends the push digest ("This week in London: 3 new offers and 1 new pub on the map")
// to phones that switched it on, through Expo's push service (free). Phones that have
// uninstalled the app are forgotten. Only sends when there is news.
// Usage: SUPABASE_ACCESS_TOKEN=… PROJECT_REF=… node send-digest.mjs
// Optional: EXPO_ACCESS_TOKEN, if push security is turned on for the Expo project.
import { lit, query } from './lib/db.mjs';
import { report } from './lib/report.mjs';

const EXPO = process.env.EXPO_PUSH_URL ?? 'https://exp.host/--/api/v2/push/send';

/** Expo push messages, 100 to a request as Expo asks. Tapping one opens Offers near me. */
export function pushBatches(rows) {
  const messages = rows.map((r) => ({ to: r.token, title: r.title, body: r.body, sound: 'default', data: { path: '/offers' } }));
  const out = [];
  for (let i = 0; i < messages.length; i += 100) out.push(messages.slice(i, i + 100));
  return out;
}

/** Tokens Expo says no longer reach a phone. */
export const goneTokens = (messages, tickets) =>
  tickets.flatMap((t, i) => (t?.status === 'error' && t.details?.error === 'DeviceNotRegistered' ? [messages[i].to] : []));

async function main() {
  report('### Weekly push digest');
  const rows = await query('select token, title, body from private.weekly_digest()');
  if (rows.length === 0) {
    report('- No news this week (or nobody has switched the digest on), so nothing was sent.');
    return;
  }
  let sent = 0;
  let failed = 0;
  const gone = [];
  for (const messages of pushBatches(rows)) {
    const res = await fetch(EXPO, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(process.env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(messages),
    });
    if (!res.ok) {
      failed += messages.length;
      console.log(`Expo ${res.status}: ${(await res.text()).slice(0, 300)}`);
      continue;
    }
    const tickets = (await res.json()).data ?? [];
    sent += tickets.filter((t) => t.status === 'ok').length;
    failed += tickets.filter((t) => t.status !== 'ok').length;
    gone.push(...goneTokens(messages, tickets));
  }
  if (gone.length) await query(`delete from public.push_tokens where token in (${gone.map(lit).join(',')})`);
  report(`- Sent to ${sent} ${sent === 1 ? 'phone' : 'phones'}${failed ? `; ${failed} failed` : ''}${gone.length ? `; ${gone.length} uninstalled, so forgotten` : ''}.`);
  if (failed && !sent) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
