import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Stack, router, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { openExternal } from '@/lib/open-external';
import { useQuery } from '@tanstack/react-query';
import { CALL_TOPICS, LOCALES, LOCALE_NAMES, isReservableType, marketSellerText, marketText, reservationInboxText, reservationText, reserveText, verificationText } from '@kwetuly/shared';
import { ConnectedSignIns } from '@/components/connected-sign-ins';
import { SignInPrompt } from '@/components/sign-in-prompt';
import { GLYPHS } from '@/components/glyph';
import { Badge, Button, Card, Chip, IconSquare, ListGroup, ListRow, MetaItems, Muted, Section } from '@/components/ui';
import { useCanOffer } from '@/hooks/use-can-offer';
import { getMyGuide, listMyCalls } from '@/lib/api-more';
import { useProfile, useSession } from '@/lib/auth';
import { useFeatureOn } from '@/lib/features';
import { useI18n } from '@/lib/i18n';
import { welcomeHref } from '@/lib/onboarding';
import { getMyBusiness } from '@/lib/businesses';
import { registerForPush, signOut, type PushState } from '@/lib/push';
import { SITE_URL } from '@/lib/supabase';
import { useType } from '@/lib/use-type';
import { brand, colors, layout, space } from '@/theme';

export default function AccountScreen() {
  const { t, locale, setLocale } = useI18n();
  const { type, font } = useType();
  const { session } = useSession();
  const userId = session?.user.id;
  const profile = useProfile();
  const role = profile.data?.role;
  const guide = useQuery({ queryKey: ['my-guide', userId], queryFn: () => getMyGuide(userId!), enabled: !!userId });
  const calls = useQuery({ queryKey: ['my-calls', userId], queryFn: () => listMyCalls(userId!), enabled: !!userId });
  const myGuide = guide.data?.guide;
  // Anyone who owns an approved listing gets the business tools, whatever account type they picked.
  const { approvedBusiness } = useCanOffer();
  const isBusiness = role === 'provider' || role === 'admin' || approvedBusiness;
  const canOffer = isBusiness || myGuide?.verification_status === 'approved';
  // Restaurants, spas and salons: the reservations setup (same query key as the business screen).
  const myBusiness = useQuery({ queryKey: ['my-business', userId], queryFn: () => getMyBusiness(userId!), enabled: !!userId && isBusiness });
  const reservable = isReservableType(myBusiness.data?.business_type);
  const [push, setPush] = useState<PushState | null>(null);
  // The market and the seller's items (slice S13), while feature.marketplace is on.
  const marketOn = useFeatureOn('marketplace');

  useEffect(() => {
    if (userId) registerForPush(false).then(setPush);
  }, [userId]);

  // The one filled button: finish setup, when the account is not set up yet. Everything else is a row.
  const needsFinish = !!profile.data && !profile.data.onboarded_at;
  const approvedGuide = myGuide?.verification_status === 'approved';
  // Guides and business owners send documents for Kwetuly to check; travellers never see this row.
  const showVerification = role === 'guide' || role === 'provider' || role === 'admin' || !!myGuide || approvedBusiness;
  const v = verificationText(locale);

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: layout.screenX, gap: layout.sectionGap, paddingBottom: space.xxxl }}>
      <Stack.Title large>{t.app.tabAccount}</Stack.Title>

      {session ? (
        <>
          <Card>
            <Muted>{t.app.signedInAs}</Muted>
            <Text selectable style={type.title3}>
              {profile.data?.full_name ?? session.user.email}
            </Text>
            <MetaItems selectable items={[session.user.email, profile.data?.phone]} />
            {needsFinish && <Button title={t.auth.finishSetup} onPress={() => router.push('/welcome')} />}
          </Card>

          {/* Guides */}
          {(myGuide || role === 'guide') && (
            <Section title={t.nav.hub}>
              {myGuide && (
                <Badge
                  label={myGuide.verification_status === 'approved' ? t.dashboard.statusApproved : myGuide.verification_status === 'rejected' ? t.dashboard.statusRejected : t.dashboard.statusPending}
                  tone={myGuide.verification_status === 'approved' ? 'mint' : 'sand'}
                />
              )}
              <ListGroup>
                {approvedGuide && <ListRow icon={GLYPHS.hub} title={t.nav.hub} onPress={() => router.push('/hub' as Href)} />}
                <ListRow icon={GLYPHS.profile} title={t.dashboard.title} onPress={() => router.push('/profile-edit')} />
                {approvedGuide && myGuide && (
                  <ListRow icon={GLYPHS.view} title={t.dashboard.viewProfile} onPress={() => router.push({ pathname: '/guide/[slug]', params: { slug: myGuide.slug } })} />
                )}
              </ListGroup>
            </Section>
          )}

          {/* Businesses */}
          {isBusiness && (
            <Section title={t.join.provider.title}>
              <ListGroup>
                <ListRow icon={GLYPHS.store} title={t.business.dashboardTitle} onPress={() => router.push('/my-business')} />
                {reservable && <ListRow icon={GLYPHS.calendarAdd} title={reservationInboxText(locale).title} subtitle={reservationInboxText(locale).menuHint} onPress={() => router.push('/business-reservations' as Href)} />}
                {reservable && <ListRow icon={GLYPHS.calendar} title={reservationInboxText(locale).setupLink} subtitle={reservationText(locale).menuHint} onPress={() => router.push('/reservations-setup' as Href)} />}
                <ListRow icon={GLYPHS.briefcase} title={t.jobs.postNew} onPress={() => router.push('/jobs-post')} />
                <ListRow icon={GLYPHS.people} title={t.jobs.handoverTab} onPress={() => router.push({ pathname: '/jobs-post', params: { kind: 'handover' } })} />
                <ListRow icon={GLYPHS.calendarAdd} title={t.groups.start} onPress={() => router.push('/group-trip/new')} />
                <ListRow icon={GLYPHS.handshake} title={t.partners.applyTitle} onPress={() => router.push('/partners')} />
              </ListGroup>
            </Section>
          )}

          {marketOn && (
            <Section title={marketText(locale).title}>
              <ListGroup>
                <ListRow icon={GLYPHS.store} title={marketText(locale).title} subtitle={marketText(locale).menuHint} onPress={() => router.push('/market' as Href)} />
                {(myGuide || isBusiness) && (
                  <ListRow icon={GLYPHS.write} title={marketSellerText(locale).title} subtitle={marketSellerText(locale).menuHint} onPress={() => router.push('/my-products' as Href)} />
                )}
              </ListGroup>
            </Section>
          )}

          {/* Trip requests: travellers post them; guides and companies answer with offers. */}
          <Section title={t.requests.title}>
            <ListGroup>
              <ListRow icon={GLYPHS.write} title={t.requests.post} onPress={() => router.push('/request/new')} />
              <ListRow icon={GLYPHS.list} title={t.requests.mine} subtitle={canOffer ? t.offers.boardTitle : undefined} onPress={() => router.push('/requests')} />
            </ListGroup>
          </Section>

          {/* Phone alerts */}
          {push !== 'unavailable' && push !== null && (
            <Section title={t.alerts.notifications}>
              <Card>
                {push === 'on' ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                    <IconSquare glyph={GLYPHS.check} />
                    <Text style={{ ...type.body, ...font.semibold, color: brand.forest, flex: 1 }}>{t.alerts.notificationsOn}</Text>
                  </View>
                ) : (
                  <>
                    <Muted>{push === 'denied' ? t.alerts.denied : t.alerts.enableBody}</Muted>
                    {push === 'off' && <Button title={t.alerts.enable} variant="outline" size="md" icon={GLYPHS.bell} onPress={() => registerForPush(true).then(setPush)} />}
                  </>
                )}
              </Card>
            </Section>
          )}

          {/* Everyone: trips and prep calls */}
          <Section title={t.traveler.title}>
            <ListGroup>
              <ListRow icon={GLYPHS.calendar} title={t.groups.mine} onPress={() => router.push('/my-group-trips')} />
              <ListRow icon={GLYPHS.calendarAdd} title={reserveText(locale).myTitle} subtitle={reserveText(locale).myHint} onPress={() => router.push('/my-reservations' as Href)} />
              <ListRow icon={GLYPHS.video} title={t.traveler.findCall} onPress={() => router.push('/calls')} />
              {!myGuide && role !== 'guide' && (
                <ListRow
                  icon={GLYPHS.hiking}
                  title={t.traveler.becomeGuide}
                  accessibilityRole="link"
                  // Unfinished accounts cannot save a guide profile or upload a photo yet: finish the welcome step as a guide first.
                  onPress={() => router.push(profile.data && !profile.data.onboarded_at ? welcomeHref('/profile-edit', 'guide') : '/profile-edit')}
                />
              )}
            </ListGroup>
            <Card>
              <Text accessibilityRole="header" style={type.label}>{t.traveler.calls}</Text>
              {calls.data?.length === 0 && <Muted>{t.traveler.noCalls}</Muted>}
              {(calls.data ?? []).map((c, i) => (
                <View key={c.id} style={{ gap: space.xxs, paddingTop: i ? space.md : 0, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
                  <Text style={{ ...type.body, ...font.bold }}>{CALL_TOPICS.find((x) => x.id === c.topic)?.[locale] ?? c.topic}</Text>
                  <MetaItems
                    items={[c.guides?.display_name, t.hub.status[c.status as keyof typeof t.hub.status] ?? c.status, c.scheduled_at ? new Date(c.scheduled_at).toLocaleString(locale) : null]}
                  />
                  {c.status === 'accepted' && c.meeting_link && (
                    <View style={{ alignItems: 'flex-start' }}>
                      <Button title={t.traveler.joinCall} variant="text" size="md" icon={GLYPHS.video} onPress={() => openExternal(c.meeting_link, { inApp: true })} />
                    </View>
                  )}
                </View>
              ))}
            </Card>
          </Section>

          {showVerification && (
            <ListGroup>
              <ListRow icon={GLYPHS.document} title={v.title} subtitle={v.menuHint} onPress={() => router.push('/verification' as Href)} />
            </ListGroup>
          )}

          {/* Admin screens stay on the website only (two-step sign-in, 60-second file links, audit log). */}
          {role === 'admin' && (
            <ListGroup>
              <ListRow icon={GLYPHS.admin} title={v.adminWebsite} subtitle={v.adminWebsiteHint} accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${SITE_URL}/${locale}/admin`)} />
            </ListGroup>
          )}

          <ConnectedSignIns />

          <ListGroup>
            <ListRow icon={GLYPHS.lock} title={t.ux.securityLink} onPress={() => router.push('/security')} />
            <ListRow icon={GLYPHS.power} title={t.nav.signOut} onPress={signOut} />
          </ListGroup>
          <View style={{ alignItems: 'center', marginTop: -space.lg }}>
            <Button title={t.ux.deleteTitle} variant="danger" size="md" onPress={() => router.push('/delete-account')} />
          </View>
        </>
      ) : (
        <View style={{ marginHorizontal: -layout.screenX }}>
          <SignInPrompt />
        </View>
      )}

      <Section title={t.app.language}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: layout.inlineGap }}>
          {LOCALES.map((l) => (
            <Chip key={l} label={LOCALE_NAMES[l]} active={l === locale} onPress={() => setLocale(l)} />
          ))}
        </View>
      </Section>

      <ListGroup>
        {/* The market is open to everyone; signed-in people find it in their own section above (QA M13). */}
        {marketOn && !session && <ListRow icon={GLYPHS.store} title={marketText(locale).title} subtitle={marketText(locale).menuHint} onPress={() => router.push('/market' as Href)} />}
        <ListRow icon={GLYPHS.photos} title={t.moments.title} onPress={() => router.push('/moments')} />
        <ListRow icon={GLYPHS.handshake} title={t.partners.title} onPress={() => router.push('/partners')} />
        <ListRow icon={GLYPHS.globe} title={t.app.website} accessibilityRole="link" onPress={() => WebBrowser.openBrowserAsync(`${SITE_URL}/${locale}`)} />
      </ListGroup>
    </ScrollView>
  );
}
