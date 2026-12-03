import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { GLYPHS } from '@/components/glyph';
import { Avatar, Badge, BottomBar, Button, Card, HeaderIconButton, ScreenState, Section, SectionTitle, SkeletonCard, StatRow, Stars, contentFadeIn } from '@/components/ui';
import { getGuide, listReviews, openConversation } from '@/lib/api';
import { useSession } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useNeedsSetup, welcomeHref } from '@/lib/onboarding';
import { expertiseOf, languageName, specialtyName } from '@/lib/labels';
import { shareLink } from '@/lib/share';
import { GuideChecksCard, useCheckLabels } from '@/components/guide-checks';
import { GuidePackages } from '@/components/guide-packages';
import { PhotoCredits } from '@/components/sample-offer';
import { getGuidePackages } from '@/lib/packages';
import { ProfileLinks, ProfileWebsite } from '@/components/profile-links';
import { getGuideLinks, profileLinksOn } from '@/lib/profile-links';
import { CoverPhoto, PhotoGrid } from '@/components/photo-grid';
import { ProfileHeader, SegmentedTabs } from '@/components/profile-header';
import { SellerProducts, useSellerProducts } from '@/components/seller-products';
import { useProfileMedia } from '@/lib/profile-media';

import { EVENTS, GUIDE_LINK_KINDS, coverGalleryText, fillText, SWITCHED_GUIDE_LINK_KINDS, formatUsd, guideChecks, hasIdAndLicenceCheck, shownProfileLinks } from '@kwetuly/shared';
import { track } from '@/lib/analytics';
import { brand, colors, layout, space, textSize } from '@/theme';
import { useType } from '@/lib/use-type';

// Plain grey chips: green with a tick is kept for what Kwetuly itself checked.
function Facts({ title, items }: { title: string; items: string[] }) {
  const { type } = useType();
  if (items.length === 0) return null;
  return (
    <View style={{ gap: space.sm }}>
      <Text style={type.label}>{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: layout.inlineGap }}>
        {items.map((item) => (
          <Badge key={item} label={item} tone="neutral" />
        ))}
      </View>
    </View>
  );
}

export default function GuideScreen() {
  const { type, font } = useType();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { t, locale } = useI18n();
  const { session } = useSession();
  const guide = useQuery({ queryKey: ['guide', slug], queryFn: () => getGuide(slug) });
  const packages = useQuery({ queryKey: ['guide-packages', guide.data?.id], queryFn: () => getGuidePackages(guide.data!.id), enabled: !!guide.data });
  const reviews = useQuery({ queryKey: ['reviews', guide.data?.id], queryFn: () => listReviews(guide.data!.id), enabled: !!guide.data });
  const linkRow = useQuery({ queryKey: ['guide-links', guide.data?.id], queryFn: () => getGuideLinks(guide.data!.id), enabled: !!guide.data });
  const linksOn = useQuery({ queryKey: ['feature', 'profile_links'], queryFn: profileLinksOn, staleTime: 5 * 60_000 });
  const [opening, setOpening] = useState(false);
  // Cover, gallery and tabs (slice S6) while feature.cover_gallery is on; otherwise the old screen.
  const { on: galleryOn, media } = useProfileMedia('guide', guide.data?.id);
  const [tab, setTab] = useState<'about' | 'products' | 'photos' | 'reviews'>('about');
  // The guide's Products (slice S13), while feature.marketplace is on.
  const products = useSellerProducts('guide', guide.data?.id);
  const guideSlug = guide.data?.slug;
  useEffect(() => {
    if (guideSlug) track(EVENTS.guideViewed, { guide: guideSlug, locale });
  }, [guideSlug, locale]);
  const checkLabels = useCheckLabels(guide.data ?? { identity_checked_at: null, licence_checked_at: null, first_aid_checked_at: null, first_aid_valid_until: null });

  const needsSetup = useNeedsSetup();
  if (!guide.data) {
    return <ScreenState screen loading={guide.isLoading} error={guide.error} onRetry={() => guide.refetch()} empty emptyText={t.guides.empty} />;
  }
  const g = guide.data;
  const isMe = session?.user.id === g.owner_id;

  async function message() {
    if (!session) return router.push('/sign-in');
    if (needsSetup) return router.push(welcomeHref(`/guide/${g.slug}`));
    track(EVENTS.enquiryStarted, { kind: 'message', guide: g.slug, locale });
    setOpening(true);
    try {
      const id = await openConversation(g.id, session.user.id);
      router.push(`/conversation/${id}`);
    } finally {
      setOpening(false);
    }
  }

  const dateFormat = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });

  const approved = g.verification_status === 'approved';
  // A stated first-aid certificate is left out here when Kwetuly's own first-aid check is current: it shows once, in the checks card.
  const firstAidChecked = !g.is_sample && approved && guideChecks(g).some((c) => c.id === 'firstAid');
  const certificates = g.certifications.filter((c) => !(firstAidChecked && /first[\s-]*aid|huduma ya kwanza/i.test(c)));
  const stated = [
    { title: t.profile.certifications, items: [...certificates, ...(g.association ? [t.profile.memberOf.replace('{association}', () => g.association!)] : []), ...(g.has_vehicle ? [t.profile.vehicle] : [])] },
    { title: t.profile.expertise, items: [...expertiseOf(g.expertise).map((e) => e.label[locale]), ...(g.female_guide ? [t.guides.female] : [])] },
  ].filter((group) => group.items.length > 0);
  const callPrice = g.call_price_usd != null ? formatUsd(g.call_price_usd) : null;
  // The guide's own links (slice S5): Instagram, Facebook and TikTok always; website, Google and
  // YouTube only while feature.profile_links is on. The website sits under the "Ask" buttons.
  const links = shownProfileLinks(linkRow.data, GUIDE_LINK_KINDS.filter((kind) => linksOn.data === true || !SWITCHED_GUIDE_LINK_KINDS.includes(kind)));
  const website = links.find((link) => link.kind === 'website');
  const stats = [
    g.years_experience != null ? { value: String(g.years_experience), label: t.guides.years } : null,
    g.summits ? { value: String(g.summits), label: t.guides.summits } : null,
    // "Maximum group size" under the number reads right in every language ("Groups up to" needs the number after it).
    g.max_group_size ? { value: String(g.max_group_size), label: t.groups.maxPeople } : null,
  ].filter((x): x is { value: string; label: string } => !!x);
  const cg = coverGalleryText(locale);
  const tabs = galleryOn
    ? [
        { id: 'about' as const, label: cg.tabs.about },
        ...(products.shown ? [{ id: 'products' as const, label: cg.tabs.products }] : []),
        ...(media.gallery.length > 0 ? [{ id: 'photos' as const, label: cg.tabs.photos }] : []),
        ...((reviews.data?.length ?? 0) > 0 ? [{ id: 'reviews' as const, label: cg.tabs.reviews }] : []),
      ]
    : [];
  const shownTab = tabs.some((x) => x.id === tab) ? tab : 'about';

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: layout.screenX, paddingBottom: layout.sectionGap }}>
      <Stack.Title>{g.display_name}</Stack.Title>
      <HeaderIconButton glyph={GLYPHS.share} accessibilityLabel={t.share.share} onPress={() => shareLink(`/${locale}/guides/${g.slug}`, `${t.share.shareGuide}: ${g.display_name}`)} />

      <Animated.View entering={contentFadeIn} style={{ gap: space.lg }}>
      <Card>
        <ProfileHeader
          cover={media.cover ? <CoverPhoto cover={media.cover} label={fillText(cg.coverAlt, { name: g.display_name })} name={g.display_name} /> : null}
          avatar={<Avatar name={g.display_name} uri={g.photo_url} size={88} />}
          name={g.display_name}
          kindLine={galleryOn ? fillText(cg.guideKind, { region: g.base_region }) : null}
          languages={galleryOn && g.languages.length ? fillText(cg.languages, { list: g.languages.map(languageName).join(', ') }) : null}
        >
          <View style={{ gap: space.xs }}>
            {g.headline && <Text style={{ ...type.callout, color: colors.secondaryLabel }}>{g.headline}</Text>}
            {g.rating_count > 0 && g.rating_avg != null && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Stars value={g.rating_avg} />
                <Text style={{ ...font.bold, fontSize: textSize.callout, color: colors.label, fontVariant: ['tabular-nums'] }}>{Number(g.rating_avg).toFixed(1)}</Text>
                <Text style={type.meta}>({g.rating_count})</Text>
              </View>
            )}
          </View>
        </ProfileHeader>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: layout.inlineGap }}>
          {/* "ID and licence checked" only with both current checks; one check alone shows as its own pill. */}
          {g.is_sample ? (
            <Badge label={t.extras.sampleGuide} tone="sand" />
          ) : approved && hasIdAndLicenceCheck(g) ? (
            <Badge label={t.guides.idLicenceChecked} icon={GLYPHS.check} />
          ) : approved ? (
            <Badge label={t.extras.approvedGuide} tone="sand" />
          ) : null}
          {!g.is_sample && approved && checkLabels.map((label) => <Badge key={label} label={label} icon={GLYPHS.check} />)}
          {g.open_to_partners && <Badge label={t.guides.partners} tone="neutral" />}
        </View>
        <StatRow items={stats} />
        {(g.years_experience != null || !!g.summits) && <Text style={type.caption}>{t.extras.ownFigures}</Text>}
        {!isMe && (
          <View style={{ gap: space.sm }}>
            {g.call_enabled && (
              <Button
                title={t.calls.book}
                detail={callPrice ?? undefined}
                accessibilityLabel={callPrice ? `${t.calls.book}, ${callPrice}` : t.calls.book}
                variant="outline"
                size="md"
                onPress={() => router.push({ pathname: '/call/[guideId]', params: { guideId: g.id, slug: g.slug } })}
              />
            )}
            <Button
              title={t.profile.contactTitle}
              variant="outline"
              size="md"
              onPress={() => {
                track(EVENTS.enquiryStarted, { kind: 'guide', guide: g.slug, locale });
                router.push({ pathname: '/contact/[guideId]', params: { guideId: g.id, name: g.display_name, sample: g.is_sample ? '1' : '' } });
              }}
            />
          </View>
        )}
        <ProfileWebsite link={website} name={g.display_name} locale={locale} />
      </Card>

      <SegmentedTabs label={cg.tabsLabel} tabs={tabs} value={shownTab} onChange={setTab} />

      {(shownTab === 'products' || (!galleryOn && products.shown)) && (
        <Card>
          <SellerProducts query={products} />
        </Card>
      )}

      {shownTab === 'photos' && (
        <Card>
          <SectionTitle>{cg.photosTitle}</SectionTitle>
          <PhotoGrid photos={media.gallery} name={g.display_name} />
        </Card>
      )}

      {shownTab === 'about' && (
      <>
      <GuideChecksCard guide={g} approved={g.verification_status === 'approved' && !g.is_sample} />

      {g.bio && (
        <Card>
          <SectionTitle>{t.profile.about}</SectionTitle>
          <Text selectable style={type.callout}>{g.bio}</Text>
        </Card>
      )}

      <ProfileLinks links={links.filter((link) => link.kind !== 'website')} name={g.display_name} locale={locale} />

      <GuidePackages packages={packages.data ?? []} guideId={g.id} guideName={g.display_name} guideSlug={g.slug} sample={g.is_sample} />
      {g.is_sample && <PhotoCredits urls={[g.photo_url, ...(packages.data ?? []).map((p) => p.photo_url)]} />}

      <Card style={{ gap: space.lg }}>
        <Facts title={t.profile.specialties} items={g.specialties.map((s) => specialtyName(s, locale))} />
        <Facts title={t.guides.languages} items={g.languages.map(languageName)} />
        <Facts title={t.profile.regions} items={[g.base_region, ...g.regions.filter((r) => r !== g.base_region)]} />
      </Card>

      {/* What the guide wrote about themselves, kept apart from "What Kwetuly checked" above. */}
      {stated.length > 0 && (
        <Card style={{ gap: space.lg }}>
          <View style={{ gap: space.xs }}>
            <SectionTitle>{t.profile.statedTitle}</SectionTitle>
            <Text style={type.caption}>{t.profile.statedNote}</Text>
          </View>
          {stated.map((group) => (
            <Facts key={group.title} title={group.title} items={group.items} />
          ))}
        </Card>
      )}

      </>
      )}

      {(shownTab === 'reviews' || (shownTab === 'about' && !tabs.some((x) => x.id === 'reviews'))) && (
      <Section title={t.reviews.title} style={{ marginTop: space.lg }}>
        {reviews.isLoading ? (
          <View accessibilityRole="progressbar" accessibilityState={{ busy: true }} style={{ gap: layout.listGap }}>
            <SkeletonCard />
            <SkeletonCard />
          </View>
        ) : (
          <ScreenState error={reviews.error} onRetry={() => reviews.refetch()} empty={reviews.data?.length === 0} emptyText={t.reviews.none} emptyGlyph={GLYPHS.chat} />
        )}
        {(reviews.data ?? []).map((r) => (
          <Card key={r.id}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Stars value={r.rating} />
              <Text style={type.caption}>{dateFormat.format(new Date(r.created_at))}</Text>
            </View>
            <Text selectable style={type.callout}>{r.body}</Text>
            <Text style={type.label}>{r.author_name}</Text>
          </Card>
        ))}
        {session && !isMe ? (
          <View style={{ alignItems: 'flex-start' }}>
            <Button title={t.reviews.write} variant="text" size="md" onPress={() => router.push({ pathname: '/review/[guideId]', params: { guideId: g.id, name: g.display_name } })} />
          </View>
        ) : (
          <Text style={{ ...type.meta, color: brand.forest }}>{t.reviews.onlyAfter}</Text>
        )}
      </Section>
      )}
      </Animated.View>
    </ScrollView>
    {!isMe && (
      <BottomBar>
        <Button title={t.profile.askName.replace('{name}', g.display_name)} onPress={message} loading={opening} />
      </BottomBar>
    )}
    </View>
  );
}
