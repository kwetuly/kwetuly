import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, router, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { useQuery } from '@tanstack/react-query';
import { BUSINESS_TYPES, ORDER_TYPES, coverGalleryText, fillText, isReservableType, orderMessage, reserveText, type OrderMode } from '@kwetuly/shared';
import { BusinessBadge } from '@/components/business-card';
import { CoverPhoto, PhotoGrid } from '@/components/photo-grid';
import { ProfileHeader, SegmentedTabs } from '@/components/profile-header';
import { oldPhoto, oldPhotoLinks, useProfileMedia } from '@/lib/profile-media';
import { GLYPHS } from '@/components/glyph';
import { PhotoCredits, SampleOffer } from '@/components/sample-offer';
import { SellerProducts, useSellerProducts } from '@/components/seller-products';
import { Avatar, Button, Card, Chip, Field, FormMessage, Muted, ScreenState, SectionTitle } from '@/components/ui';
import { useProfile, useSession } from '@/lib/auth';
import { askBusiness, getBusiness } from '@/lib/businesses';
import { useI18n } from '@/lib/i18n';
import { openExternal } from '@/lib/open-external';
import { useNeedsSetup, welcomeHref } from '@/lib/onboarding';
import { reservationEntry } from '@/lib/reservations';
import { useType } from '@/lib/use-type';
import { brand, colors, layout, media, radius, space } from '@/theme';

// A listed business, its badge (if any) and a question form, like /businesses/[id] on the website.
export default function BusinessScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale } = useI18n();
  const bt = t.business;
  const { type } = useType();
  const { session } = useSession();
  const profile = useProfile();
  const business = useQuery({ queryKey: ['business', id], queryFn: () => getBusiness(id) });
  const [name, setName] = useState(profile.data?.full_name ?? '');
  const [contact, setContact] = useState(profile.data?.phone ?? session?.user.email ?? '');
  const [text, setText] = useState('');
  const [mode, setMode] = useState<OrderMode>('deliver');
  const [where, setWhere] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const b = business.data;
  // Restaurants, spas and salons that take reservations (slice 2); 'soon' while the database part is missing.
  // Samples have not joined, so no Reserve (QA 6).
  const reservable = !!b && !b.is_sample && isReservableType(b.business_type);
  const entry = useQuery({ queryKey: ['reservation-entry', id], queryFn: () => reservationEntry(id), enabled: reservable });
  const needsSetup = useNeedsSetup();
  // Cover, gallery and tabs (slice S6) while feature.cover_gallery is on. The photos are read with either
  // look, so a photo copied into `media` still shows (and a removed one never does) when it is off.
  const { on: galleryOn, media: gallery } = useProfileMedia('provider', b?.id, b?.photos ?? [], !!b?.is_sample);
  const [tab, setTab] = useState<'about' | 'products' | 'photos'>('about');
  // The business's Products (slice S13), while feature.marketplace is on.
  const products = useSellerProducts('provider', b?.id);
  if (!b) return <ScreenState screen loading={business.isLoading} error={business.error} onRetry={() => business.refetch()} empty emptyText={t.ux.notFoundTitle} />;
  const isShop = ORDER_TYPES.includes(b.business_type);
  // Old look: the main photo, then the gallery, as before.
  // The main photo's link is rebuilt from its object name too (security N2).
  const mainPhoto = oldPhotoLinks([b.photo_url], b.is_sample)[0] ?? null;
  const photos = [...new Set([mainPhoto, ...gallery.gallery.map((p) => p.url)].filter((p): p is string => !!p))].slice(0, 7);
  const cover = gallery.cover ?? (mainPhoto ? oldPhoto(mainPhoto) : null);
  const cg = coverGalleryText(locale);
  const tabs = galleryOn
    ? [
        { id: 'about' as const, label: cg.tabs.about },
        ...(products.shown ? [{ id: 'products' as const, label: cg.tabs.products }] : []),
        ...(gallery.gallery.length > 0 ? [{ id: 'photos' as const, label: cg.tabs.photos }] : []),
      ]
    : [];
  const shownTab = tabs.some((x) => x.id === tab) ? tab : 'about';

  async function send() {
    if (!name.trim() || !contact.trim() || !text.trim()) return setMessage({ tone: 'error', text: t.auth.error });
    // An enquiry from a signed-in account needs a finished account (the database checks the same).
    if (needsSetup) return router.push(welcomeHref(`/business/${b!.id}`));
    setBusy(true);
    try {
      await askBusiness({ providerId: b!.id, userId: session?.user.id, name, contact, message: isShop ? orderMessage(mode, where.trim(), text.trim()) : text });
      setText('');
      setWhere('');
      setMessage({ tone: 'ok', text: bt.sent });
    } catch {
      setMessage({ tone: 'error', text: t.auth.error });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: layout.screenX, gap: space.lg, paddingBottom: space.huge }}>
      <Stack.Title>{b.business_name}</Stack.Title>
      {galleryOn ? (
        <>
          <ProfileHeader
            cover={cover ? <CoverPhoto cover={cover} label={fillText(cg.coverAlt, { name: b.business_name })} name={b.business_name} /> : null}
            avatar={<Avatar name={b.business_name} size={72} />}
            name={b.business_name}
            kindLine={BUSINESS_TYPES.find((x) => x.id === b.business_type)?.[locale]}
          >
            <Muted>{[b.location, b.base_region].filter(Boolean).join(', ')}</Muted>
          </ProfileHeader>
          <SegmentedTabs label={cg.tabsLabel} tabs={tabs} value={shownTab} onChange={setTab} />
          {shownTab === 'photos' && <PhotoGrid photos={gallery.gallery} name={b.business_name} />}
          {shownTab === 'products' && <SellerProducts query={products} />}
        </>
      ) : (
      <View style={{ gap: space.xs }}>
        <Text style={{ ...type.label, color: brand.link }}>{BUSINESS_TYPES.find((x) => x.id === b.business_type)?.[locale]}</Text>
        <Text accessibilityRole="header" style={type.title2}>{b.business_name}</Text>
        <Muted>{[b.location, b.base_region].filter(Boolean).join(', ')}</Muted>
      </View>
      )}
      {shownTab === 'about' && (
      <>
      {!galleryOn && photos.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -layout.screenX }} contentContainerStyle={{ gap: space.sm, paddingHorizontal: layout.screenX }}>
          {photos.map((src) => (
            <Image key={src} source={{ uri: src }} style={{ backgroundColor: colors.fill, width: media.hero, height: media.cardPhoto, borderRadius: radius.media }} contentFit="cover" accessibilityLabel={b.business_name} />
          ))}
        </ScrollView>
      )}
      {b.is_sample && <PhotoCredits urls={galleryOn ? [mainPhoto, ...gallery.gallery.map((p) => p.url)] : photos} />}
      <BusinessBadge business={b} full />
      {b.has_referral_agreement && <Muted>{bt.commissionNote}</Muted>}
      {reservable && (entry.data === 'open' || entry.data === 'soon') && (
        <Card>
          <SectionTitle>{reserveText(locale).reserve}</SectionTitle>
          <Muted>{reserveText(locale).reserveHint}</Muted>
          {/* Outline: Send in the question form is this screen's one filled button. */}
          <Button
            title={reserveText(locale).reserve}
            variant="outline"
            icon={GLYPHS.calendar}
            disabled={entry.data === 'soon'}
            accessibilityLabel={entry.data === 'soon' ? `${reserveText(locale).reserve}. ${reserveText(locale).soon}` : undefined}
            onPress={() => router.push({ pathname: '/reserve/[id]', params: { id: b.id } } as unknown as Href)}
          />
          {entry.data === 'soon' && <Muted>{reserveText(locale).soon}</Muted>}
        </Card>
      )}
      {b.story && <Text selectable style={type.callout}>{b.story}</Text>}
      {b.website && <Button title={bt.website} variant="outline" size="md" icon={GLYPHS.globe} onPress={() => openExternal(b.website, { inApp: true })} />}
      {/* Sample businesses only (security finding F1). */}
      {b.is_sample && !products.on && <SampleOffer providerId={b.id} />}
      {!galleryOn && products.shown && <SellerProducts query={products} />}
      </>
      )}

      <Card>
        <SectionTitle>{(isShop ? bt.orderTitle : bt.askTitle).replace('{name}', b.business_name)}</SectionTitle>
        {/* Sample listings: the business has not joined, so the message goes to Kwetuly. */}
        <Muted>{b.is_sample ? bt.askBodySample : isShop ? bt.orderBody : bt.askBody}</Muted>
        <Field label={t.profile.name} value={name} onChangeText={setName} />
        <Field label={t.profile.contact} value={contact} onChangeText={setContact} autoCapitalize="none" />
        {isShop && (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              <Chip label={bt.orderDeliver} active={mode === 'deliver'} onPress={() => setMode('deliver')} />
              <Chip label={bt.orderCollect} active={mode === 'collect'} onPress={() => setMode('collect')} />
            </View>
            <Field label={bt.orderWhere} value={where} onChangeText={setWhere} />
          </>
        )}
        <Field label={isShop ? bt.orderWhat : t.profile.message} value={text} onChangeText={setText} multiline />
        <FormMessage message={message} />
        <Button title={t.profile.send} onPress={send} loading={busy} />
      </Card>
    </ScrollView>
  );
}
