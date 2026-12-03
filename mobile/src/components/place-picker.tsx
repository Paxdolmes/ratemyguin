// Find pubs and offers somewhere you aren't: type an area, a street or a postcode. Shows the
// place you picked with a way back to near me.

import { MapPin, Search, X } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';

import { Small } from '@/components/ui';
import { Fonts, usePalette } from '@/constants/theme';
import { useStore } from '@/lib/store';

export function PlacePicker() {
  const c = usePalette();
  const { place, searchPlace, clearPlace } = useStore();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const go = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const why = await searchPlace(text);
    setBusy(false);
    if (why) setProblem(why);
    else setText('');
  };

  return (
    <View style={{ gap: 6 }}>
      {place ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Showing pubs near ${place.label}. Go back to near me`}
          onPress={clearPlace}
          style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.ink, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 }}>
          <MapPin size={14} color={c.bg} />
          <Small style={{ color: c.bg, fontFamily: Fonts.bodySemi }}>Near {place.label}</Small>
          <X size={14} color={c.bg} />
        </Pressable>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.surfaceMuted, borderRadius: 12, paddingHorizontal: 12 }}>
        <Search size={16} color={c.inkMuted} />
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => void go()}
          returnKeyType="search"
          placeholder={place ? 'Somewhere else? Area, street or postcode' : 'Pubs near somewhere else? Area, street or postcode'}
          placeholderTextColor={c.inkSubtle}
          autoCorrect={false}
          accessibilityLabel="Find pubs near a place"
          style={{ flex: 1, fontFamily: Fonts.body, fontSize: 15, color: c.ink, paddingVertical: 10 }}
        />
        {busy ? <ActivityIndicator size="small" color={c.inkMuted} /> : null}
      </View>
      {problem ? <Small style={{ color: c.danger }}>{problem}</Small> : null}
    </View>
  );
}
