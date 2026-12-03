// Opening hours as OpenStreetMap writes them, such as "Mo-Th 12:00-23:00; Fr,Sa 12:00-01:00;
// Su 12:00-22:30", read well enough to say whether a pub is open now and when that changes.
//
// Only the everyday part of the format is understood: days, times, "off", 24/7 and single
// dates such as "Dec 25 off". Anything else (comments, seasons, sunset...) gives null, and the
// hours are shown as written rather than guessed at. Public and school holiday rules (PH, SH)
// are skipped, as we don't know which days those are.
//
// London and Dublin keep the same clock, so "now" is worked out for there, wherever the phone
// is. The website has a copy in web/lib/hours.ts; a test keeps the two the same.

/** Minutes after that day's midnight. `to` past 1440 runs on into the next morning. */
export type Span = { from: number; to: number };

export type Hours = {
  /** Monday first. */
  week: Span[][];
  /** Dates with their own hours, by "month-day" (1-12, 1-31). Empty means closed. */
  dates: Record<string, Span[]>;
};

const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// One piece of a rule: a day or day range (or a holiday), a time span, "off", or a comma.
const TOKEN = /(Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?(?![A-Za-z])|(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})|(off|closed)(?![A-Za-z])|(,)| /y;
const DATE_RULE = new RegExp(`^(${MONTHS.join('|')}) (\\d{1,2})(?:-(\\d{1,2}))? (.+)$`);

type Part = { days: number[] | 'all' | 'holiday'; spans: Span[]; off: boolean };

/** Reads one rule into parts: the first replaces those days' hours, comma-joined ones add to them. */
function readRule(rule: string): Part[] | null {
  const parts: Part[] = [];
  let days: number[] = [];
  let holiday = false;
  let spans: Span[] = [];
  let off = false;
  let timed = false;
  const finish = () => {
    if (!timed) return false; // days with no times: not something pubs write
    parts.push({ days: days.length ? days : holiday ? 'holiday' : 'all', spans, off });
    days = [];
    holiday = false;
    spans = [];
    off = false;
    timed = false;
    return true;
  };
  let i = 0;
  while (i < rule.length) {
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(rule);
    if (!m) return null;
    i = TOKEN.lastIndex;
    if (m[1]) {
      if (timed && !finish()) return null; // "Mo-Fr 12:00-23:00, Sa 10:00-23:00": a new part
      if (m[1] === 'PH' || m[1] === 'SH') {
        if (m[2]) return null;
        holiday = true;
        continue;
      }
      const a = DAYS.indexOf(m[1]);
      const b = m[2] ? DAYS.indexOf(m[2]) : a;
      for (let d = a; ; d = (d + 1) % 7) {
        if (!days.includes(d)) days.push(d);
        if (d === b) break;
      }
    } else if (m[3]) {
      const [h1, m1, h2, m2] = [m[3], m[4], m[5], m[6]].map(Number);
      if (m1 > 59 || m2 > 59 || h1 > 23 || h2 > 48) return null;
      const from = h1 * 60 + m1;
      let to = h2 * 60 + m2;
      if (to <= from) to += 1440; // "12:00-01:00" and "12:00-00:00" run past midnight
      if (to - from > 1440) return null;
      spans.push({ from, to });
      timed = true;
    } else if (m[7]) {
      off = true;
      timed = true;
    }
  }
  return finish() ? parts : null;
}

/** Overlapping times join up, earliest first. */
function tidy(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}

export function parseHours(text: string | null | undefined): Hours | null {
  if (!text) return null;
  const clean = text
    .replace(/[‐-―]/g, '-')
    // People write "Mon-Fri" or "mo-fr"; OpenStreetMap wants "Mo-Fr". Every day's name starts
    // with its two letters.
    .replace(/\b(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun|mo|tu|we|th|fr|sa|su)\b/gi, (w: string) => w[0].toUpperCase() + w[1].toLowerCase())
    .replace(/\b(ph|sh)\b/gi, (w: string) => w.toUpperCase())
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/gi, (w: string) => w[0].toUpperCase() + w.slice(1).toLowerCase())
    .replace(/\b(off|closed)\b/gi, (w: string) => w.toLowerCase())
    .replace(/\s*-\s*/g, '-')
    .replace(/\s*,\s*/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  const hours: Hours = { week: DAYS.map(() => []), dates: {} };
  for (const piece of clean.split(';')) {
    const rule = piece.trim();
    if (!rule) continue;
    if (rule === '24/7') {
      hours.week = DAYS.map(() => [{ from: 0, to: 1440 }]);
      continue;
    }
    const date = DATE_RULE.exec(rule);
    if (date) {
      const parts = readRule(date[4]);
      if (!parts || parts.length !== 1 || parts[0].days !== 'all') return null;
      const month = MONTHS.indexOf(date[1]) + 1;
      const first = Number(date[2]);
      const last = date[3] ? Number(date[3]) : first;
      if (first < 1 || last > 31 || last < first) return null;
      for (let d = first; d <= last; d++) hours.dates[`${month}-${d}`] = parts[0].off ? [] : tidy(parts[0].spans);
      continue;
    }
    const parts = readRule(rule);
    if (!parts) return null;
    parts.forEach((part, n) => {
      if (part.days === 'holiday') return;
      for (const d of part.days === 'all' ? [0, 1, 2, 3, 4, 5, 6] : part.days) {
        if (part.off) hours.week[d] = [];
        else hours.week[d] = tidy(n === 0 ? part.spans : [...hours.week[d], ...part.spans]);
      }
    });
  }
  return hours;
}

type Day = { year: number; month: number; date: number; day: number };

/** The date and time in London and Dublin: GMT, or an hour ahead from the last Sunday in March
 *  to the last Sunday in October (the clocks change at 01:00 GMT). */
export function localTime(now: Date): Day & { minutes: number } {
  const y = now.getUTCFullYear();
  const lastSunday = (month: number) => {
    const d = new Date(Date.UTC(y, month + 1, 0, 1));
    return d.getTime() - d.getUTCDay() * 86_400_000;
  };
  const summer = now.getTime() >= lastSunday(2) && now.getTime() < lastSunday(9);
  const t = new Date(now.getTime() + (summer ? 3_600_000 : 0));
  return {
    year: t.getUTCFullYear(),
    month: t.getUTCMonth() + 1,
    date: t.getUTCDate(),
    day: (t.getUTCDay() + 6) % 7,
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}

const shift = (d: Day, by: number): Day => {
  const t = new Date(Date.UTC(d.year, d.month - 1, d.date + by));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, date: t.getUTCDate(), day: (t.getUTCDay() + 6) % 7 };
};
const spansOn = (h: Hours, d: Day) => h.dates[`${d.month}-${d.date}`] ?? h.week[d.day];

/** "11pm", "11:30pm", "midnight". */
export function clock(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  if (m === 0) return 'midnight';
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${h % 12 === 0 ? 12 : h % 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

export type OpenState = { open: boolean; label: string };

/** "Open now · closes 11pm", "Closing soon · 11pm", "Closed · opens tomorrow 12pm"... */
export function openState(h: Hours | null, now: Date = new Date()): OpenState | null {
  if (!h) return null;
  const t = localTime(now);
  const today: Day = t;
  const yesterday = shift(today, -1);
  const m = t.minutes;

  // When does this stretch end? Minutes after `day`'s midnight, following it on into the
  // next one if that starts as it finishes ("Fr 12:00-24:00; Sa 00:00-02:00"). Null: never.
  const runsUntil = (to: number, day: Day): number | null => {
    let end = to;
    for (let hop = 0; hop < 8; hop++) {
      const k = Math.floor(end / 1440);
      const next = spansOn(h, shift(day, k)).find((s) => s.from === end - k * 1440);
      if (!next) return end;
      end = k * 1440 + next.to;
    }
    return null;
  };

  let end: number | null | undefined;
  for (const s of spansOn(h, yesterday)) {
    if (s.to > 1440 && m < s.to - 1440) {
      const e = runsUntil(s.to, yesterday);
      end = e === null ? null : e - 1440;
    }
  }
  if (end === undefined) for (const s of spansOn(h, today)) if (s.from <= m && m < s.to) end = runsUntil(s.to, today);
  if (end === null) return { open: true, label: 'Open 24 hours' };
  if (end !== undefined) {
    const left = end - m;
    if (left > 1440) return { open: true, label: 'Open now' };
    return { open: true, label: left <= 60 ? `Closing soon · ${clock(end)}` : `Open now · closes ${clock(end)}` };
  }

  const later = spansOn(h, today).find((s) => s.from > m);
  if (later) return { open: false, label: `Closed · opens ${clock(later.from)}` };
  for (let k = 1; k <= 7; k++) {
    const d = shift(today, k);
    const first = spansOn(h, d)[0];
    if (first) return { open: false, label: `Closed · opens ${k === 1 ? 'tomorrow' : DAY_NAMES[d.day]} ${clock(first.from)}` };
  }
  return { open: false, label: 'Closed' };
}

/** The week in a few lines, days with the same hours together: "Mon–Thu", "12pm–11pm". */
export function weekLines(h: Hours): { days: string; times: string }[] {
  const text = h.week.map((spans) =>
    spans.length === 0 ? 'Closed' : spans.map((s) => (s.from === 0 && s.to === 1440 ? '24 hours' : `${clock(s.from)}–${clock(s.to)}`)).join(', '),
  );
  if (text.every((x) => x === text[0])) return [{ days: 'Every day', times: text[0] }];
  const out: { days: string; times: string }[] = [];
  let start = 0;
  for (let d = 1; d <= 7; d++) {
    if (d < 7 && text[d] === text[start]) continue;
    out.push({ days: start === d - 1 ? DAY_NAMES[start] : `${DAY_NAMES[start]}–${DAY_NAMES[d - 1]}`, times: text[start] });
    start = d;
  }
  return out;
}
