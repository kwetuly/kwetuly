import { useState } from 'react';
import { Stack, router, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MARKETPLACE_LIMITS, fillText, marketSellerErrorText, marketSellerText, marketText, marketplaceCategories, type ListingType, type MarketplaceCategory } from '@kwetuly/shared';
import { GLYPHS } from '@/components/glyph';
import { SignInPrompt } from '@/components/sign-in-prompt';
import { Badge, Button, Card, ChipSelect, EmptyState, Field, FormMessage, FormScreen, ListGroup, ListRow, Muted, ScreenState, SectionTitle } from '@/components/ui';
import { useSession } from '@/lib/auth';
import { useFeatureOn, useFeatures } from '@/lib/features';
import { useI18n } from '@/lib/i18n';
import { createItem, getMySellers, listMyItems, MarketError } from '@/lib/market';

// The seller's items (slice S13), like /dashboard/products on the website: status, shown or hidden, and
// "Add an item". Seller texts in English and Kiswahili.
export default function MyProductsScreen() {
  const { locale } = useI18n();
  const s = marketSellerText(locale);
  const m = marketText(locale);
  const { session } = useSession();
  const userId = session?.user.id;
  const client = useQueryClient();
  const features = useFeatures();
  const on = useFeatureOn('marketplace');
  const rentalsOn = useFeatureOn('marketplace_rentals');
  const sellers = useQuery({ queryKey: ['my-sellers', userId], queryFn: () => getMySellers(userId!), enabled: !!userId });
  const items = useQuery({ queryKey: ['my-products', userId], queryFn: () => listMyItems(sellers.data!), enabled: !!sellers.data });
  const approved = (sellers.data ?? []).filter((x) => x.approved);
  const [sellerId, setSellerId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<MarketplaceCategory | null>(null);
  const [listingType, setListingType] = useState<ListingType>('sell');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  if (!session) {
    return (
      <FormScreen>
        <Stack.Screen options={{ title: s.title }} />
        <SignInPrompt />
      </FormScreen>
    );
  }
  if (!sellers.data || !items.data || !features.data) {
    const error = sellers.error ?? items.error ?? features.error;
    if (sellers.data && sellers.data.length === 0) {
      return (
        <FormScreen>
          <Stack.Screen options={{ title: s.title }} />
          <EmptyState glyph={GLYPHS.store} text={s.forSellersOnly} />
        </FormScreen>
      );
    }
    return (
      <>
        <Stack.Screen options={{ title: s.title }} />
        <ScreenState screen loading={!error} error={error} onRetry={() => {
          if (features.error) void features.refetch();
          if (sellers.error) void sellers.refetch();
          if (items.error) void items.refetch();
        }} retryLabel={s.retry} />
      </>
    );
  }

  const seller = approved.find((x) => x.id === sellerId) ?? approved[0];
  async function add() {
    if (!seller) return;
    if (title.trim().length < MARKETPLACE_LIMITS.titleMin) return setMessage({ tone: 'error', text: marketSellerErrorText('input:title', locale) });
    if (!category) return setMessage({ tone: 'error', text: marketSellerErrorText('input:category', locale) });
    setMessage(null);
    setBusy(true);
    try {
      const id = await createItem(seller, title, category, rentalsOn ? listingType : 'sell');
      setTitle('');
      setCategory(null);
      await client.invalidateQueries({ queryKey: ['my-products'] });
      router.push(`/my-products/${id}` as Href);
    } catch (e) {
      setMessage({ tone: 'error', text: marketSellerErrorText(e instanceof MarketError ? e.message : 'marketplace:generic', locale) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormScreen>
      <Stack.Screen options={{ title: s.title }} />
      <Muted>{s.intro}</Muted>
      {!on && <Card><Muted>{s.switchedOff}</Muted></Card>}
      {items.data.length === 0 ? (
        <Muted>{s.empty}</Muted>
      ) : (
        <ListGroup>
          {items.data.map((row) => (
            <ListRow
              key={row.id}
              title={row.title}
              subtitle={`${s.status[row.status]} · ${row.is_published ? s.shown : s.hidden}`}
              accessory={row.status === 'approved' ? <Badge label={s.status.approved} tone="mint" /> : undefined}
              onPress={() => router.push(`/my-products/${row.id}` as Href)}
            />
          ))}
        </ListGroup>
      )}
      {on && approved.length === 0 && <Card><Muted>{s.notApproved}</Muted></Card>}
      {on && approved.length > 0 && (
        <Card>
          <SectionTitle>{s.add}</SectionTitle>
          <Muted>{s.addIntro}</Muted>
          <Muted>{fillText(s.count, { n: items.data.length, max: MARKETPLACE_LIMITS.itemsPerSeller })}</Muted>
          {approved.length > 1 && (
            <ChipSelect
              label={s.sellAs}
              multiple={false}
              options={approved.map((x) => ({ value: x.id, label: x.kind === 'guide' ? fillText(s.asGuide, { name: x.name }) : x.name }))}
              selected={[seller.id]}
              onChange={([v]) => setSellerId(v)}
            />
          )}
          <Field label={s.fields.title} value={title} onChangeText={setTitle} maxLength={MARKETPLACE_LIMITS.titleMax} />
          <ChipSelect label={s.fields.category} multiple={false} options={marketplaceCategories.map((c) => ({ value: c, label: m.categories[c] }))} selected={category ? [category] : []} onChange={([v]) => setCategory(v)} />
          {rentalsOn && (
            <ChipSelect label={s.fields.type} multiple={false} options={[{ value: 'sell' as const, label: m.types.sell }, { value: 'rent' as const, label: m.types.rent }]} selected={[listingType]} onChange={([v]) => setListingType(v)} />
          )}
          <FormMessage message={message} />
          <Button title={s.add} onPress={add} loading={busy} />
        </Card>
      )}
    </FormScreen>
  );
}
