// App state: pubs, ratings and who's signed in.
// Demo mode (no Supabase keys) runs on sample data in memory. Live mode reads the
// pub_directory and public_ratings views and writes ratings through row level security;
// the database sets each rating's verification and weight itself.

import * as Location from 'expo-location';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { excellenceIndex, median, type AwardTier, type IndexBreakdown, type PintRating } from '@/domain/scores';
import { checkNewRating, distanceMetres, reviewerWeight, verifyVisit, type Fix } from '@/domain/trust';
import { isBusy, isVibe, VIBES, type Busy, type Vibe } from '@/domain/vibes';
import { useAuth } from './auth';
import { demoRatings, FRIENDS, ME, MY_PUB_ID, PEOPLE, PUBS, type Person, type Pub } from './demo';
import { isSupabaseConfigured, supabase } from './supabase';

export type Rating = PintRating & {
  note: string;
  photoUri?: string | null;
  anonymous?: boolean;
  reply?: string | null;
  authorName?: string | null;
  authorHandle?: string | null;
  tags?: string[];
  /** "What's it like?" and "How busy is it?", if they answered. */
  vibe?: Vibe | null;
  busy?: Busy | null;
};

export type PubExtras = {
  pintScore?: number | null; // the glass alone
  pubScore?: number | null; // room and service
  features?: string[];
  logoUrl?: string | null;
  imageUrl?: string | null;
  venueNote?: string | null;
  linesCleanedOn?: string | null;
  phone?: string | null;
  /** The pub's own website, from OpenStreetMap or the pub. */
  website?: string | null;
  /** The pub's "Book a table" page: its own, or the one on its website. */
  bookingUrl?: string | null;
  /** Whether it takes bookings, from OpenStreetMap: yes, no, required or recommended. */
  reservation?: string | null;
  /** Closed for good. Old links still open its page, but it isn't listed or rateable. */
  closed?: boolean;
  /** Cosy, Lively, Sports or Traditional: from its website, the map and drinkers. */
  vibes?: Vibe[];
  /** The latest "How busy is it?" from someone there in the last two hours, and when. */
  busyNow?: Busy | null;
  busyAt?: string | null;
};

/** A pub as the app shows it. Atmosphere and hours are null when nobody has told us yet. */
export type PubWithScore = Omit<Pub, 'atmosphere' | 'hours'> &
  PubExtras & { atmosphere: Pub['atmosphere'] | null; hours: string | null; score: IndexBreakdown; distanceM: number | null };

type NewRating = Omit<Rating, 'id' | 'userId' | 'ratedAt' | 'verification' | 'weight'> & { fix: Fix | null; features?: string[] };

type Result = { ok: true; rating: Rating } | { ok: false; reason: string };

type Store = {
  live: boolean;
  loading: boolean;
  error: string | null;
  ratings: Rating[];
  pubs: PubWithScore[];
  pub: (id: string) => PubWithScore | undefined;
  ratingsFor: (pubId: string) => Rating[];
  loadPub: (id: string) => Promise<void>;
  myRatings: Rating[];
  me: Person | null;
  people: Person[];
  friends: Set<string>;
  myPubId: string | null;
  addRating: (r: NewRating) => Promise<Result>;
  replyTo: (ratingId: string, text: string) => Promise<void>;
  /** Where pubs and offers are found around: the phone, or a place someone searched for. */
  here: { lat: number; lng: number };
  /** A place searched for instead of the phone's location, or null for near me. */
  place: { label: string } | null;
  /** Look up a place (an area, street or postcode); returns why not, or null once it's set. */
  searchPlace: (q: string) => Promise<string | null>;
  clearPlace: () => void;
  refresh: () => Promise<void>;
  /** Pubs whose name matches, nearest first. Searches every pub, not just the ones loaded. */
  searchPubs: (q: string) => Promise<PubWithScore[]>;
};

const byDistance = (a: PubWithScore, b: PubWithScore) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity);
const matches = (name: string, q: string) => name.toLowerCase().includes(q.trim().toLowerCase());

const Ctx = createContext<Store | null>(null);

// Until the phone shares its location: Fulham Broadway.
const FULHAM = { lat: 51.4802, lng: -0.1953 };

export function StoreProvider({ children }: { children: ReactNode }) {
  return isSupabaseConfigured ? <LiveStore>{children}</LiveStore> : <DemoStore>{children}</DemoStore>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside StoreProvider');
  return s;
}

// ── Demo ─────────────────────────────────────────────────────────────────

function DemoStore({ children }: { children: ReactNode }) {
  const [ratings, setRatings] = useState<Rating[]>(() =>
    demoRatings().map((r) => {
      const who = PEOPLE.find((p) => p.id === r.userId);
      return { ...r, authorName: who?.name ?? null, authorHandle: who?.handle ?? null };
    }),
  );

  const pubs = useMemo(() => {
    const byCity = new Map<string, number[]>();
    for (const r of ratings) {
      const city = PUBS.find((p) => p.id === r.pubId)?.city ?? '';
      if (r.pricePence != null) byCity.set(city, [...(byCity.get(city) ?? []), r.pricePence]);
    }
    return PUBS.map((p) => {
      const here = ratings.filter((r) => r.pubId === p.id);
      // As in the live database: a vibe two drinkers picked, and the latest busy report from
      // someone who was there in the last two hours.
      const said = new Map<Vibe, Set<string>>();
      for (const r of here) if (r.vibe) said.set(r.vibe, (said.get(r.vibe) ?? new Set()).add(r.userId));
      const report = here.find((r) => r.busy && r.verification !== 'none' && r.weight > 0 && Date.now() - Date.parse(r.ratedAt) < 2 * 3600_000);
      return {
        ...p,
        vibes: VIBES.filter((v) => v === p.atmosphere || (said.get(v)?.size ?? 0) >= 2),
        busyNow: report?.busy ?? null,
        busyAt: report?.ratedAt ?? null,
        score: excellenceIndex(here, { localMedianPence: median(byCity.get(p.city) ?? []) }),
        distanceM: Math.round(distanceMetres(FULHAM, p)),
      };
    });
  }, [ratings]);

  const addRating = useCallback<Store['addRating']>(
    async (input) => {
      const pub = PUBS.find((p) => p.id === input.pubId);
      if (!pub) return { ok: false, reason: 'Pub not found' };
      const now = new Date().toISOString();
      const mine = ratings.filter((r) => r.userId === ME.id);
      const check = checkNewRating(
        { pubId: pub.id, at: now, location: input.fix },
        mine.map((r) => ({ pubId: r.pubId, at: r.ratedAt, location: null })),
      );
      if (!check.ok) return check;
      const verification = verifyVisit(pub, input.fix).verified ? 'gps' : 'none';
      const weight = reviewerWeight(
        {
          ratingsCount: mine.length,
          accountAgeDays: 120,
          verifiedShare: mine.length ? mine.filter((r) => r.verification !== 'none').length / mine.length : 0,
          removedCount: 0,
          isPubStaff: false,
        },
        verification,
      );
      const { fix: _fix, ...rest } = input;
      const rating: Rating = { ...rest, id: `me-${Date.now()}`, userId: ME.id, ratedAt: now, verification, weight, authorName: 'You', authorHandle: ME.handle };
      setRatings((rs) => [rating, ...rs]);
      return { ok: true, rating };
    },
    [ratings],
  );

  const replyTo = useCallback(async (ratingId: string, text: string) => {
    setRatings((rs) => rs.map((r) => (r.id === ratingId ? { ...r, reply: text } : r)));
  }, []);

  const value = useMemo<Store>(
    () => ({
      live: false,
      loading: false,
      error: null,
      ratings,
      pubs,
      pub: (id) => pubs.find((p) => p.id === id),
      ratingsFor: (pubId) => ratings.filter((r) => r.pubId === pubId),
      loadPub: async () => {},
      myRatings: ratings.filter((r) => r.userId === ME.id),
      me: ME,
      people: [...PEOPLE, ME],
      friends: FRIENDS,
      myPubId: MY_PUB_ID,
      addRating,
      replyTo,
      here: FULHAM,
      place: null,
      searchPlace: async () => 'Searching for a place works in the live app.',
      clearPlace: () => {},
      refresh: async () => {},
      searchPubs: async (q) => pubs.filter((p) => matches(p.name, q)).sort(byDistance),
    }),
    [ratings, pubs, addRating, replyTo],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// ── Live (Supabase) ──────────────────────────────────────────────────────

type DirectoryRow = {
  id: string;
  name: string;
  address: string;
  neighbourhood: string | null;
  city: string;
  country: string;
  atmosphere: Pub['atmosphere'] | null;
  opening_hours: string | null;
  lat: number;
  lng: number;
  rating_count: number;
  verified_share: number | null;
  average_overall: number | null;
  pour: number | null;
  taste_temperature: number | null;
  consistency: number | null;
  atmosphere_service: number | null;
  value: number | null;
  median_price_pence: number | null;
  excellence_index: number | null;
  award: AwardTier | null;
  pint_score?: number | null;
  pub_score?: number | null;
  features?: string[] | null;
  logo_url?: string | null;
  image_url?: string | null;
  venue_note?: string | null;
  lines_cleaned_on?: string | null;
  phone?: string | null;
  website?: string | null;
  booking_url?: string | null;
  reservation?: string | null;
  closed?: boolean;
  vibes?: string[] | null;
  busy_now?: string | null;
  busy_at?: string | null;
};

type ClosedRow = Pick<DirectoryRow, 'id' | 'name' | 'address' | 'neighbourhood' | 'city' | 'country' | 'lat' | 'lng'>;

/** A closed pub as a directory row with no scores, so its old page can say it has closed. */
const closedRow = (r: ClosedRow): DirectoryRow => ({
  ...r,
  atmosphere: null,
  opening_hours: null,
  rating_count: 0,
  verified_share: null,
  average_overall: null,
  pour: null,
  taste_temperature: null,
  consistency: null,
  atmosphere_service: null,
  value: null,
  median_price_pence: null,
  excellence_index: null,
  award: null,
  closed: true,
});

/** pub_directory leaves out pubs that have closed; add the ones asked for by id from closed_pubs. */
async function withClosed(ids: string[], rows: DirectoryRow[]): Promise<DirectoryRow[]> {
  const missing = ids.filter((id) => !rows.some((r) => r.id === id));
  if (missing.length === 0) return rows;
  const { data } = await supabase.from('closed_pubs').select('id, name, address, neighbourhood, city, country, lat, lng').in('id', missing);
  return [...rows, ...((data ?? []) as ClosedRow[]).map(closedRow)];
}

type RatingRow = {
  id: string;
  pub_id: string;
  user_id: string | null;
  overall: number;
  taste: number;
  temperature: number;
  head: number;
  texture: number;
  pour: number;
  atmosphere: number | null;
  price_pence: number | null;
  note: string | null;
  photo_path: string | null;
  verification: PintRating['verification'];
  rated_at: string;
  display_name: string | null;
  handle: string | null;
  anonymous: boolean;
  reply: string | null;
  tags: string[] | null;
};

const num = (v: unknown) => (v == null ? null : Number(v));

function toPub(r: DirectoryRow, here: { lat: number; lng: number }): PubWithScore {
  return {
    id: r.id,
    name: r.name,
    address: r.address?.trim() ?? '',
    neighbourhood: r.neighbourhood ?? r.city,
    city: r.city,
    country: r.country,
    lat: r.lat,
    lng: r.lng,
    atmosphere: r.atmosphere ?? null,
    hours: r.opening_hours?.trim() || null,
    distanceM: Math.round(distanceMetres(here, r)),
    pintScore: r.pint_score ?? null,
    pubScore: r.pub_score ?? null,
    features: r.features ?? [],
    logoUrl: r.logo_url ?? null,
    imageUrl: r.image_url ?? null,
    venueNote: r.venue_note ?? null,
    linesCleanedOn: r.lines_cleaned_on ?? null,
    phone: r.phone ?? null,
    website: r.website ?? null,
    bookingUrl: r.booking_url ?? null,
    reservation: r.reservation ?? null,
    closed: Boolean(r.closed),
    // Until the database has vibes, the pub's own atmosphere is the one we know.
    vibes: (r.vibes ?? (r.atmosphere ? [r.atmosphere] : [])).filter(isVibe),
    busyNow: isBusy(r.busy_now) ? r.busy_now : null,
    busyAt: r.busy_at ?? null,
    score: {
      index: r.excellence_index,
      ratingCount: r.rating_count,
      verifiedShare: num(r.verified_share) ?? 0,
      averageOverall: num(r.average_overall),
      medianPricePence: r.median_price_pence,
      award: r.award,
      components: {
        pour: num(r.pour),
        tasteTemperature: num(r.taste_temperature),
        consistency: num(r.consistency),
        atmosphereService: num(r.atmosphere_service),
        value: num(r.value),
      },
    },
  };
}

function toRating(r: RatingRow): Rating {
  return {
    id: r.id,
    pubId: r.pub_id,
    userId: r.user_id ?? 'anonymous',
    overall: Number(r.overall),
    taste: Number(r.taste),
    temperature: Number(r.temperature),
    head: Number(r.head),
    texture: Number(r.texture),
    pour: Number(r.pour),
    atmosphere: num(r.atmosphere),
    pricePence: r.price_pence,
    ratedAt: r.rated_at,
    verification: r.verification,
    weight: 1, // set and kept by the database; not exposed
    note: r.note ?? '',
    photoUri: r.photo_path ? supabase.storage.from('pint-photos').getPublicUrl(r.photo_path).data.publicUrl : null,
    anonymous: r.anonymous,
    tags: r.tags ?? [],
    reply: r.reply,
    authorName: r.display_name,
    authorHandle: r.handle,
  };
}

const RATING_COLUMNS =
  'id, pub_id, user_id, overall, taste, temperature, head, texture, pour, atmosphere, price_pence, note, photo_path, verification, rated_at, display_name, handle, anonymous, reply, tags';

/** Pubs near here, the latest ratings, and the pubs those ratings mention. */
async function fetchHome(here: { lat: number; lng: number }) {
  const [near, recent, top] = await Promise.all([
    supabase.rpc('pub_directory_near', { p_lat: here.lat, p_lng: here.lng, p_radius_m: 3000 }),
    supabase.from('public_ratings').select(RATING_COLUMNS).order('rated_at', { ascending: false }).limit(200),
    // The best-rated pubs anywhere, so Rankings and "London" aren't limited to what's nearby.
    supabase.from('pub_directory').select('*').not('excellence_index', 'is', null).order('excellence_index', { ascending: false }).limit(60),
  ]);
  const pubs = [...((near.data ?? []) as DirectoryRow[])];
  for (const row of (top.data ?? []) as DirectoryRow[]) if (!pubs.some((p) => p.id === row.id)) pubs.push(row);
  const ratings = (recent.data ?? []) as RatingRow[];
  const missing = [...new Set(ratings.map((r) => r.pub_id))].filter((id) => !pubs.some((p) => p.id === id)).slice(0, 150);
  if (missing.length) {
    const extra = await supabase.from('pub_directory').select('*').in('id', missing);
    pubs.push(...((extra.data ?? []) as DirectoryRow[]));
  }
  const err = near.error ?? recent.error;
  return { pubs, ratings, error: err ? err.message : null };
}

function LiveStore({ children }: { children: ReactNode }) {
  const { profile, status } = useAuth();
  const [device, setDevice] = useState(FULHAM);
  const [place, setPlace] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const here = useMemo(() => (place ? { lat: place.lat, lng: place.lng } : device), [place, device]);
  const [pubRows, setPubRows] = useState<Map<string, DirectoryRow>>(new Map());
  const [ratings, setRatings] = useState<Map<string, Rating>>(new Map());
  const [following, setFollowing] = useState<Set<string>>(new Set());
  const [myPubId, setMyPubId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const mergePubs = (rows: DirectoryRow[]) =>
    setPubRows((m) => {
      const next = new Map(m);
      for (const r of rows) next.set(r.id, r);
      return next;
    });
  const mergeRatings = (rows: RatingRow[]) =>
    setRatings((m) => {
      const next = new Map(m);
      for (const r of rows) next.set(r.id, toRating(r));
      return next;
    });

  // Where am I? Fulham until the phone says. Then kept up to date while the app is open (a new
  // fix every 250 m or so) and checked again whenever the app comes back to the front. Small
  // wobbles don't count, so the pub list doesn't reload for nothing.
  useEffect(() => {
    let alive = true;
    let watch: Location.LocationSubscription | null = null;
    const take = (p: Location.LocationObject) => {
      if (!alive) return;
      const next = { lat: p.coords.latitude, lng: p.coords.longitude };
      setDevice((d) => (distanceMetres(d, next) < 150 ? d : next));
    };
    const locate = async (ask: boolean) => {
      try {
        const perm = ask ? await Location.requestForegroundPermissionsAsync() : await Location.getForegroundPermissionsAsync();
        if (!alive || perm.status !== 'granted') return;
        const recent = await Location.getLastKnownPositionAsync({ maxAge: 120_000 });
        if (recent) take(recent);
        take(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
        if (!watch && alive) watch = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 250 }, take);
      } catch {
        // No fix: keep the last place we knew.
      }
    };
    void locate(true);
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') void locate(false);
    });
    return () => {
      alive = false;
      watch?.remove();
      app.remove();
    };
  }, []);

  const searchPlace = useCallback(async (q: string) => {
    const text = q.trim();
    if (text.length < 2) return 'Type an area, a street or a postcode.';
    if (Platform.OS === 'web') return 'Searching for a place works in the iPhone and Android apps.';
    try {
      // The phone's own maps service finds it; the first answer in the UK or Ireland wins.
      const found = await Location.geocodeAsync(text);
      const hit = found.find((f) => f.latitude > 49.8 && f.latitude < 61 && f.longitude > -11 && f.longitude < 2);
      if (!hit) return `Couldn't find ${text} in the UK or Ireland.`;
      setPlace({ lat: hit.latitude, lng: hit.longitude, label: text.replace(/\b\w/g, (m) => m.toUpperCase()) });
      return null;
    } catch {
      return "Couldn't look that up just now. Check your connection and try again.";
    }
  }, []);
  const clearPlace = useCallback(() => setPlace(null), []);

  const refresh = useCallback(async () => {
    const home = await fetchHome(here);
    setError(home.error);
    mergePubs(home.pubs);
    mergeRatings(home.ratings);
    setLoading(false);
  }, [here]);

  useEffect(() => {
    let current = true;
    fetchHome(here).then((home) => {
      if (!current) return;
      setError(home.error);
      mergePubs(home.pubs);
      mergeRatings(home.ratings);
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [here]);

  // The signed-in person's own ratings, who they follow and the pubs they run.
  useEffect(() => {
    if (status !== 'ready' || !profile) return;
    (async () => {
      const mine = await supabase.from('public_ratings').select(RATING_COLUMNS).eq('user_id', profile.id).order('rated_at', { ascending: false });
      if (mine.data) {
        mergeRatings(mine.data as RatingRow[]);
        // The pubs behind every stamp in the Passport, even far-away ones.
        const ids = [...new Set((mine.data as RatingRow[]).map((r) => r.pub_id))].slice(0, 300);
        if (ids.length) {
          const visited = await supabase.from('pub_directory').select('*').in('id', ids);
          if (visited.data) mergePubs(await withClosed(ids, visited.data as DirectoryRow[]));
        }
      }
      const f = await supabase.from('follows').select('followee').eq('follower', profile.id);
      if (f.data) setFollowing(new Set(f.data.map((x) => x.followee as string)));
      const staff = await supabase.rpc('my_pubs');
      const first = (staff.data as string[] | null)?.[0] ?? null;
      setMyPubId(first);
      if (first) {
        const p = await supabase.from('pub_directory').select('*').eq('id', first);
        if (p.data) mergePubs(p.data as DirectoryRow[]);
        const r = await supabase.from('public_ratings').select(RATING_COLUMNS).eq('pub_id', first).order('rated_at', { ascending: false }).limit(300);
        if (r.data) mergeRatings(r.data as RatingRow[]);
      }
    })();
  }, [status, profile]);

  const loadPub = useCallback(async (id: string) => {
    const [p, r] = await Promise.all([
      supabase.from('pub_directory').select('*').eq('id', id),
      supabase.from('public_ratings').select(RATING_COLUMNS).eq('pub_id', id).order('rated_at', { ascending: false }).limit(50),
    ]);
    if (p.data) mergePubs(await withClosed([id], p.data as DirectoryRow[]));
    if (r.data) mergeRatings(r.data as RatingRow[]);
  }, []);

  const addRating = useCallback<Store['addRating']>(
    async (input) => {
      if (!profile) return { ok: false, reason: 'Sign in to rate a pint.' };
      let photoPath: string | null = null;
      if (input.photoUri) {
        try {
          const body = await (await fetch(input.photoUri)).arrayBuffer();
          const path = `${profile.id}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.jpg`;
          const up = await supabase.storage.from('pint-photos').upload(path, body, { contentType: 'image/jpeg' });
          if (!up.error) photoPath = path;
        } catch {
          // Post the rating without the photo rather than lose it.
        }
      }
      const { data, error: e } = await supabase
        .from('ratings')
        .insert({
          pub_id: input.pubId,
          user_id: profile.id,
          overall: input.overall,
          taste: input.taste,
          temperature: input.temperature,
          head: input.head,
          texture: input.texture,
          pour: input.pour,
          atmosphere: input.atmosphere ?? null,
          price_pence: input.pricePence ?? null,
          note: input.note || null,
          anonymous: Boolean(input.anonymous),
          photo_path: photoPath,
          tags: input.tags ?? [],
          features: input.features ?? [],
          vibe: input.vibe ?? null,
          busy: input.busy ?? null,
          fix: input.fix ? `SRID=4326;POINT(${input.fix.lng} ${input.fix.lat})` : null,
          fix_accuracy_m: input.fix?.accuracyM ?? null,
        })
        .select('id')
        .single();
      if (e) return { ok: false, reason: e.message };
      const row = await supabase.from('public_ratings').select(RATING_COLUMNS).eq('id', data.id).single();
      if (row.error) return { ok: false, reason: row.error.message };
      mergeRatings([row.data as RatingRow]);
      void loadPub(input.pubId);
      return { ok: true, rating: toRating(row.data as RatingRow) };
    },
    [profile, loadPub],
  );

  const replyTo = useCallback(
    async (ratingId: string, text: string) => {
      if (!profile || !myPubId) return;
      const { error: e } = await supabase.from('pub_responses').insert({ rating_id: ratingId, pub_id: myPubId, author: profile.id, body: text });
      if (e) throw e;
      setRatings((m) => {
        const next = new Map(m);
        const r = next.get(ratingId);
        if (r) next.set(ratingId, { ...r, reply: text });
        return next;
      });
    },
    [profile, myPubId],
  );

  const searchPubs = useCallback(
    async (q: string) => {
      const term = q.trim().replace(/[%_\\]/g, (m) => `\\${m}`);
      if (term.length < 2) return [];
      const { data } = await supabase.from('pub_directory').select('*').ilike('name', `%${term}%`).limit(40);
      const rows = (data ?? []) as DirectoryRow[];
      mergePubs(rows);
      return rows.map((r) => toPub(r, here)).sort(byDistance).slice(0, 25);
    },
    [here],
  );

  const value = useMemo<Store>(() => {
    const all = [...pubRows.values()].map((r) => toPub(r, here));
    const pubs = all.filter((p) => !p.closed); // closed pubs open from old links, but aren't listed
    const list = [...ratings.values()].sort((a, b) => Date.parse(b.ratedAt) - Date.parse(a.ratedAt));
    const me = profile ? { id: profile.id, name: profile.displayName, handle: profile.handle, city: '' } : null;
    const people = new Map<string, Person>();
    for (const r of list) if (r.authorName && r.userId !== 'anonymous') people.set(r.userId, { id: r.userId, name: r.authorName, handle: r.authorHandle ?? '', city: '' });
    if (me) people.set(me.id, me);
    return {
      live: true,
      loading,
      error,
      ratings: list,
      pubs,
      pub: (id) => all.find((p) => p.id === id),
      ratingsFor: (pubId) => list.filter((r) => r.pubId === pubId),
      loadPub,
      myRatings: me ? list.filter((r) => r.userId === me.id) : [],
      me,
      people: [...people.values()],
      friends: following,
      myPubId,
      addRating,
      replyTo,
      here,
      place: place ? { label: place.label } : null,
      searchPlace,
      clearPlace,
      refresh,
      searchPubs,
    };
  }, [pubRows, ratings, here, place, searchPlace, clearPlace, profile, loading, error, loadPub, following, myPubId, addRating, replyTo, refresh, searchPubs]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const formatPrice = (pence: number | null | undefined) => (pence == null ? '–' : `£${(pence / 100).toFixed(2)}`);
export const formatDistance = (m: number | null) => (m == null ? '' : m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
