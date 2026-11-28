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
import { GuideChecksCard, checkLineLabel, guideCheckedLines } from '@/components/guide-checks';
import { getGuidePublicChecks } from '@/lib/documents';
import { GuidePackages } from '@/components/guide-packages';
import { PhotoCredits } from '@/components/sample-offer';
import { getGuidePackages } from '@/lib/packages';
import { ProfileLinks, ProfileWebsite } from '@/components/profile-links';
import { getGuideLinks, profileLinksOn } from '@/lib/profile-links';

import { EVENTS, GUIDE_LINK_KINDS, SWITCHED_GUIDE_LINK_KINDS, formatUsd, hasIdAndLicenceCheck, tanzaniaToday, shownProfileLinks, statedCertificates } from '@kwetuly/shared';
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
  const guideSlug = guide.data?.slug;
  useEffect(() => {
    if (guideSlug) track(EVENTS.guideViewed, { guide: guideSlug, locale });
  }, [guideSlug, locale]);
  // What Kwetuly checked (S9): only kind, title and date come back (public.guide_public_checks).
  const publicChecks = useQuery({ queryKey: ['guide-checks', guide.data?.id], queryFn: () => getGuidePublicChecks(guide.data!.id), enabled: !!guide.data });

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
  const checkLines = guideCheckedLines(g, publicChecks.data ?? []);
  // A stated certificate that is already a green line (first aid, WFR or a checked course) is left out here: it shows once, in the checks card.
  const certificates = statedCertificates(g.certifications, checkLines);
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

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: layout.screenX, paddingBottom: layout.sectionGap }}>
      <Stack.Title>{g.display_name}</Stack.Title>
      <HeaderIconButton glyph={GLYPHS.share} accessibilityLabel={t.share.share} onPress={() => shareLink(`/${locale}/guides/${g.slug}`, `${t.share.shareGuide}: ${g.display_name}`)} />

      <Animated.View entering={contentFadeIn} style={{ gap: space.lg }}>
      <Card>
        <View style={{ flexDirection: 'row', gap: space.lg, alignItems: 'center' }}>
          <Avatar name={g.display_name} uri={g.photo_url} size={88} />
          <View style={{ flex: 1, gap: space.xs }}>
            <Text accessibilityRole="header" style={type.title2}>{g.display_name}</Text>
            {g.headline && <Text style={{ ...type.callout, color: colors.secondaryLabel }}>{g.headline}</Text>}
            {g.rating_count > 0 && g.rating_avg != null && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Stars value={g.rating_avg} />
                <Text style={{ ...font.bold, fontSize: textSize.callout, color: colors.label, fontVariant: ['tabular-nums'] }}>{Number(g.rating_avg).toFixed(1)}</Text>
                <Text style={type.meta}>({g.rating_count})</Text>
              </View>
            )}
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: layout.inlineGap }}>
          {/* "ID and licence checked" only with both current checks; one check alone shows as its own pill. */}
          {g.is_sample ? (
            <Badge label={t.extras.sampleGuide} tone="sand" />
          ) : approved && hasIdAndLicenceCheck(g, tanzaniaToday()) ? (
            <Badge label={t.guides.idLicenceChecked} icon={GLYPHS.check} />
          ) : approved ? (
            <Badge label={t.extras.approvedGuide} tone="sand" />
          ) : null}
          {checkLines.map((line) => <Badge key={line.key} label={checkLineLabel(line, locale)} icon={GLYPHS.check} />)}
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

      <GuideChecksCard lines={checkLines} approved={g.verification_status === 'approved' && !g.is_sample} />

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
