// App Store screenshots: the app's own screens in demo mode (made-up pubs with ratings, so the
// league tables aren't empty), rendered from the web build at the 6.7" and 6.9" iPhone size
// Apple asks for (1290 x 2796).
//
//   npx expo export --platform web --output-dir /tmp/web   (with no EXPO_PUBLIC_SUPABASE_* set)
//   node scripts/store-screenshots.mjs /tmp/web store/screenshots
//
// The App Store listing leaves out the Guinness name, so a screen showing it is left out too, and
// the pub page's one line of small print saying the award isn't Guinness's is hidden.
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const [webDir, outDir] = process.argv.slice(2).map((p) => resolve(p));
if (!webDir || !outDir) throw new Error('Usage: node scripts/store-screenshots.mjs <web build> <out dir>');
mkdirSync(outDir, { recursive: true });

// The web build is a single-page app: any route that isn't a file gets index.html.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  let file = join(webDir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(webDir) || !existsSync(file) || statSync(file).isDirectory()) file = join(webDir, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, ok));
const base = `http://localhost:${server.address().port}`;

// In the order they appear on the App Store.
const SHOTS = [
  { name: '1-discover', path: '/discover' },
  { name: '2-pub', path: '/pub/p1', hide: ['Independent award'] },
  { name: '3-rate', path: '/rate/p1' },
  { name: '4-pint-card', path: '/card/d1' },
  { name: '5-passport', path: '/passport' },
];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 430, height: 932 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  geolocation: { latitude: 51.4802, longitude: -0.1953 }, // Fulham, where the demo pubs are
  permissions: ['geolocation'],
});
// A Friday evening, so pubs show as open.
await context.clock.setFixedTime(new Date('2026-12-04T19:30:00Z'));
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
for (const shot of SHOTS) {
  await page.goto(base + shot.path, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000); // fonts
  if (await page.locator('.leaflet-container').count()) {
    // The web build's map: wait for its tiles, and hide the zoom buttons the iPhone app doesn't
    // have (the map credit stays).
    await page.waitForFunction(() => document.querySelectorAll('.leaflet-tile-loaded').length >= 4, null, { timeout: 30000 })
      .catch(() => console.warn(`${shot.name}: the map tiles didn't load`));
    await page.addStyleTag({ content: '.leaflet-control-zoom { display: none !important; }' });
    await page.waitForTimeout(1000);
  }
  for (const text of shot.hide ?? []) {
    await page.getByText(text, { exact: false }).evaluateAll((els) => els.forEach((el) => (el.style.visibility = 'hidden')));
  }
  const visible = await page.evaluate(() => document.body.innerText);
  const shown = visible.split('\n').filter((l) => /guinness/i.test(l) && !l.includes('Independent award'));
  if (shown.length) console.warn(`${shot.name}: the page text mentions Guinness (${shown[0].slice(0, 60)}); check it's off screen`);
  await page.screenshot({ path: join(outDir, `${shot.name}.png`) });
  console.log(`${shot.name}.png`);
}
await browser.close();
server.close();
if (problems.length) console.warn(`Page errors: ${problems.join('; ').slice(0, 300)}`);
