import { View } from 'react-native';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { marketText } from '@kwetuly/shared';
import { MarketCard } from '@/components/market-card';
import { Muted, ScreenState, SectionTitle } from '@/components/ui';
import { useFeatureOn } from '@/lib/features';
import { useI18n } from '@/lib/i18n';
import { listSellerItems, type CardWithPhoto } from '@/lib/market';
import { space } from '@/theme';

type SellerProductsQuery = { on: boolean; shown: boolean; query: UseQueryResult<CardWithPhoto[]> };

/** A seller's shown items (slice S13), while feature.marketplace is on. `shown`: the tab has something to show. */
export function useSellerProducts(kind: 'guide' | 'provider', id: string | undefined): SellerProductsQuery {
  const on = useFeatureOn('marketplace');
  const rentalsOn = useFeatureOn('marketplace_rentals');
  const query = useQuery({ queryKey: ['seller-products', kind, id, rentalsOn], queryFn: () => listSellerItems(kind, id!, rentalsOn), enabled: on && !!id, staleTime: 60_000 });
  return { on, shown: on && (!!query.error || (query.data?.length ?? 0) > 0), query };
}

// The Products tab on guide and business screens: only this seller's items, in the seller's own order.
export function SellerProducts({ query: { query } }: { query: SellerProductsQuery }) {
  const { locale } = useI18n();
  const t = marketText(locale);
  const items = query.data ?? [];
  return (
    <View style={{ gap: space.md }}>
      <SectionTitle>{t.productsTitle}</SectionTitle>
      {items.length === 0 ? (
        <ScreenState loading={query.isLoading} error={query.error} onRetry={() => query.refetch()} retryLabel={t.retry} />
      ) : (
        <>
          {items.some((i) => i.is_sample) && <Muted>{t.sampleNote}</Muted>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
            {items.map((item) => (
              <View key={item.id} style={{ width: '47%', flexGrow: 0 }}>
                <MarketCard item={item} showSeller={false} />
              </View>
            ))}
          </View>
        </>
      )}
    </View>
  );
}
