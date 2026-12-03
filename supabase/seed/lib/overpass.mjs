// Queries to Overpass, OpenStreetMap's free query service. Its public servers are often busy,
// and then answer with an error page (sometimes marked as a success), so this tries each server
// in turn, waiting longer each time. Used by osm-pubs.mjs and osm-stations.mjs, tested in
// osm.test.mjs.
import { checkComplete } from './osm.mjs';

export const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/** What an Overpass error page says, on one line. */
export function overpassError(body) {
  const said = [...String(body).matchAll(/<strong[^>]*>\s*Error\s*<\/strong>\s*:?([\s\S]*?)<\/p>/gi)].map((m) => m[1]);
  const t = (said.length ? said.join(' ') : String(body).replace(/<(script|style|title)[\s\S]*?<\/\1>/gi, ' '))
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.slice(0, 200) || 'an empty answer';
}

const host = (url) => new URL(url).host;

/**
 * The answer to an Overpass query. Gives up after `attempts` tries (with the defaults, after
 * about 13 minutes of waiting between them), with an error that says what the last server said.
 */
export async function overpass(query, { attempts = 7, firstWaitMs = 15_000, log = console.log } = {}) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const url = SERVERS[attempt % SERVERS.length];
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'ratemyGuin-weekly/1.0 (+https://ratemyguin.com)' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(200_000), // the queries ask for at most 180 seconds
      });
      const body = await r.text();
      if (r.ok && !body.trimStart().startsWith('<')) {
        const json = JSON.parse(body);
        checkComplete(json);
        return json;
      }
      last = `${host(url)} ${r.status}: ${overpassError(body)}`;
    } catch (err) {
      last = `${host(url)}: ${err.message}`;
    }
    if (attempt === attempts - 1) break;
    const wait = Math.min(firstWaitMs * 2 ** attempt, 20 * firstWaitMs);
    log(`Overpass busy (${last}), trying again in ${Math.round(wait / 1000)}s`);
    await new Promise((ok) => setTimeout(ok, wait));
  }
  throw new Error(`OpenStreetMap's map servers were busy. The last said: ${last}`);
}
