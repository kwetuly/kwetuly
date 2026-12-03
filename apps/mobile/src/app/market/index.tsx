import { useDeferredValue, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { MARKET_PAGE_SIZE, REGIONS, fillText, marketSearchText, marketSorts, marketText, marketplaceCategories, type ListingCondition, type ListingType, type MarketCurrency, type MarketFilters, type MarketSort, type MarketplaceCategory } from '@kwetuly/shared';
import { GLYPHS } from '@/components/glyph';
import { MarketCard } from '@/components/market-card';
import { Button, Chip, ChipRow, ChipSelect, EmptyState, Field, Muted, ScreenState, SearchField } from '@/components/ui';
import { useFeatureOn, useFeatures } from '@/lib/features';
import { useI18n } from '@/lib/i18n';
import { listMarket } from '@/lib/market';
import { useType } from '@/lib/use-type';
import { colors, layout, radius, space } from '@/theme';

// The market (slice S13), like /market on the website: newest first or by price, 24 at a time, with
// search, category chips and more filters in a panel. Never ranked across sellers by their own order.
export default function MarketScreen() {
  const { locale } = useI18n();
  const { type } = useType();
  const t = marketText(locale);
  const features = useFeatures();
  const on = useFeatureOn('marketplace');
  const rentalsOn = useFeatureOn('marketplace_rentals');
  const [search, setSearch] = useState('');
  const q = useDeferredValue(marketSearchText(search));
  const [category, setCategory] = useState<MarketplaceCategory | null>(null);
  const [listingType, setListingType] = useState<ListingType | null>(null);
  const [condition, setCondition] = useState<ListingCondition | null>(null);
  const [region, setRegion] = useState<string | null>(null);
  const [sort, setSort] = useState<MarketSort>('newest');
  const [currency, setCurrency] = useState<MarketCurrency>('tzs');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [panel, setPanel] = useState(false);
  const amount = (v: string) => (/^\d{1,12}$/.test(v.trim()) ? Number(v.trim()) : null);
  const filters: Omit<MarketFilters, 'page'> = { type: rentalsOn ? listingType : null, condition, category, q, region, currency, min: amount(min), max: amount(max), sort };

  const query = useInfiniteQuery({
    queryKey: ['market', filters, rentalsOn],
    queryFn: ({ pageParam }) => listMarket({ ...filters, page: pageParam }, rentalsOn),
    initialPageParam: 1,
    getNextPageParam: (last, all) => (all.length * MARKET_PAGE_SIZE < last.total ? all.length + 1 : undefined),
    enabled: on,
  });
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const total = query.data?.pages[0]?.total ?? 0;
  const filtered = !!(q || category || listingType || condition || region || min || max);
  const clear = () => {
    setSearch('');
    setCategory(null);
    setListingType(null);
    setCondition(null);
    setRegion(null);
    setMin('');
    setMax('');
  };

  if (features.data && !on) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, padding: layout.screenX }}>
        <Stack.Screen options={{ title: t.title }} />
        <EmptyState glyph={GLYPHS.store} text={t.switchedOff} />
      </View>
    );
  }

  const header = (
    <View style={{ gap: space.md, paddingBottom: space.md }}>
      <Muted>{t.intro}</Muted>
      <SearchField label={t.searchLabel} value={search} onChangeText={setSearch} placeholder={t.searchLabel} clearLabel={t.clear} />
      <ChipRow bleed>
        <Chip label={t.allCategories} active={!category} onPress={() => setCategory(null)} />
        {marketplaceCategories.map((c) => <Chip key={c} label={t.categories[c]} active={category === c} onPress={() => setCategory(c)} />)}
      </ChipRow>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        <Button title={t.filtersTitle} variant="outline" size="md" icon={GLYPHS.list} onPress={() => setPanel((x) => !x)} />
        {filtered && <Button title={t.clear} variant="outline" size="md" onPress={clear} />}
      </View>
      {panel && (
        <View style={{ gap: space.md, padding: space.md, backgroundColor: colors.card, borderRadius: radius.card }}>
          {rentalsOn && (
            <ChipSelect label={t.typeLabel} multiple={false} options={[{ value: 'all', label: t.typeAll }, { value: 'sell', label: t.types.sell }, { value: 'rent', label: t.types.rent }]} selected={[listingType ?? 'all']} onChange={([v]) => setListingType(v === 'all' ? null : (v as ListingType))} />
          )}
          <ChipSelect label={t.conditionLabel} multiple={false} options={[{ value: 'all', label: t.conditionAll }, { value: 'new', label: t.conditions.new }, { value: 'used', label: t.conditions.used }]} selected={[condition ?? 'all']} onChange={([v]) => setCondition(v === 'all' ? null : (v as ListingCondition))} />
          <ChipSelect label={t.regionLabel} multiple={false} options={[{ value: 'all', label: t.regionAll }, ...REGIONS.map((r) => ({ value: r, label: r }))]} selected={[region ?? 'all']} onChange={([v]) => setRegion(v === 'all' ? null : v)} />
          <ChipSelect label={t.currencyLabel} multiple={false} options={[{ value: 'tzs', label: 'TZS' }, { value: 'usd', label: 'USD' }]} selected={[currency]} onChange={([v]) => setCurrency(v as MarketCurrency)} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}><Field label={t.priceMin} value={min} onChangeText={setMin} keyboardType="number-pad" maxLength={12} /></View>
            <View style={{ flex: 1 }}><Field label={t.priceMax} value={max} onChangeText={setMax} keyboardType="number-pad" maxLength={12} /></View>
          </View>
          <ChipSelect label={t.sortLabel} multiple={false} options={marketSorts.map((s) => ({ value: s, label: t.sorts[s] }))} selected={[sort]} onChange={([v]) => setSort(v as MarketSort)} />
        </View>
      )}
      {query.data && items.length > 0 && (
        <Text accessibilityLiveRegion="polite" style={type.meta}>{fillText(t.results, { n: total })}</Text>
      )}
      {items.some((i) => i.is_sample) && <Muted>{t.sampleNote}</Muted>}
    </View>
  );

  return (
    <>
      <Stack.Screen options={{ title: t.title }} />
      <FlatList
        style={{ backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: layout.screenX, paddingBottom: space.huge, gap: space.md }}
        columnWrapperStyle={{ gap: space.md }}
        numColumns={2}
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={{ flex: 1, maxWidth: '48.5%' }}>
            <MarketCard item={item} />
          </View>
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <ScreenState
            loading={query.isLoading || !features.data}
            error={query.error}
            onRetry={() => query.refetch()}
            retryLabel={t.retry}
            empty
            emptyGlyph={GLYPHS.store}
            emptyText={filtered ? t.emptyFiltered : t.empty}
            emptyAction={filtered ? { label: t.clear, onPress: clear } : undefined}
          />
        }
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        ListFooterComponent={query.isFetchingNextPage ? <ScreenState loading loadingCount={1} /> : undefined}
        keyboardShouldPersistTaps="handled"
      />
    </>
  );
}
