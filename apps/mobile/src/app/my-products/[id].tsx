import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Stack, router, useLocalSearchParams, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BANNED_GOODS_PLACEHOLDER,
  MARKETPLACE_LIMITS,
  REGIONS,
  bannedGoods,
  fillText,
  hasProductPhoto,
  itemPublic,
  marketSellerErrorText,
  marketSellerText,
  marketText,
  marketplaceCategories,
  variantPrice,
  type ListingSpec,
} from '@kwetuly/shared';
import { MarketGate } from '@/components/market-gate';
import { MediaField } from '@/components/media-field';
import { OptionPicker } from '@/components/option-picker';
import { SignInPrompt } from '@/components/sign-in-prompt';
import { Badge, Button, Card, ChipSelect, DetailRow, Field, FormMessage, FormScreen, Muted, ScreenState, SectionTitle, Toggle } from '@/components/ui';
import { useSession } from '@/lib/auth';
import { useFeatureOn, useSwitch } from '@/lib/features';
import { useI18n } from '@/lib/i18n';
import { MarketError, addVariant, deleteItem, getMyItem, removeVariant, saveItem, setShown, submitItem, type ItemForm, type MyItem } from '@/lib/market';
import { useType } from '@/lib/use-type';
import { space } from '@/theme';

/** A message shown next to the button that caused it (QA L6). */
type Message = { at: string; tone: 'ok' | 'error'; text: string } | null;
const EMPTY_VARIANT = { label: '', size: '', colour: '', stock: '', price_tzs: '', price_usd: '' };

const toForm = (x: MyItem['item']): ItemForm => ({
  title: x.title,
  description: x.description ?? '',
  category: x.category,
  listing_type: x.listing_type,
  condition: x.condition,
  condition_note: x.condition_note ?? '',
  brand: x.brand ?? '',
  region: x.region ?? '',
  price_tzs: x.price_tzs != null ? String(x.price_tzs) : '',
  price_usd: x.price_usd != null ? String(x.price_usd) : '',
  price_per_day_tzs: x.price_per_day_tzs != null ? String(x.price_per_day_tzs) : '',
  price_per_day_usd: x.price_per_day_usd != null ? String(x.price_per_day_usd) : '',
  price_note: x.price_note ?? '',
  deposit_note: x.deposit_note ?? '',
  stock: x.stock != null ? String(x.stock) : '',
  pickup: x.pickup,
  delivery: x.delivery,
  delivery_note: x.delivery_note ?? '',
  specs: x.specs ?? [],
});

// The seller's item editor (slice S13), like the website's: fields, details table, product photos
// (private until Kwetuly approves them), options, the banned goods list, "Send for review" (which saves
// first), show or hide, delete. "Save" is the one filled button. Only the seller's own items open here.
export default function MyProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { locale } = useI18n();
  const { type, font } = useType();
  const s = marketSellerText(locale);
  const m = marketText(locale);
  const { session } = useSession();
  const userId = session?.user.id;
  const client = useQueryClient();
  const market = useSwitch('marketplace');
  const on = market.state === 'on';
  const rentalsOn = useFeatureOn('marketplace_rentals');
  const data = useQuery({ queryKey: ['my-product', id, userId], queryFn: () => getMyItem(id, userId!), enabled: !!id && !!userId });
  const [draft, setDraft] = useState<ItemForm | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [bannedOk, setBannedOk] = useState(false);
  const [variant, setVariant] = useState(EMPTY_VARIANT);

  // The seller's unsaved changes, over the saved item.
  const current = draft ?? (data.data ? toForm(data.data.item) : null);

  if (!session) {
    return (
      <FormScreen>
        <Stack.Screen options={{ title: s.title }} />
        <SignInPrompt />
      </FormScreen>
    );
  }
  // Wait for the switches (no "not open" while they load); an off switch still lets the seller see the item.
  if (market.state === 'loading' || market.state === 'error') return <MarketGate state={market.state} retry={market.retry} title={s.title} />;
  if (!data.data || !current) {
    return (
      <>
        <Stack.Screen options={{ title: s.title }} />
        <ScreenState screen loading={data.isLoading} error={data.error} onRetry={() => data.refetch()} retryLabel={s.retry} empty emptyText={s.notFound} emptyAction={{ label: s.back, onPress: () => router.replace('/my-products' as Href) }} />
      </>
    );
  }
  const { item, reviewNote, variants, photos } = data.data;
  const form = current;
  const rent = form.listing_type === 'rent';
  const set = <K extends keyof ItemForm>(key: K) => (value: ItemForm[K]) => setDraft((f) => ({ ...(f ?? form), [key]: value }));
  const specs: ListingSpec[] = [...form.specs, ...(form.specs.length < MARKETPLACE_LIMITS.specsMax ? [{ key: '', value: '' }] : [])];
  const note = (at: string) => (message?.at === at ? <FormMessage message={message} /> : null);
  const errorText = (e: unknown) => marketSellerErrorText(e instanceof MarketError ? e.message : 'marketplace:generic', locale);

  async function run(at: string, action: () => Promise<void>, ok: string, after?: () => void) {
    setBusy(at);
    setMessage(null);
    try {
      await action();
      await Promise.all([client.invalidateQueries({ queryKey: ['my-product', id] }), client.invalidateQueries({ queryKey: ['my-products'] })]);
      after?.();
      setMessage({ at, tone: 'ok', text: ok });
    } catch (e) {
      setMessage({ at, tone: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  // "Send for review" saves the seller's changes first (QA M10), then checks the list and the photo rule
  // (one rule on web and app, QA L7).
  async function submit() {
    if (!bannedOk) return setMessage({ at: 'submit', tone: 'error', text: s.confirmNeeded });
    if (!hasProductPhoto(photos)) return setMessage({ at: 'submit', tone: 'error', text: s.needsPhoto });
    await run(
      'submit',
      async () => {
        if (draft) await saveItem(item.id, draft);
        await submitItem(item.id);
      },
      s.submitted,
      () => setDraft(null),
    );
  }

  function confirmDelete() {
    Alert.alert(s.remove, s.removeConfirm, [
      { text: m.reportCancel, style: 'cancel' },
      {
        text: s.remove,
        style: 'destructive',
        onPress: () =>
          void (async () => {
            setBusy('delete');
            try {
              await deleteItem(item.id, photos);
              await client.invalidateQueries({ queryKey: ['my-products'] });
              router.replace('/my-products' as Href);
            } catch (e) {
              setMessage({ at: 'delete', tone: 'error', text: errorText(e) });
              setBusy(null);
            }
          })(),
      },
    ]);
  }

  return (
    <FormScreen>
      <Stack.Screen options={{ title: item.title }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        <Badge label={s.status[item.status]} tone={item.status === 'approved' ? 'mint' : item.status === 'rejected' ? 'danger' : 'sand'} />
        <Badge label={item.is_published ? s.shown : s.hidden} tone="neutral" />
        {item.is_sample ? <Badge label={m.sample} tone="sand" /> : null}
      </View>
      {!on && <Muted>{s.switchedOff}</Muted>}
      {reviewNote ? (
        <Card>
          <SectionTitle>{s.reviewNote}</SectionTitle>
          <Text selectable style={type.callout}>{reviewNote}</Text>
        </Card>
      ) : null}
      {item.status === 'approved' && <Muted>{s.backToReview}</Muted>}

      <Card>
        <SectionTitle>{s.details}</SectionTitle>
        <Field label={s.fields.title} value={form.title} onChangeText={set('title')} maxLength={MARKETPLACE_LIMITS.titleMax} />
        <Field label={s.fields.description} value={form.description} onChangeText={set('description')} multiline maxLength={MARKETPLACE_LIMITS.descriptionMax} />
        <ChipSelect label={s.fields.category} multiple={false} options={marketplaceCategories.map((c) => ({ value: c, label: m.categories[c] }))} selected={[form.category]} onChange={([v]) => set('category')(v)} />
        <ChipSelect
          label={s.fields.type}
          multiple={false}
          options={[{ value: 'sell' as const, label: m.types.sell }, ...(rentalsOn || item.listing_type === 'rent' ? [{ value: 'rent' as const, label: m.types.rent }] : [])]}
          selected={[form.listing_type]}
          onChange={([v]) => set('listing_type')(v)}
        />
        {!rentalsOn && <Muted>{s.rentalsOff}</Muted>}
        <ChipSelect label={s.fields.condition} multiple={false} options={[{ value: 'new' as const, label: m.conditions.new }, { value: 'used' as const, label: m.conditions.used }]} selected={[form.condition]} onChange={([v]) => set('condition')(v)} />
        <Field label={s.fields.conditionNote} value={form.condition_note} onChangeText={set('condition_note')} multiline maxLength={MARKETPLACE_LIMITS.conditionNoteMax} />
        <Field label={s.fields.brand} value={form.brand} onChangeText={set('brand')} maxLength={MARKETPLACE_LIMITS.brandMax} />
        <OptionPicker
          label={s.fields.region}
          value={form.region}
          options={[
            // An older free-text region stays chosen until the seller picks another (QA N2).
            ...(item.region && !(REGIONS as readonly string[]).includes(item.region) ? [{ value: item.region, label: fillText(s.fields.regionCurrent, { region: item.region }) }] : []),
            { value: '', label: s.fields.regionNone },
            ...REGIONS.map((r) => ({ value: r as string, label: r as string })),
          ]}
          onChange={set('region')}
        />
        <Muted>{s.priceHint}</Muted>
        <Field label={s.fields.priceTzs} value={form.price_tzs} onChangeText={set('price_tzs')} keyboardType="decimal-pad" maxLength={15} />
        <Field label={s.fields.priceUsd} value={form.price_usd} onChangeText={set('price_usd')} keyboardType="decimal-pad" maxLength={15} />
        {rent && (
          <>
            <Field label={s.fields.pricePerDayTzs} value={form.price_per_day_tzs} onChangeText={set('price_per_day_tzs')} keyboardType="decimal-pad" maxLength={15} />
            <Field label={s.fields.pricePerDayUsd} value={form.price_per_day_usd} onChangeText={set('price_per_day_usd')} keyboardType="decimal-pad" maxLength={15} />
            <Field label={s.fields.depositNote} value={form.deposit_note} onChangeText={set('deposit_note')} multiline maxLength={MARKETPLACE_LIMITS.depositNoteMax} hint={s.depositHint} />
          </>
        )}
        <Field label={s.fields.priceNote} value={form.price_note} onChangeText={set('price_note')} maxLength={300} />
        <Field label={s.fields.stock} value={form.stock} onChangeText={set('stock')} keyboardType="number-pad" maxLength={6} hint={s.stockHint} />
        <Toggle label={s.fields.pickup} value={form.pickup} onChange={set('pickup')} />
        <Toggle label={s.fields.delivery} value={form.delivery} onChange={set('delivery')} />
        <Field label={s.fields.deliveryNote} value={form.delivery_note} onChangeText={set('delivery_note')} maxLength={MARKETPLACE_LIMITS.deliveryNoteMax} />
        <SectionTitle>{s.specsTitle}</SectionTitle>
        <Muted>{fillText(s.specsHint, { max: MARKETPLACE_LIMITS.specsMax })}</Muted>
        {specs.map((spec, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Field label={`${s.specKey} ${i + 1}`} value={spec.key} maxLength={MARKETPLACE_LIMITS.specKeyMax} onChangeText={(v) => set('specs')(specs.map((x, j) => (j === i ? { ...x, key: v } : x)).filter((x) => x.key || x.value))} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label={`${s.specValue} ${i + 1}`} value={spec.value} maxLength={MARKETPLACE_LIMITS.specValueMax} onChangeText={(v) => set('specs')(specs.map((x, j) => (j === i ? { ...x, value: v } : x)).filter((x) => x.key || x.value))} />
            </View>
          </View>
        ))}
        {note('save')}
        <Button title={s.save} onPress={() => run('save', () => saveItem(item.id, form), s.saved, () => setDraft(null))} loading={busy === 'save'} disabled={!on} />
      </Card>

      <Card>
        <SectionTitle>{s.photosTitle}</SectionTitle>
        {item.status === 'approved' && <Muted>{s.newPhotoWaits}</Muted>}
        {on ? <MediaField field="product" subjectKind="listing" subjectId={item.id} initial={photos} onChanged={() => void data.refetch()} /> : <Muted>{s.mediaErrors.switched_off}</Muted>}
      </Card>

      <Card>
        <SectionTitle>{s.variantsTitle}</SectionTitle>
        <Muted>{fillText(s.variantsHint, { max: MARKETPLACE_LIMITS.variantsPerItem })}</Muted>
        {variants.length === 0 ? <Muted>{s.noVariants}</Muted> : null}
        {variants.map((v) => (
          <View key={v.id} style={{ gap: space.xs }}>
            <DetailRow label={v.label} value={[v.options?.size, v.options?.colour, variantPrice(v) || null, v.stock != null ? fillText(m.stock, { n: v.stock }) : null].filter(Boolean).join(' · ') || '-'} />
            {note(`rv-${v.id}`)}
            <Button title={s.removeVariant} variant="outline" size="md" accessibilityLabel={`${s.removeVariant}: ${v.label}`} loading={busy === `rv-${v.id}`} onPress={() => run(`rv-${v.id}`, () => removeVariant(item.id, v.id), s.saved)} />
          </View>
        ))}
        {on && variants.length < MARKETPLACE_LIMITS.variantsPerItem && (
          <>
            <Field label={s.variantLabel} value={variant.label} onChangeText={(label) => setVariant((x) => ({ ...x, label }))} maxLength={MARKETPLACE_LIMITS.variantLabelMax} />
            <Field label={s.size} value={variant.size} onChangeText={(size) => setVariant((x) => ({ ...x, size }))} maxLength={MARKETPLACE_LIMITS.variantOptionMax} />
            <Field label={s.colour} value={variant.colour} onChangeText={(colour) => setVariant((x) => ({ ...x, colour }))} maxLength={MARKETPLACE_LIMITS.variantOptionMax} />
            <Field label={s.variantStock} value={variant.stock} onChangeText={(stock) => setVariant((x) => ({ ...x, stock }))} keyboardType="number-pad" maxLength={6} />
            <Field label={s.variantPriceTzs} value={variant.price_tzs} onChangeText={(price_tzs) => setVariant((x) => ({ ...x, price_tzs }))} keyboardType="decimal-pad" maxLength={15} />
            <Field label={s.variantPriceUsd} value={variant.price_usd} onChangeText={(price_usd) => setVariant((x) => ({ ...x, price_usd }))} keyboardType="decimal-pad" maxLength={15} />
            {note('variant')}
            <Button
              title={s.addVariant}
              variant="outline"
              size="md"
              loading={busy === 'variant'}
              onPress={() => run('variant', () => addVariant(item.id, { ...variant, sort: variants.length }), s.saved, () => setVariant(EMPTY_VARIANT))}
            />
          </>
        )}
      </Card>

      {on && (item.status === 'draft' || item.status === 'rejected') && (
        <Card>
          <SectionTitle>{s.bannedTitle}</SectionTitle>
          {BANNED_GOODS_PLACEHOLDER && <Muted>{s.bannedDraft}</Muted>}
          {bannedGoods.map((g) => (
            <Text key={g.id} style={type.callout}>{`- ${locale === 'sw' ? g.sw : g.en}`}</Text>
          ))}
          <Toggle label={s.bannedConfirm} value={bannedOk} onChange={setBannedOk} />
          <Muted>{s.submitHint}</Muted>
          {note('submit')}
          <Button title={s.submit} variant="outline" onPress={submit} loading={busy === 'submit'} />
        </Card>
      )}

      <View style={{ gap: space.sm }}>
        {itemPublic(item) && <Button title={s.view} variant="outline" size="md" onPress={() => router.push(`/market/${item.id}` as Href)} />}
        {note('shown')}
        <Button
          title={item.is_published ? s.hide : s.show}
          variant="outline"
          size="md"
          disabled={!item.is_published && !on}
          loading={busy === 'shown'}
          onPress={() => run('shown', () => setShown(item.id, !item.is_published), s.saved)}
        />
        {note('delete')}
        <Button title={s.remove} variant="outline" size="md" loading={busy === 'delete'} onPress={confirmDelete} />
      </View>
      <Text style={{ ...type.meta, ...font.regular }}>{m.noCheckout}</Text>
    </FormScreen>
  );
}
