// The phone map: Apple Maps on iPhone (Google Maps on Android) through react-native-maps.
// Rated pubs get a pin showing their Index, coloured by award; unrated pubs a small pint seen
// from above. Zoomed in to street level, the pubs in view show their names.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';

import { Fonts, usePalette } from '@/constants/theme';
import { distanceMetres } from '@/domain/trust';
import type { PubWithScore } from '@/lib/store';

type Props = { pubs: PubWithScore[]; here: { lat: number; lng: number }; height?: number | `${number}%`; onPick: (id: string) => void };

const MAX_RATED = 80;
const MAX_UNRATED = 120;
/** Closer in than this (degrees of latitude top to bottom, about 2.5 km), pubs show their names. */
const NAMES_BELOW = 0.025;
const MAX_NAMES = 60;

export function PubMap({ pubs, here, height = 360, onPick }: Props) {
  const c = usePalette();
  const map = useRef<MapView>(null);
  const { rated, unrated, region } = useMemo(() => {
    const near = [...pubs].sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity));
    const r = near.filter((p) => p.score.index != null).slice(0, MAX_RATED);
    const u = near.filter((p) => p.score.index == null).slice(0, MAX_UNRATED);
    // Start on where you are, wide enough to take in the nearest dozen pubs.
    const ring = near.slice(0, 12);
    const span = ring.reduce((m, p) => Math.max(m, Math.abs(p.lat - here.lat), Math.abs(p.lng - here.lng) * 0.62), 0.006);
    return { rated: r, unrated: u, region: { latitude: here.lat, longitude: here.lng, latitudeDelta: Math.min(span * 2.4, 0.2), longitudeDelta: Math.min(span * 2.4, 0.2) / 0.62 } };
  }, [pubs, here.lat, here.lng]);

  // What the map shows now, as people pan and zoom.
  const [view, setView] = useState<Region>(region);
  // A new place (a search, or a long way from where the map was) moves the map there; walking
  // a street or two doesn't pull it away from where someone has scrolled.
  const centred = useRef(here);
  useEffect(() => {
    if (distanceMetres(centred.current, here) < 1500) return;
    centred.current = here;
    map.current?.animateToRegion(region, 400);
  }, [here, region]);

  const named = useMemo(() => {
    if (view.latitudeDelta > NAMES_BELOW) return new Set<string>();
    const inView = [...rated, ...unrated].filter(
      (p) => Math.abs(p.lat - view.latitude) < view.latitudeDelta / 2 && Math.abs(p.lng - view.longitude) < view.longitudeDelta / 2,
    );
    const middle = { lat: view.latitude, lng: view.longitude };
    inView.sort((a, b) => distanceMetres(a, middle) - distanceMetres(b, middle));
    return new Set(inView.slice(0, MAX_NAMES).map((p) => p.id));
  }, [view, rated, unrated]);

  return (
    <View style={{ height, overflow: 'hidden', backgroundColor: c.surfaceMuted }}>
      <MapView
        ref={map}
        style={{ flex: 1 }}
        initialRegion={region}
        onRegionChangeComplete={setView}
        showsUserLocation
        showsPointsOfInterests={false}
        showsCompass={false}
        toolbarEnabled={false}
        pitchEnabled={false}
        rotateEnabled={false}>
        {unrated.map((p) => {
          const withName = named.has(p.id);
          return (
            // The key changes with the name, so the marker redraws (markers don't track changes).
            <Marker
              key={withName ? `${p.id}:name` : p.id}
              coordinate={{ latitude: p.lat, longitude: p.lng }}
              anchor={{ x: 0.5, y: withName ? 1 : 0.5 }}
              title={p.name}
              description="Not yet rated · tap to rate"
              onCalloutPress={() => onPick(p.id)}
              tracksViewChanges={false}>
              <View style={{ alignItems: 'center' }}>
                {withName ? <NameTag name={p.name} /> : null}
                <View style={styles.pint} />
              </View>
            </Marker>
          );
        })}
        {rated.map((p) => {
          const withName = named.has(p.id);
          return (
            <Marker
              key={withName ? `${p.id}:name` : p.id}
              coordinate={{ latitude: p.lat, longitude: p.lng }}
              anchor={{ x: 0.5, y: 1 }}
              onPress={() => onPick(p.id)}
              tracksViewChanges={false}
              accessibilityLabel={`${p.name}, ${p.score.index}`}>
              <View style={{ alignItems: 'center' }}>
                {withName ? <NameTag name={p.name} /> : null}
                <ScorePin index={p.score.index!} tier={p.score.award} />
              </View>
            </Marker>
          );
        })}
      </MapView>
      {/* The pubs come from OpenStreetMap, whose licence asks for this credit wherever they're shown. */}
      <Text
        accessibilityRole="link"
        onPress={() => void Linking.openURL('https://www.openstreetmap.org/copyright')}
        style={{ position: 'absolute', right: 6, bottom: 4, fontFamily: Fonts.body, fontSize: 10, color: c.inkMuted, backgroundColor: c.surface, opacity: 0.85, paddingHorizontal: 5, borderRadius: 4, overflow: 'hidden' }}>
        Pubs © OpenStreetMap contributors
      </Text>
    </View>
  );
}

/** A pub's name over its marker, shown once the map is zoomed in. */
function NameTag({ name }: { name: string }) {
  return (
    <View style={styles.tag}>
      <Text numberOfLines={1} style={{ fontFamily: Fonts.bodySemi, fontSize: 11, color: '#17110D' }}>
        {name}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // A pint seen from above: stout with a cream head around it.
  pint: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#17110D', borderWidth: 3, borderColor: '#F6EEDC', shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  tag: { backgroundColor: 'rgba(255,255,255,0.95)', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, marginBottom: 3, maxWidth: 150, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.2)' },
});

function ScorePin({ index, tier }: { index: number; tier: PubWithScore['score']['award'] }) {
  const c = usePalette();
  const bg = tier === 'exceptional' ? c.stout : tier === 'gold' ? c.brass : tier === 'recommended' ? '#8A6516' : '#FFFFFF';
  const fg = tier === 'exceptional' ? c.brass : tier === 'gold' ? c.stout : tier === 'recommended' ? '#FFFFFF' : '#17110D';
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={{ backgroundColor: bg, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, minWidth: 34, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(0,0,0,0.12)' }}>
        <Text style={{ fontFamily: Fonts.display, fontSize: 16, color: fg }}>{index}</Text>
      </View>
      <View style={{ width: 8, height: 8, backgroundColor: bg, transform: [{ rotate: '45deg' }], marginTop: -5 }} />
    </View>
  );
}

/** One pub on a small map. Tapping it opens walking directions in the phone's maps app. */
export function PubMiniMap({ pub }: { pub: PubWithScore }) {
  const c = usePalette();
  const directions = () =>
    void Linking.openURL(
      Platform.OS === 'ios'
        ? `http://maps.apple.com/?daddr=${pub.lat},${pub.lng}&dirflg=w`
        : `https://www.google.com/maps/dir/?api=1&destination=${pub.lat},${pub.lng}&travelmode=walking`,
    );
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={`Walking directions to ${pub.name}`} onPress={directions} style={{ height: 150, borderRadius: 18, overflow: 'hidden', backgroundColor: c.surfaceMuted }}>
      <MapView
        pointerEvents="none"
        style={{ flex: 1 }}
        initialRegion={{ latitude: pub.lat, longitude: pub.lng, latitudeDelta: 0.006, longitudeDelta: 0.01 }}
        scrollEnabled={false}
        zoomEnabled={false}
        pitchEnabled={false}
        rotateEnabled={false}
        showsPointsOfInterests={false}
        toolbarEnabled={false}>
        <Marker coordinate={{ latitude: pub.lat, longitude: pub.lng }} anchor={{ x: 0.5, y: 1 }} tracksViewChanges={false}>
          {pub.score.index != null ? <ScorePin index={pub.score.index} tier={pub.score.award} /> : <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: c.brand, borderWidth: 3, borderColor: '#fff' }} />}
        </Marker>
      </MapView>
    </Pressable>
  );
}
