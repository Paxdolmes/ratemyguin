// Polite web reading for the weekly jobs: identifies itself, respects robots.txt,
// times out quickly and only reads HTML.

export const UA = 'ratemyGuin-weekly/1.0 (+https://ratemyguin.com)';

// One request at a time to any one site, with a short pause between: many pubs share a
// chain's website (Greene King, Nicholson's…), and we shouldn't hammer it.
const hostTail = new Map();
async function politely(url, fn) {
  let host;
  try {
    host = new URL(url).host;
  } catch {
    return null;
  }
  const before = hostTail.get(host) ?? Promise.resolve();
  let release;
  const mine = new Promise((ok) => (release = ok));
  hostTail.set(host, before.then(() => mine));
  await before;
  try {
    return await fn();
  } finally {
    setTimeout(release, 300);
  }
}

export async function get(url, ms = 10_000) {
  return politely(url, async () => {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'text/html' },
        redirect: 'follow',
        signal: AbortSignal.timeout(ms),
      });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null;
      return { url: res.url, html: (await res.text()).slice(0, 800_000) };
    } catch {
      return null;
    }
  });
}

const robotsCache = new Map();

/** The Disallow rules that apply to us (for * or for ratemyGuin), from an origin's robots.txt. */
export function disallowRules(robotsTxt) {
  let applies = false;
  const rules = [];
  for (const line of robotsTxt.split('\n')) {
    const [k, ...v] = line.split(':');
    const key = k.trim().toLowerCase();
    const val = v.join(':').split('#')[0].trim();
    if (key === 'user-agent') applies = val === '*' || /ratemyguin/i.test(val);
    else if (applies && key === 'disallow' && val) rules.push(val);
  }
  return rules;
}

export async function allowed(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (!robotsCache.has(u.origin)) {
    robotsCache.set(u.origin, (async () => {
      try {
        const res = await fetch(`${u.origin}/robots.txt`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(6000) });
        return res.ok ? disallowRules(await res.text()) : [];
      } catch {
        return [];
      }
    })());
  }
  const rules = await robotsCache.get(u.origin);
  return !rules.some((d) => u.pathname.startsWith(d));
}

/** Readable text from a page: no scripts, styles or navigation, one line per block. */
export const text = (html) =>
  html
    .replace(/<(script|style|noscript|svg|nav|footer)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&pound;/g, '£').replace(/&#163;/g, '£')
    .replace(/&#8217;|&rsquo;|&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();

/** Every link on a page, made absolute, with its visible text. */
export function links(html, base) {
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      out.push({ url: new URL(m[1].trim(), base).href, label: text(m[2]).replace(/\s+/g, ' ').slice(0, 80) });
    } catch {
      // not a usable link
    }
  }
  for (const m of html.matchAll(/<iframe\b[^>]*?src\s*=\s*["']([^"']+)["']/gi)) {
    try {
      out.push({ url: new URL(m[1].trim(), base).href, label: '', frame: true });
    } catch {
      // not a usable frame
    }
  }
  return out;
}

/** Run fn over items with a few at a time. */
export async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}
