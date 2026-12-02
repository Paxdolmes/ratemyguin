// What a pint of Guinness costs in a city: the middle price drinkers paid each month, from
// the prices they enter when they rate. Shown once a month has at least five prices.

import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Card, Small } from '@/components/ui';
import { Fonts, usePalette } from '@/constants/theme';
import { formatPrice } from '@/lib/store';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

type Month = { month: string; median_pence: number; pints: number };

const monthName = (m: Month) => new Date(m.month).toLocaleDateString('en-GB', { month: 'long' });

export function PriceIndexCard({ city }: { city: string }) {
  const c = usePalette();
  const [months, setMonths] = useState<Month[]>([]);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    supabase
      .rpc('price_index', { p_city: city })
      .then(({ data }) => setMonths((data ?? []) as Month[]), () => setMonths([]));
  }, [city]);
  if (months.length === 0) return null;

  const last = months[months.length - 1];
  const before = months.length > 1 ? months[months.length - 2] : null;
  const change = before ? last.median_pence - before.median_pence : 0;
  const top = Math.max(...months.map((m) => m.median_pence));
  const low = Math.min(...months.map((m) => m.median_pence));

  return (
    <Card style={{ gap: 8 }}>
      <Small>What a pint of Guinness costs in {city}</Small>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
        <Text style={{ fontFamily: Fonts.display, fontSize: 40, lineHeight: 44, color: c.ink }}>{formatPrice(last.median_pence)}</Text>
        {before && change !== 0 ? (
          <Small style={{ color: change > 0 ? c.danger : c.success, marginBottom: 6 }}>
            {change > 0 ? 'Up' : 'Down'} {Math.abs(change)}p on {monthName(before)}
          </Small>
        ) : null}
      </View>
      {months.length > 1 ? (
        <View accessible accessibilityLabel={`Monthly prices: ${months.map((m) => `${monthName(m)} ${formatPrice(m.median_pence)}`).join(', ')}`} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 36 }}>
          {months.map((m) => (
            <View
              key={m.month}
              style={{ flex: 1, borderRadius: 3, backgroundColor: m === last ? c.brand : c.brandTint, height: 8 + (top === low ? 14 : ((m.median_pence - low) / (top - low)) * 28) }}
            />
          ))}
        </View>
      ) : null}
      <Small>
        The middle price paid in {monthName(last)}, from {last.pints} pints rated with a price.
      </Small>
    </Card>
  );
}
