import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Redirect, Stack, router, type Href } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { cleanPhoto } from '@/lib/clean-photo';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BUSINESS_TYPES, OWNER_BUSINESS_TYPES, REGIONS, coverGalleryOwnerText, isDisplayNameReservedError, isReservedDisplayName, formatUsd, hasValidBadge, isReservableType, reservationInboxText, linkTexts, normaliseProfileWebsite, resolvePhone, type BusinessType } from '@kwetuly/shared';
import { GLYPHS } from '@/components/glyph';
import { Avatar, Badge, Button, Card, ChipSelect, EmptyState, Field, FormMessage, FormScreen, ListGroup, ListRow, MetaItems, Muted, ScreenState, SectionTitle } from '@/components/ui';
import { useProfile, useSession } from '@/lib/auth';
import { getBadgeFee, getMyBusiness, listBusinessEnquiries, requestBadge, saveMyBusiness, type MyBusiness } from '@/lib/businesses';
import { useI18n } from '@/lib/i18n';
import { useNeedsSetup, welcomeHref } from '@/lib/onboarding';
import { ProfileLinksEntry } from '@/components/profile-links-entry';
import { SignInPrompt } from '@/components/sign-in-prompt';
import { PhoneField, initialPhone } from '@/components/phone-field';
import { BusinessSalesCard } from '@/components/referral';
import { useType } from '@/lib/use-type';
import { brand, colors, control, media, space } from '@/theme';

type Upload = { uri: string; mimeType: string };

// Photos are shrunk to at most 1600px and saved as JPEG, which also drops the camera's location data.
async function pickPhoto(): Promise<Upload | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return null;
  const asset = result.assets[0];
  return cleanPhoto(asset, { maxSide: 1600 });
}

// The owner's listing, the paid badge and enquiries, the same as the business dashboard on the website.
export default function MyBusinessScreen() {
  const { t, locale } = useI18n();
  const bt = t.business;
  const { session } = useSession();
  const userId = session?.user.id;
  const profile = useProfile();
  const queryClient = useQueryClient();
  const mine = useQuery({ queryKey: ['my-business', userId], queryFn: () => getMyBusiness(userId!), enabled: !!userId });
  const fee = useQuery({ queryKey: ['badge-fee'], queryFn: getBadgeFee });
  const enquiries = useQuery({ queryKey: ['business-enquiries', mine.data?.id], queryFn: () => listBusinessEnquiries(mine.data!.id), enabled: !!mine.data });

  const needsSetup = useNeedsSetup();
  if (needsSetup) return <Redirect href={welcomeHref('/my-business')} />;
  if (!userId) return <SignInPrompt screen />;
  if (mine.isLoading) return <ScreenState screen loading />;
  return <Editor key={mine.data?.id ?? 'new'} business={mine.data ?? null} userId={userId} defaultPhone={profile.data?.phone ?? ''} fee={fee.data ?? null} enquiries={enquiries.data ?? []} onSaved={() => queryClient.invalidateQueries({ queryKey: ['my-business'] })} t={t} locale={locale} bt={bt} />;
}

function Editor({
  business,
  userId,
  defaultPhone,
  fee,
  enquiries,
  onSaved,
  t,
  locale,
  bt,
}: {
  business: MyBusiness | null;
  userId: string;
  defaultPhone: string;
  fee: number | null;
  enquiries: Awaited<ReturnType<typeof listBusinessEnquiries>>;
  onSaved: () => void;
  t: ReturnType<typeof useI18n>['t'];
  locale: ReturnType<typeof useI18n>['locale'];
  bt: ReturnType<typeof useI18n>['t']['business'];
}) {
  const { type, font } = useType();
  const [f, setF] = useState({
    name: business?.business_name ?? '',
    type: [business?.business_type ?? 'hotel'] as string[],
    region: business ? [business.base_region] : ([] as string[]),
    location: business?.location ?? '',
    story: business?.story ?? '',
    website: business?.website ?? '',
  });
  // WhatsApp: country plus the number as typed; a saved +255… number is shown the local way.
  const savedWhatsapp = business?.provider_private?.whatsapp_number ?? defaultPhone;
  const [whatsapp, setWhatsapp] = useState(() => initialPhone(savedWhatsapp));
  const [photo, setPhoto] = useState<Upload | null>(null);
  const [extra, setExtra] = useState<Upload | null>(null);
  const [licence, setLicence] = useState<Upload | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const set = <K extends keyof typeof f>(key: K) => (value: (typeof f)[K]) => setF((current) => ({ ...current, [key]: value }));
  const today = new Date().toISOString().slice(0, 10);
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  async function save() {
    if (!f.name.trim() || !f.region[0] || !whatsapp.number.trim()) return setMessage({ tone: 'error', text: t.auth.error });
    // Saved as one international number; an unchanged saved number is kept as it was.
    const whatsappNumber = resolvePhone(whatsapp.number, whatsapp.country, business?.provider_private?.whatsapp_number);
    if (!whatsappNumber) return setMessage({ tone: 'error', text: `${bt.whatsappField}: ${t.phone.invalidGeneric}` });
    // Names that look like Kwetuly are kept for its own team (the database refuses them too).
    if (isReservedDisplayName(f.name)) return setMessage({ tone: 'error', text: t.auth.nameReserved });
    // The website is stored in one clean https form; no chat, link-in-bio or short links and no phone
    // number (the database refuses anything else).
    const website = f.website.trim() ? normaliseProfileWebsite(f.website) : null;
    if (website && !website.ok) return setMessage({ tone: 'error', text: website.reason === 'blocked' ? linkTexts(locale).websiteBlocked : linkTexts(locale).websiteInvalid });
    setBusy(true);
    setMessage(null);
    try {
      await saveMyBusiness(
        userId,
        business,
        {
          business_name: f.name.trim(),
          business_type: (f.type[0] ?? 'other') as BusinessType,
          base_region: f.region[0],
          location: f.location.trim() || null,
          story: f.story.trim() || null,
          website: website?.ok ? website.url : null,
          whatsapp_number: whatsappNumber,
        },
        { photo: photo ?? undefined, extraPhoto: extra ?? undefined, licence: licence ?? undefined },
      );
      setPhoto(null);
      setExtra(null);
      setLicence(null);
      setMessage({ tone: 'ok', text: bt.saved });
      onSaved();
    } catch (e) {
      // The database's own website rules: say the website is not allowed, not "could not save".
      const websiteRefused = (e as Error)?.message?.includes('website_not_allowed');
      const photoRefused = (e as Error)?.message?.includes('photo_not_allowed');
      setMessage({ tone: 'error', text: photoRefused ? coverGalleryOwnerText(locale).photoNotAllowed : websiteRefused ? linkTexts(locale).websiteBlocked : isDisplayNameReservedError(e as Error) ? t.auth.nameReserved : t.auth.error });
    } finally {
      setBusy(false);
    }
  }

  async function askForBadge() {
    await requestBadge(userId).catch(() => undefined);
    onSaved();
  }

  const status = business?.verification_status;
  return (
    <FormScreen
      bar={
        <>
          <FormMessage message={message} />
          <Button title={bt.save} onPress={save} loading={busy} />
        </>
      }
    >
      <Stack.Title>{bt.dashboardTitle}</Stack.Title>
      {status && (
        <Card>
          <Badge label={status === 'approved' ? bt.statusApproved : status === 'rejected' ? bt.statusRejected : bt.statusPending} tone={status === 'approved' ? 'mint' : 'sand'} />
          {status === 'approved' && <Button title={bt.viewListing} variant="outline" size="md" onPress={() => router.push({ pathname: '/business/[id]', params: { id: business!.id } })} />}
        </Card>
      )}

      <Card>
        <Pressable
          onPress={async () => setPhoto((await pickPhoto()) ?? photo)}
          accessibilityRole="button"
          accessibilityLabel={photo ? `${bt.photoField}. ${bt.filePicked}` : bt.photoField}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: control.touch, opacity: pressed ? 0.7 : 1 })}>
          <Avatar name={f.name || '?'} uri={photo?.uri ?? business?.photo_url} size={media.thumb} />
          <Text style={{ ...type.callout, ...font.bold, color: brand.link }}>{bt.photoField}</Text>
        </Pressable>
        <Field label={bt.nameField} value={f.name} onChangeText={set('name')} />
        <ChipSelect label={bt.typeField} options={(business?.business_type === 'merch' ? BUSINESS_TYPES : OWNER_BUSINESS_TYPES).map((b) => ({ value: b.id, label: b[locale] }))} selected={f.type} onChange={set('type')} multiple={false} />
        <ChipSelect label={bt.regionField} options={REGIONS.map((r) => ({ value: r, label: r }))} selected={f.region} onChange={set('region')} multiple={false} />
        <Field label={bt.locationField} value={f.location} onChangeText={set('location')} />
        <PhoneField
          label={bt.whatsappField}
          number={whatsapp.number}
          country={whatsapp.country}
          onChangeNumber={(number) => setWhatsapp((w) => ({ ...w, number }))}
          onChangeCountry={(country) => setWhatsapp((w) => ({ ...w, country }))}
        />
        <Field label={bt.storyField} value={f.story} onChangeText={set('story')} multiline />
        <Field label={bt.websiteField} value={f.website} onChangeText={set('website')} autoCapitalize="none" keyboardType="url" />
        {/* A check icon once a file is picked or already on file, with a line that says so (read out by screen readers). */}
        <Button
          title={`${bt.morePhotosField} (${business?.photos.length ?? 0}/6)`}
          detail={extra ? bt.filePicked : undefined}
          accessibilityLabel={extra ? `${bt.morePhotosField} (${business?.photos.length ?? 0}/6). ${bt.filePicked}` : undefined}
          icon={extra ? GLYPHS.check : GLYPHS.attach}
          variant="outline"
          size="md"
          onPress={async () => setExtra((await pickPhoto()) ?? extra)}
        />
        <Button
          title={bt.licenceField}
          detail={licence ? bt.filePicked : business?.provider_private?.licence_document_path ? bt.fileOnFile : undefined}
          accessibilityLabel={licence ? `${bt.licenceField}. ${bt.filePicked}` : business?.provider_private?.licence_document_path ? `${bt.licenceField}. ${bt.fileOnFile}` : undefined}
          icon={licence || business?.provider_private?.licence_document_path ? GLYPHS.check : GLYPHS.attach}
          variant="outline"
          size="md"
          onPress={async () => setLicence((await pickPhoto()) ?? licence)}
        />
      </Card>

      {business && (
        <Card style={{ backgroundColor: brand.sand }}>
          <SectionTitle>{bt.badgeTitle}</SectionTitle>
          <Muted>{bt.badgeBody}</Muted>
          <Text style={{ ...type.body, ...font.bold }}>{fee != null ? bt.badgeFee.replace('{price}', formatUsd(fee)) : bt.badgeFeeAsk}</Text>
          {hasValidBadge(business, today) ? (
            <Text style={{ ...type.body, ...font.bold, color: brand.forest }}>{bt.badgeActive.replace('{date}', date.format(new Date(business.badge_valid_until!)))}</Text>
          ) : business.badge_requested_at ? (
            <Text style={{ ...type.body, ...font.bold }}>{bt.badgeRequested}</Text>
          ) : (
            <>
              {business.badge_valid_until && <Text style={{ ...type.callout, color: brand.danger }}>{bt.badgeExpired.replace('{date}', date.format(new Date(business.badge_valid_until)))}</Text>}
              {/* Outline: Save in the bottom bar is this screen's one filled button. */}
              <Button title={bt.badgeRequest} variant="outline" size="md" onPress={askForBadge} />
            </>
          )}
        </Card>
      )}

      {/* Restaurants, spas and salons: opening hours, services and the switch for reservations. */}
      {business && isReservableType(business.business_type) && (
        <ListGroup>
          <ListRow icon={GLYPHS.calendarAdd} title={reservationInboxText(locale).title} subtitle={reservationInboxText(locale).menuHint} onPress={() => router.push('/business-reservations' as Href)} />
          <ListRow icon={GLYPHS.calendar} title={reservationInboxText(locale).setupLink} onPress={() => router.push('/reservations-setup' as Href)} />
        </ListGroup>
      )}

      {/* Google, YouTube, Instagram, Facebook and TikTok for each business (slice S5); the business
          website stays in this form. */}
      {business && <ProfileLinksEntry business />}

      {business && <BusinessSalesCard providerId={business.id} />}

      {business && (
        <Card>
          <SectionTitle>{bt.enquiriesTitle}</SectionTitle>
          {enquiries.length === 0 && <EmptyState glyph={GLYPHS.chat} text={bt.noEnquiries} />}
          {enquiries.map((e, i) => (
            <View key={e.id} style={{ gap: space.xxs, paddingTop: i ? space.md : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
              <Text selectable style={{ ...type.body, ...font.bold }}>{e.traveler_name}</Text>
              <MetaItems selectable items={[e.traveler_contact]} />
              <Text selectable style={type.callout}>{e.message}</Text>
            </View>
          ))}
        </Card>
      )}
    </FormScreen>
  );
}
