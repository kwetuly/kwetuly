import { Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { fillText, itemDayPrice, itemPrice, marketText } from '@kwetuly/shared';
import { Badge } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { CardWithPhoto } from '@/lib/market';
import { useType } from '@/lib/use-type';
import { brand, colors, radius, space } from '@/theme';

// A light item card (slice S13), like the website's: a 4:3 photo box coloured before it loads, the name,
// the seller's own price, condition and the seller's name. Sample items keep their label.
export function MarketCard({ item, showSeller = true }: { item: CardWithPhoto; showSeller?: boolean }) {
  const { locale } = useI18n();
  const { type, font } = useType();
  const t = marketText(locale);
  const price = item.listing_type === 'rent' ? itemDayPrice(item) : itemPrice(item);
  const priceLine = price ? (item.listing_type === 'rent' ? fillText(t.perDay, { price }) : price) : t.askPrice;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={[item.title, priceLine, t.conditions[item.condition], item.is_sample ? t.sample : null, showSeller ? item.seller?.name : null].filter(Boolean).join(', ')}
      onPress={() => router.push(`/market/${item.id}` as Href)}
      style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.8 : 1, borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.card })}
    >
      <View style={{ aspectRatio: 4 / 3, backgroundColor: item.photo?.placeholder ?? colors.fill }}>
        {item.photo ? <Image source={{ uri: item.photo.thumbUrl }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={150} /> : null}
        {item.is_sample ? (
          <View style={{ position: 'absolute', top: space.sm, left: space.sm }}>
            <Badge label={t.sample} tone="sand" />
          </View>
        ) : null}
      </View>
      <View style={{ padding: space.md, gap: space.xxs }}>
        <Text numberOfLines={2} style={{ ...type.callout, ...font.semibold }}>{item.title}</Text>
        <Text style={{ ...type.callout, ...font.semibold, color: brand.link }}>{priceLine}</Text>
        <Text style={type.meta}>{[t.conditions[item.condition], item.listing_type === 'rent' ? t.types.rent : null].filter(Boolean).join(' · ')}</Text>
        {showSeller && item.seller ? <Text numberOfLines={1} style={type.meta}>{item.seller.name}</Text> : null}
      </View>
    </Pressable>
  );
}
