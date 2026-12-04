import * as Sharing from 'expo-sharing';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform, Pressable, Share, Text, View, type HostInstance } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';

import { Button, ScreenMessage } from '@/components/ui';
import { Fonts } from '@/constants/theme';
import { SUB_SCORE_LABELS, SUB_SCORES } from '@/domain/scores';
import { useStore } from '@/lib/store';

const STOUT = '#17110D';
const CREAM = '#F6EEDC';
const GILT = '#D4A94A';

// The shareable pint card: always stout and cream, whatever the phone's theme. Shared as a
// 1080 × 1350 picture (Instagram's portrait size), or as a link where pictures can't be made.
export default function PintCard() {
  const { ratingId } = useLocalSearchParams<{ ratingId: string }>();
  const { ratings, pub: findPub } = useStore();
  const card = useRef<HostInstance>(null);
  const [busy, setBusy] = useState(false);
  const r = ratings.find((x) => x.id === ratingId);
  if (!r) return <ScreenMessage message="We couldn't find that rating." />;
  const pub = findPub(r.pubId);
  if (!pub) return <ScreenMessage message="We couldn't find that pub." />;

  const shareLink = () =>
    Share.share({ message: `${r.overall.toFixed(1)}/10 for the Guinness at ${pub.name}. Rated on ratemyGuin: https://ratemyguin.com/pub/?id=${pub.id}` }).catch(() => {});
  const share = async () => {
    setBusy(true);
    try {
      if (Platform.OS !== 'web' && (await Sharing.isAvailableAsync())) {
        const uri = await captureRef(card, { format: 'png', result: 'tmpfile', width: 1080, height: 1350 });
        await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share your pint' });
        return;
      }
      await shareLink();
    } catch {
      await shareLink();
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#0E0A07', padding: 20, gap: 16, justifyContent: 'center' }}>
      <View ref={card} collapsable={false} style={{ aspectRatio: 1080 / 1350, borderRadius: 24, overflow: 'hidden', backgroundColor: STOUT }}>
        <View style={{ backgroundColor: CREAM, paddingHorizontal: 24, paddingTop: 24, paddingBottom: 8 }}>
          <Text style={{ fontFamily: Fonts.bodySemi, fontSize: 13, color: STOUT, opacity: 0.7 }}>{[...new Set([pub.neighbourhood, pub.city])].filter(Boolean).join(', ')}</Text>
          <Text style={{ fontFamily: Fonts.display, fontSize: 28, color: STOUT }} numberOfLines={2}>
            {pub.name}
          </Text>
        </View>
        <Svg width="100%" height={18} viewBox="0 0 100 10" preserveAspectRatio="none">
          <Path d="M0 0 H100 V4 C 90 10, 80 0, 70 5 S 50 10, 40 5 S 20 0, 10 6 S 2 4, 0 6 Z" fill={CREAM} />
        </Svg>
        <View style={{ flex: 1, padding: 24, justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
            <Text style={{ fontFamily: Fonts.display, fontSize: 96, lineHeight: 100, color: CREAM }}>{r.overall.toFixed(1)}</Text>
            <Text style={{ fontFamily: Fonts.bodySemi, fontSize: 22, color: CREAM, opacity: 0.6, marginBottom: 16 }}>/10</Text>
          </View>
          <View style={{ gap: 6 }}>
            {SUB_SCORES.map((k) => (
              <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={{ fontFamily: Fonts.bodySemi, fontSize: 14, color: CREAM, width: 96 }}>{SUB_SCORE_LABELS[k]}</Text>
                <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: '#2E241C' }}>
                  <View style={{ width: `${r[k] * 10}%`, height: 6, borderRadius: 3, backgroundColor: GILT }} />
                </View>
                <Text numberOfLines={1} style={{ fontFamily: Fonts.bodyBold, fontSize: 14, color: CREAM, width: 40, textAlign: 'right' }}>{r[k].toFixed(1)}</Text>
              </View>
            ))}
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <Text style={{ fontFamily: Fonts.bodySemi, fontSize: 14, color: CREAM, opacity: 0.8 }}>{r.anonymous ? 'Anonymous' : `@${r.authorHandle ?? 'you'}`}{r.verification !== 'none' ? ' · Verified visit' : ''}</Text>
            <Text style={{ fontFamily: Fonts.display, fontSize: 18, color: CREAM }}>
              ratemy<Text style={{ color: GILT }}>Guin</Text>
            </Text>
          </View>
        </View>
      </View>
      <Button label={busy ? 'Making your picture…' : 'Share'} disabled={busy} onPress={() => void share()} />
      {Platform.OS !== 'web' ? (
        <Pressable accessibilityRole="button" onPress={() => void shareLink()} hitSlop={8} style={{ alignSelf: 'center' }}>
          <Text style={{ fontFamily: Fonts.bodySemi, color: CREAM, opacity: 0.8 }}>Share a link instead</Text>
        </Pressable>
      ) : null}
      <Button kind="secondary" label="Done" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
    </View>
  );
}
