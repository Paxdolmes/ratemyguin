import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView } from 'react-native';

import { Body, Button, Card, H1, Segmented, Small } from '@/components/ui';
import { Fonts, usePalette } from '@/constants/theme';
import { useStore } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

type Opening = {
  id: string; name: string; address: string | null; neighbourhood: string | null; status: 'open' | 'coming_soon';
  opened_label: string; blurb: string | null; source_name: string; source_url: string; pub_id: string | null;
};

/** A pub that appeared, reopened or changed name on OpenStreetMap, found by the weekly refresh. */
type MapChange = { pub_id: string; name: string; neighbourhood: string | null; kind: 'new' | 'renamed' | 'reopened'; old_name: string | null; detected_on: string };

type Tab = 'open' | 'coming_soon' | 'map';

export default function NewOpenings() {
  const c = usePalette();
  const { pubs } = useStore();
  const [tab, setTab] = useState<Tab>('open');
  const [list, setList] = useState<Opening[] | null>(isSupabaseConfigured ? null : []);
  const [changes, setChanges] = useState<MapChange[] | null>(isSupabaseConfigured ? null : []);
  // The city of the nearest pub we know of: London until the phone shares where it is.
  const city = useMemo(() => [...pubs].sort((a, b) => (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity))[0]?.city ?? 'London', [pubs]);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase
      .from('openings')
      .select('id,name,address,neighbourhood,status,opened_label,blurb,source_name,source_url,pub_id')
      .order('sort_on', { ascending: false })
      .then(({ data }) => setList((data ?? []) as Opening[]), () => setList([]));
  }, []);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase
      .rpc('new_on_the_map', { p_city: city, p_weeks: 8 })
      .then(({ data }) => setChanges((data ?? []) as MapChange[]), () => setChanges([]));
  }, [city]);
  const shown = (list ?? []).filter((o) => o.status === tab);
  const count = (n: number | undefined) => (n == null ? '' : ` (${n})`);

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 20, gap: 12, paddingBottom: 48 }}>
      <Stack.Screen options={{ title: 'New openings' }} />
      <H1>New pubs, first pints</H1>
      <Segmented
        options={[
          { value: 'open', label: `Just opened${count(list?.filter((o) => o.status === 'open').length)}` },
          { value: 'coming_soon', label: `Coming soon${count(list?.filter((o) => o.status === 'coming_soon').length)}` },
          { value: 'map', label: `On the map${count(changes?.length)}` },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'map' ? (
        <>
          <Small>New, reopened and renamed pubs in {city} over the last eight weeks, from OpenStreetMap. Updated every Monday.</Small>
          {changes === null ? <Body muted>Loading…</Body> : null}
          {changes !== null && changes.length === 0 ? (
            <Card style={{ alignItems: 'center', paddingVertical: 24 }}>
              <Body muted style={{ textAlign: 'center' }}>Nothing new on the map lately. Check back on Monday.</Body>
            </Card>
          ) : null}
          {(changes ?? []).map((m) => (
            <Card key={m.pub_id} style={{ gap: 6 }}>
              <Small style={{ color: c.brand, fontFamily: Fonts.bodySemi }}>
                {m.kind === 'new' ? 'New on the map' : m.kind === 'reopened' ? 'Reopened' : `New name, was ${m.old_name}`}
                {` · ${new Date(m.detected_on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}
                {m.neighbourhood ? ` · ${m.neighbourhood}` : ''}
              </Small>
              <Body style={{ fontFamily: Fonts.display, fontSize: 24 }}>{m.name}</Body>
              <Button label="Rate the first pint" onPress={() => router.push(`/pub/${m.pub_id}`)} />
            </Card>
          ))}
        </>
      ) : (
        <>
          {list === null ? <Body muted>Loading…</Body> : null}
          {list !== null && shown.length === 0 ? (
            <Card style={{ alignItems: 'center', paddingVertical: 24 }}>
              <Body muted style={{ textAlign: 'center' }}>{tab === 'open' ? 'No new openings right now. Check back soon.' : 'Nothing announced yet. Check back soon.'}</Body>
            </Card>
          ) : null}
          {shown.map((o) => (
            <Card key={o.id} style={{ gap: 6 }}>
              <Small style={{ color: c.brand, fontFamily: Fonts.bodySemi }}>
                {o.opened_label}
                {o.neighbourhood ? ` · ${o.neighbourhood}` : ''}
              </Small>
              <Body style={{ fontFamily: Fonts.display, fontSize: 24 }}>{o.name}</Body>
              {o.blurb ? <Body>{o.blurb}</Body> : null}
              {o.address ? <Small>{o.address}</Small> : null}
              {o.pub_id ? <Button label={o.status === 'open' ? 'Rate the first pint' : 'See the pub'} onPress={() => router.push(`/pub/${o.pub_id}`)} /> : null}
              <Pressable onPress={() => void Linking.openURL(o.source_url)}>
                <Small>Via {o.source_name}</Small>
              </Pressable>
            </Card>
          ))}
        </>
      )}
    </ScrollView>
  );
}
