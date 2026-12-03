// What a pub is like, for Discover's filters, and how busy it is right now. The website has a
// copy of this file (web/lib/vibes.ts), and a test checks the two match.

/** From the pub's own website, OpenStreetMap, and what drinkers say when they rate it. */
export const VIBES = ['Traditional', 'Cosy', 'Lively', 'Sports'] as const;
export type Vibe = (typeof VIBES)[number];

export const isVibe = (v: unknown): v is Vibe => (VIBES as readonly unknown[]).includes(v);

/** The answers to "How busy is it?", quietest first. */
export const BUSY = { quiet: 'Quiet', steady: 'Steady', busy: 'Busy', packed: 'Packed' } as const;
export type Busy = keyof typeof BUSY;

export const isBusy = (v: unknown): v is Busy => (Object.keys(BUSY) as unknown[]).includes(v);

/** "Busy · reported 20 min ago", from the latest report; null if none is from the last two hours. */
export function busyReport(busy: string | null | undefined, at: string | null | undefined, now = Date.now()): string | null {
  if (!isBusy(busy) || !at) return null;
  const mins = Math.round((now - Date.parse(at)) / 60_000);
  if (!(mins > -5 && mins < 120)) return null; // allows for a phone's clock being a little out
  const when = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : 'over an hour ago';
  return `${BUSY[busy]} · reported ${when}`;
}
