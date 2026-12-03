import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { BadgeCheck, Beer, CalendarCheck, ChevronDown, ChevronUp, Clock, DoorClosed, Footprints, Globe, MapPin, Phone, TrainFront, Users } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Alert, Image, Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PubMiniMap } from '@/components/map';
import { PubExtras } from '@/components/pub-extras';
import { AwardChip, Body, Button, Card, EmptyState, H1, H2, IndexScore, Initials, ScoreBar, ScreenMessage, Small } from '@/components/ui';
import { Fonts, usePalette } from '@/constants/theme';
import { openState, parseHours, weekLines } from '@/domain/hours';
import { FEATURES, TAGS, type FeatureKey, type TagKey } from '@/domain/tags';
import { busyReport } from '@/domain/vibes';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { AWARD_DISCLAIMER, AWARDS, MIN_RATINGS_FOR_INDEX } from '@/domain/scores';
import { formatDistance, formatPrice, useStore } from '@/lib/store';

/** Apple asks every app with user content to let people report it and block its author. */
function reportOrBlock(ratingId: string) {
  const report = (reason: string) =>
    supabase
      .from('rating_reports')
      .insert({ rating_id: ratingId, reason })
      .then(({ error }) => Alert.alert(error ? 'Please sign in to report' : "Thanks, we'll take a look."));
  Alert.alert('Report or block', 'What is wrong with this rating?', [
    { text: 'Looks fake', onPress: () => void report('fake') },
    { text: 'Offensive', onPress: () => void report('offensive') },
    { text: 'Bad photo', onPress: () => void report('photo') },
    {
      text: 'Block this person',
      style: 'destructive',
      onPress: () =>
        void supabase
          .rpc('block_rating_author', { p_rating: ratingId })
          .then(({ error }) => Alert.alert(error ? 'Please sign in to block' : "Blocked. You won't see their pints any more.")),
    },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

/** OpenStreetMap often leaves off the https://, and sometimes lists two sites. */
const siteUrl = (website: string) => {
  const first = website.split(';')[0].trim();
  return /^https?:\/\//i.test(first) ? first : `https://${first}`;
};

/** Open now, or when it opens next; tap for the whole week. Hours we can't read for sure are
 *  shown as written instead. */
function HoursRow({ hours }: { hours: string }) {
  const c = usePalette();
  const [showWeek, setShowWeek] = useState(false);
  const parsed = parseHours(hours);
  const state = openState(parsed);
  if (!parsed || !state) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Clock size={14} color={c.inkMuted} />
        <Small style={{ flex: 1 }}>{hours}</Small>
      </View>
    );
  }
  const tint = state.open ? c.success : c.inkMuted;
  return (
    <View style={{ gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showWeek }}
        accessibilityLabel={`${state.label}. Opening hours`}
        hitSlop={6}
        onPress={() => setShowWeek((v) => !v)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Clock size={14} color={tint} />
        <Small style={{ color: tint, fontFamily: Fonts.bodySemi }}>{state.label}</Small>
        {showWeek ? <ChevronUp size={14} color={c.inkMuted} /> : <ChevronDown size={14} color={c.inkMuted} />}
      </Pressable>
      {showWeek ? (
        <View style={{ paddingLeft: 20, gap: 2 }}>
          {weekLines(parsed).map((l) => (
            <View key={l.days} style={{ flexDirection: 'row', gap: 10 }}>
              <Small style={{ width: 80 }}>{l.days}</Small>
              <Small style={{ flex: 1 }}>{l.times}</Small>
            </View>
          ))}
          <Small style={{ color: c.inkSubtle }}>Bank holiday hours may differ.</Small>
        </View>
      ) : null}
    </View>
  );
}

export default function PubProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = usePalette();
  const insets = useSafeAreaInsets();
  const { pub, ratingsFor, loadPub } = useStore();
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    void loadPub(id).finally(() => setLooked(true));
  }, [id, loadPub]);
  const p = pub(id);
  const [stations, setStations] = useState<{ name: string; walk_minutes: number }[]>([]);
  useEffect(() => {
    if (!p) return;
    supabase
      .rpc('nearest_stations', { p_lat: p.lat, p_lng: p.lng })
      .then(({ data }) => setStations((data ?? []) as { name: string; walk_minutes: number }[]), () => {});
  }, [p?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!p) return <ScreenMessage loading={!looked} message={looked ? "We couldn't find this pub." : undefined} />;
  const s = p.score;
  const vibes = p.vibes?.length ? p.vibes : p.atmosphere ? [p.atmosphere] : [];
  const crowd = p.closed ? null : busyReport(p.busyNow, p.busyAt);
  const ratings = ratingsFor(p.id).slice(0, 12);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 120 + insets.bottom }}>
      <Stack.Screen options={{ title: '' }} />
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {p.logoUrl || p.imageUrl ? (
            <Image source={{ uri: (p.logoUrl ?? p.imageUrl)! }} style={{ width: 52, height: 52, borderRadius: 14, backgroundColor: c.surfaceMuted }} resizeMode="contain" />
          ) : null}
          <H1 style={{ flex: 1 }}>{p.name}</H1>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <MapPin size={14} color={c.inkMuted} />
          <Small style={{ flex: 1 }}>{[[p.address, p.neighbourhood].filter(Boolean).join(', '), formatDistance(p.distanceM)].filter(Boolean).join(' · ')}</Small>
        </View>
        {p.hours && !p.closed ? <HoursRow hours={p.hours} /> : null}
        {crowd ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Users size={14} color={c.brand} />
            <Small style={{ flex: 1, color: c.brand, fontFamily: Fonts.bodySemi }}>{crowd}</Small>
          </View>
        ) : null}
        {vibes.length || s.medianPricePence != null ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Beer size={14} color={c.inkMuted} />
            <Small style={{ flex: 1 }}>{[vibes.join(', '), s.medianPricePence != null ? `Pint ${formatPrice(s.medianPricePence)}` : null].filter(Boolean).join(' · ')}</Small>
          </View>
        ) : null}
      </View>

      {p.closed ? (
        <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <DoorClosed size={22} color={c.inkMuted} />
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontFamily: Fonts.bodySemi }}>This pub has closed</Body>
            <Small>It&apos;s gone from the map, so it can&apos;t be rated. Pints you rated here stay in your Passport.</Small>
          </View>
        </Card>
      ) : null}

      <View style={{ gap: 8 }}>
        <PubMiniMap pub={p} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6, alignItems: 'center' }}>
          <Pressable
            accessibilityRole="link"
            hitSlop={6}
            onPress={() =>
              Linking.openURL(
                Platform.OS === 'ios'
                  ? `http://maps.apple.com/?daddr=${p.lat},${p.lng}&dirflg=w`
                  : `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=walking`,
              )
            }
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Footprints size={16} color={c.brand} />
            <Text style={{ fontFamily: Fonts.bodySemi, color: c.brand }}>Walking directions</Text>
          </Pressable>
          {p.bookingUrl && !p.closed ? (
            // Opens the pub's own booking page over the app, so people never leave it.
            <Pressable
              accessibilityRole="link"
              hitSlop={6}
              onPress={() => void WebBrowser.openBrowserAsync(p.bookingUrl!).catch(() => Linking.openURL(p.bookingUrl!))}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <CalendarCheck size={16} color={c.brand} />
              <Text style={{ fontFamily: Fonts.bodySemi, color: c.brand }}>Book a table</Text>
            </Pressable>
          ) : null}
          {p.website && !p.closed ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`${p.name} website`}
              hitSlop={6}
              onPress={() => {
                const url = siteUrl(p.website!);
                void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Globe size={16} color={c.brand} />
              <Text style={{ fontFamily: Fonts.bodySemi, color: c.brand }}>Website</Text>
            </Pressable>
          ) : null}
          {p.phone && !p.closed ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Call ${p.name} on ${p.phone}`}
              hitSlop={6}
              onPress={() => void Linking.openURL(`tel:${p.phone!.replace(/[^\d+]/g, '')}`)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Phone size={16} color={c.brand} />
              <Text style={{ fontFamily: Fonts.bodySemi, color: c.brand }}>
                {!p.bookingUrl && p.reservation && p.reservation !== 'no' ? 'Call to book' : 'Call'} {p.phone}
              </Text>
            </Pressable>
          ) : null}
          {p.reservation === 'no' && !p.closed ? <Small>No bookings, just walk in</Small> : null}
          {stations.map((st) => (
            <View key={st.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TrainFront size={14} color={c.inkMuted} />
              <Small>
                {st.name} · {st.walk_minutes} min walk
              </Small>
            </View>
          ))}
        </View>
      </View>
      {p.features && p.features.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {p.features.map((f) => (
            <View key={f} style={{ borderWidth: 1, borderColor: c.border, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
              <Small style={{ color: c.ink }}>{FEATURES[f as FeatureKey] ?? f}</Small>
            </View>
          ))}
        </View>
      ) : null}

      <Card style={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={{ gap: 4 }}>
            <Small>Excellence Index</Small>
            <IndexScore value={s.index} size="lg" />
          </View>
          <View style={{ alignItems: 'flex-end', gap: 6 }}>
            <AwardChip tier={s.award} />
            {s.award ? <Small>{AWARDS[s.award].blurb}</Small> : null}
          </View>
        </View>
        {p.pintScore != null || p.pubScore != null ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {[
              ['Pint', p.pintScore, 'the glass alone'],
              ['Pub', p.pubScore, 'room and service'],
            ].map(([k, v, sub]) => (
              <View key={k as string} style={{ flex: 1, alignItems: 'center', borderWidth: 1, borderColor: c.border, borderRadius: 14, paddingVertical: 8 }}>
                <Small>{k as string}</Small>
                <Text style={{ fontFamily: Fonts.display, fontSize: 30, color: k === 'Pint' ? c.brand : c.ink }}>{v ?? '–'}</Text>
                <Small>{sub as string}</Small>
              </View>
            ))}
          </View>
        ) : null}
        {s.index == null ? <Body muted>Needs {MIN_RATINGS_FOR_INDEX} ratings for a score. Be one of the first.</Body> : null}
        <Small>
          {s.ratingCount} pints in the last year · {Math.round(s.verifiedShare * 100)}% verified visits
        </Small>
        <ScoreBar label="Pour quality · 40%" value={s.components.pour} />
        <ScoreBar label="Taste and temperature · 20%" value={s.components.tasteTemperature} />
        <ScoreBar label="Consistency · 15%" value={s.components.consistency} />
        <ScoreBar label="Atmosphere and service · 15%" value={s.components.atmosphereService} />
        <ScoreBar label="Value for money · 10%" value={s.components.value} />
        {s.award ? <Small>{AWARD_DISCLAIMER}</Small> : null}
      </Card>

      <PubExtras pubId={p.id} />

      {p.venueNote || p.linesCleanedOn ? (
        <Card style={{ gap: 6 }}>
          <Body style={{ fontFamily: Fonts.bodySemi }}>From the pub</Body>
          {p.venueNote ? <Body>{p.venueNote}</Body> : null}
          {p.linesCleanedOn ? <Small>Lines last cleaned {new Date(p.linesCleanedOn).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</Small> : null}
        </Card>
      ) : null}

      <H2>Latest pints</H2>
      {ratings.length === 0 ? (
        <EmptyState icon={<Beer size={22} color={c.inkSubtle} />} title="No pints rated here yet" body={`Be the first. ${MIN_RATINGS_FOR_INDEX} ratings give ${p.name} its Excellence Index.`} />
      ) : null}
      {ratings.map((r) => {
        const name = r.anonymous ? 'Anonymous' : (r.authorName ?? 'A drinker');
        return (
          <Card key={r.id} style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Initials name={name} size={34} />
              <View style={{ flex: 1 }}>
                <Body style={{ fontFamily: 'Jost_600SemiBold' }}>{name}</Body>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  {r.verification !== 'none' ? <BadgeCheck size={13} color={c.brand} /> : null}
                  <Small>
                    {r.verification !== 'none' ? 'Verified visit · ' : ''}
                    {new Date(r.ratedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    {r.pricePence ? ` · ${formatPrice(r.pricePence)}` : ''}
                  </Small>
                </View>
              </View>
              <H2>{r.overall.toFixed(1)}</H2>
            </View>
            {r.photoUri ? <Image source={{ uri: r.photoUri }} style={{ width: '100%', height: 220, borderRadius: 12 }} resizeMode="cover" /> : null}
            {r.note ? <Body>{r.note}</Body> : null}
            {r.tags && r.tags.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {r.tags.map((t) => {
                  const tag = TAGS[t as TagKey];
                  return (
                    <View key={t} style={{ backgroundColor: tag?.good ? c.brandTint : c.dangerTint, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                      <Small style={{ color: tag?.good ? c.brand : c.danger }}>{tag?.label ?? t}</Small>
                    </View>
                  );
                })}
              </View>
            ) : null}
            <Small>
              Pour {r.pour} · Head {r.head} · Taste {r.taste} · Temp {r.temperature} · Texture {r.texture}
            </Small>
            {r.reply ? (
              <View style={{ backgroundColor: c.surfaceMuted, borderRadius: 12, padding: 10 }}>
                <Small style={{ color: c.ink }}>Reply from {p.name}: {r.reply}</Small>
              </View>
            ) : null}
            {isSupabaseConfigured && /^[0-9a-f-]{36}$/i.test(r.id) ? (
              <Pressable accessibilityRole="button" onPress={() => reportOrBlock(r.id)} hitSlop={8} style={{ alignSelf: 'flex-start' }}>
                <Small>Report or block</Small>
              </Pressable>
            ) : null}
          </Card>
        );
      })}
      <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')} hitSlop={8}>
        <Small style={{ textAlign: 'center' }}>Pub details © OpenStreetMap contributors</Small>
      </Pressable>
    </ScrollView>
      {p.closed ? null : (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 12) + 4, backgroundColor: c.bg, borderTopWidth: 1, borderColor: c.border }}>
          <Button label="Rate a pint here" onPress={() => router.push(`/rate/${p.id}`)} />
        </View>
      )}
    </View>
  );
}
