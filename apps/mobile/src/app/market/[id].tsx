import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Stack, router, useLocalSearchParams, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { fillText, itemDayPrice, itemPrice, limitTexts, marketText, reportReasons, variantPrice, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { GLYPHS } from '@/components/glyph';
import { PhotoGrid } from '@/components/photo-grid';
import { MarketGate } from '@/components/market-gate';
import { Badge, Button, Card, ChipSelect, DetailRow, Field, FormMessage, HeaderIconButton, Muted, ScreenState, SectionTitle } from '@/components/ui';
import { useProfile, useSession } from '@/lib/auth';
import { useFeatureOn, useSwitch } from '@/lib/features';
import { useI18n } from '@/lib/i18n';
import { askSeller, getMarketItem, reportItem } from '@/lib/market';
import { useNeedsSetup, welcomeHref } from '@/lib/onboarding';
import { shareLink } from '@/lib/share';
import { useType } from '@/lib/use-type';
import { brand, colors, layout, space } from '@/theme';

// One item (slice S13), like /market/[id] on the website: photos, price (per day and the seller's own
// deposit text for rentals, with the line that Kwetuly holds no deposit), options, details, handover,
// the seller, "Ask the seller" (this screen's one filled button; not on samples) and "Report this item".
export default function MarketItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t: d, locale } = useI18n();
  const { type, font } = useType();
  const t = marketText(locale);
  const market = useSwitch('marketplace');
  const on = market.state === 'on';
  const rentalsOn = useFeatureOn('marketplace_rentals');
  const { session } = useSession();
  const profile = useProfile();
  const needsSetup = useNeedsSetup();
  const page = useQuery({ queryKey: ['market-item', id], queryFn: () => getMarketItem(id), enabled: !!id && on });
  const [variantId, setVariantId] = useState<string>('any');
  // Null until the person types: then the profile's name and phone fill in once they load (QA M7).
  const [typedName, setName] = useState<string | null>(null);
  const [typedContact, setContact] = useState<string | null>(null);
  const name = typedName ?? profile.data?.full_name ?? '';
  const contact = typedContact ?? profile.data?.phone ?? session?.user.email ?? '';
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [reportResult, setReportResult] = useState<'sent' | ReportErrorCode | null>(null);
  const [reportBusy, setReportBusy] = useState(false);

  if (market.state !== 'on') return <MarketGate state={market.state} retry={market.retry} />;
  const p = page.data;
  if (!p || (p.item.listing_type === 'rent' && !rentalsOn)) {
    return (
      <>
        <Stack.Screen options={{ title: t.title }} />
        <ScreenState screen loading={page.isLoading} error={page.error} onRetry={() => page.refetch()} retryLabel={t.retry} empty emptyText={t.notShown} emptyAction={{ label: t.backToMarket, onPress: () => router.replace('/market' as Href) }} />
      </>
    );
  }
  const { item, variants, photos, seller } = p;
  const rent = item.listing_type === 'rent';
  const price = rent ? itemDayPrice(item) : itemPrice(item);
  const priceLine = price ? (rent ? fillText(t.perDay, { price }) : price) : t.askPrice;
  const stockLine = item.stock == null ? t.stockAsk : item.stock === 0 ? t.stockNone : fillText(t.stock, { n: item.stock });
  const handover = [item.pickup ? t.pickup : null, item.delivery ? t.delivery : null, item.delivery_note].filter(Boolean).join('. ');
  const sellerName = seller?.name ?? '';
  const region = item.region ?? seller?.region ?? null;

  async function send() {
    if (!name.trim() || !contact.trim() || !text.trim()) return setMessage({ tone: 'error', text: t.askError });
    if (needsSetup) return router.push(welcomeHref(`/market/${item.id}`));
    setBusy(true);
    const result = await askSeller({ page: p!, variant: variants.find((v) => v.id === variantId) ?? null, userId: session?.user.id, name, contact, text }).catch(() => 'error' as const);
    setBusy(false);
    if (result === 'sent') {
      setText('');
      setMessage({ tone: 'ok', text: fillText(t.sent, { name: sellerName }) });
    } else {
      setMessage({ tone: 'error', text: result === 'busy' ? limitTexts(locale).tooMany : t.askError });
    }
  }

  async function sendReport() {
    if (!reason) return setReportResult('reason');
    setReportBusy(true);
    const error = await reportItem(item, reason, note).catch(() => 'generic' as const);
    setReportBusy(false);
    setReportResult(error ?? 'sent');
  }

  function cancelReport() {
    setReporting(false);
    setReason(null);
    setNote('');
    setReportResult(null);
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: layout.screenX, gap: space.lg, paddingBottom: space.huge }}>
      <Stack.Title>{item.title}</Stack.Title>
      <HeaderIconButton glyph={GLYPHS.share} accessibilityLabel={t.share} onPress={() => shareLink(`/${locale}/market/${item.id}`, item.title)} />

      <View style={{ gap: space.xs }}>
        <Text style={{ ...type.label, color: brand.link }}>{t.categories[item.category]}</Text>
        <Text accessibilityRole="header" selectable style={type.title2}>{item.title}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          <Badge label={t.conditions[item.condition]} tone="neutral" />
          {rent ? <Badge label={t.types.rent} tone="gold" /> : null}
          {item.is_sample ? <Badge label={t.sample} tone="sand" /> : null}
        </View>
        {item.is_sample ? <Muted>{t.sampleNote}</Muted> : null}
      </View>

      {photos.length > 0 ? <PhotoGrid photos={photos} name={item.title} /> : <Muted>{t.noPhoto}</Muted>}

      <Card>
        <Text style={{ ...type.title3, ...font.bold }}>{priceLine}</Text>
        {item.price_note ? <Muted selectable>{item.price_note}</Muted> : null}
        {rent ? (
          <View style={{ gap: space.xs }}>
            <Text style={{ ...type.callout, ...font.semibold }}>{t.renting}</Text>
            {item.deposit_note ? <Text selectable style={type.callout}>{`${t.deposit}: ${item.deposit_note}`}</Text> : null}
            <Muted>{t.noDeposit}</Muted>
          </View>
        ) : null}
        <Muted>{t.noCheckout}</Muted>
        <Text style={{ ...type.callout, ...font.semibold }}>{stockLine}</Text>
      </Card>

      {item.description ? <Text selectable style={type.callout}>{item.description}</Text> : null}

      <Card>
        {region ? <DetailRow label={t.regionLabel} value={region} /> : null}
        {item.brand ? <DetailRow label={t.brand} value={item.brand} selectable /> : null}
        {item.condition_note ? <DetailRow label={t.conditionNote} value={item.condition_note} selectable /> : null}
        {handover ? <DetailRow label={t.handover} value={handover} /> : null}
        {(item.specs ?? []).map((s, i) => <DetailRow key={i} label={s.key} value={s.value} selectable />)}
        {seller ? (
          <Button
            title={fillText(t.viewSeller, { name: seller.name })}
            variant="outline"
            size="md"
            onPress={() => router.push((seller.kind === 'guide' ? `/guide/${seller.slug}` : `/business/${seller.id}`) as Href)}
          />
        ) : null}
      </Card>

      {variants.length > 0 ? (
        <Card>
          <SectionTitle>{t.variants}</SectionTitle>
          {variants.map((v) => (
            <DetailRow key={v.id} label={v.label} value={[variantPrice(v) || null, v.stock == null ? null : v.stock === 0 ? t.stockNone : fillText(t.stock, { n: v.stock })].filter(Boolean).join(' · ') || '-'} />
          ))}
        </Card>
      ) : null}

      {item.is_sample ? null : (
      <Card>
        <SectionTitle>{t.askTitle}</SectionTitle>
        <Muted>{fillText(t.askIntro, { name: sellerName })}</Muted>
        {variants.length > 0 ? (
          <ChipSelect label={t.variantPick} multiple={false} options={[{ value: 'any', label: t.variantAny }, ...variants.map((v) => ({ value: v.id, label: v.label }))]} selected={[variantId]} onChange={([v]) => setVariantId(v)} />
        ) : null}
        <Field label={t.name} value={name} onChangeText={setName} autoComplete="name" maxLength={120} />
        <Field label={t.contact} value={contact} onChangeText={setContact} autoCapitalize="none" maxLength={160} />
        <Field label={t.message} value={text} onChangeText={setText} multiline maxLength={1800} />
        <FormMessage message={message} />
        <Button title={t.send} onPress={send} loading={busy} />
      </Card>
      )}

      {!reporting ? (
        <Button title={t.report} variant="outline" size="md" onPress={() => setReporting(true)} />
      ) : !session ? (
        <Card>
          <Muted>{t.reportErrors.sign_in}</Muted>
          {/* Sign-in goes back to this item when it is done. */}
          <Button title={d.nav.signIn} variant="outline" size="md" onPress={() => router.push('/sign-in')} />
        </Card>
      ) : reportResult === 'sent' ? (
        <Card><Text accessibilityLiveRegion="polite" style={{ ...type.callout, color: brand.link }}>{t.reportSent}</Text></Card>
      ) : (
        <Card>
          <SectionTitle>{t.reportTitle}</SectionTitle>
          <Muted>{`${t.reportIntro} ${t.reportAnonymous}`}</Muted>
          <ChipSelect label={t.reasonLabel} multiple={false} options={reportReasons.map((r) => ({ value: r, label: t.reasons[r] }))} selected={reason ? [reason] : []} onChange={([v]) => setReason(v)} />
          <Field label={t.noteLabel} value={note} onChangeText={setNote} multiline maxLength={500} />
          {reportResult ? <FormMessage message={{ tone: 'error', text: t.reportErrors[reportResult] }} /> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Button title={t.reportSend} variant="outline" size="md" onPress={sendReport} loading={reportBusy} disabled={reportBusy} />
            <Button title={t.reportCancel} variant="outline" size="md" onPress={cancelReport} disabled={reportBusy} />
          </View>
        </Card>
      )}
    </ScrollView>
  );
}
