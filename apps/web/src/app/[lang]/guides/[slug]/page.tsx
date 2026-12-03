import type { Metadata } from 'next';
import { pageMeta } from '@/lib/seo';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { getDictionary, getLocale, type Dictionary } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import Link from 'next/link';
import { MessagesSquare, Video } from 'lucide-react';
import { startConversation } from '../../messages/actions';
import { CALL_TOPICS, EVENTS, coverGalleryText, fillText, GUIDE_LINK_KINDS, SWITCHED_GUIDE_LINK_KINDS, formatUsd, guideChecks, limitTexts, shownProfileLinks } from '@kwetuly/shared';
import { getGuideBySlug, getGuidePackages, listGuides, listReviews, type Guide } from '@/lib/guides';
import { GuidePackages } from '@/components/guide-packages';
import { getCurrentUser } from '@/lib/auth';
import { FinishSetup } from '@/components/finish-setup';
import { topicName } from '@/lib/labels';
import { GuideAvatar, GuideBadges, GuideCard, expertiseOf, languageName, specialtyName } from '@/components/guide-card';
import { TrackView } from '@/components/recently-viewed';
import { GuideCheckPills, GuideChecksSection } from '@/components/guide-checks';
import { Icon } from '@/components/icon';
import { RatingSummary, Stars } from '@/components/stars';
import { createClient } from '@/lib/supabase/server';
import { today } from '@/lib/today';
import { ShareButtons } from '@/components/share-buttons';
import { LogEvent } from '@/components/analytics';
import { JsonLd } from '@/components/json-ld';
import { StickyCta } from '@/components/sticky-cta';
import { SITE_URL } from '@/lib/site';
import { requestCall, requestGuide, submitReview } from './actions';
import { SubmitButton } from '@/components/submit-button';
import { InViewNote } from '@/components/in-view-note';
import { PhotoCredits } from '@/components/sample-offer';
import { ProfileLinks, ProfileWebsite } from '@/components/profile-links';
import { getGuideLinks, profileLinksOn } from '@/lib/profile-links';
import { featureOn } from '@/lib/features';
import { getGuideMedia, type ProfileMedia } from '@/lib/profile-media';
import { CoverPhoto, PhotoGrid } from '@/components/photo-grid';
import { ProfileHeader, ProfileTabs } from '@/components/profile-header';
import { SellerProducts, sellerItems } from '@/components/seller-products';

export async function generateMetadata({ params }: PageProps<'/[lang]/guides/[slug]'>): Promise<Metadata> {
  const { slug } = await params;
  const guide = await getGuideBySlug(slug);
  if (!guide) notFound();
  return pageMeta({
    path: `/guides/${guide.slug}`,
    title: `${guide.display_name} — ${guide.base_region} guide`,
    description: guide.headline,
    image: guide.photo_url,
    type: 'profile',
    noindex: guide.visibility === 'link_only',
  });
}

// Cache Components needs at least one sample slug to check the page at build time. Unknown slugs
// are still rendered on request; the cached lookup below answers them with a real 404.
export async function generateStaticParams() {
  const [first] = await listGuides({});
  return [{ slug: first?.slug ?? '__placeholder__' }];
}

export default async function GuideProfilePage({ params, searchParams }: PageProps<'/[lang]/guides/[slug]'>) {
  // Checked before the Suspense boundary so a missing or hidden guide returns HTTP 404, not 200.
  const { slug } = await params;
  if (!(await getGuideBySlug(slug))) notFound();
  const [t, locale] = await Promise.all([getDictionary(), getLocale()]);
  return (
    <Suspense fallback={<div className="mx-auto mt-10 h-64 max-w-4xl animate-pulse rounded-[5px] bg-surface" />}>
      <Profile params={params} searchParams={searchParams} t={t} locale={locale} />
    </Suspense>
  );
}

async function Profile({
  params,
  searchParams,
  t,
  locale,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  t: Dictionary;
  locale: Locale;
}) {
  const { slug } = await params;
  const guide = await getGuideBySlug(slug);
  if (!guide) notFound();
  const [status, packages, user, linkRow, linksOn, galleryOn, marketOn, rentalsOn] = await Promise.all([searchParams, getGuidePackages(guide.id), getCurrentUser(), getGuideLinks(guide.id), profileLinksOn(), featureOn('cover_gallery'), featureOn('marketplace'), featureOn('marketplace_rentals')]);
  // The guide's Products (slice S13), while feature.marketplace is on.
  const products = marketOn ? await sellerItems('guide', guide.id, locale, rentalsOn) : [];
  // Cover and gallery (slice S6), only while feature.cover_gallery is on.
  const media: ProfileMedia = galleryOn ? await getGuideMedia(guide.id) : { cover: null, gallery: [] };
  const cg = coverGalleryText(locale);
  const photoProps = {
    name: guide.display_name,
    locale,
    signInHref: user ? null : `/${locale}/login?next=${encodeURIComponent(`/${locale}/guides/${guide.slug}#photos`)}`,
    signInLabel: t.nav.signIn,
    contactHref: `/${locale}/contact`,
  };
  const tabs = !galleryOn ? [] : [
    { id: 'about', label: cg.tabs.about },
    ...(packages.length > 0 ? [{ id: 'packages', label: cg.tabs.trips }] : []),
    ...(products?.length !== 0 ? [{ id: 'products', label: cg.tabs.products }] : []),
    ...(media.gallery.length > 0 ? [{ id: 'photos', label: cg.tabs.photos }] : []),
    ...(!guide.is_sample && guide.rating_count > 0 ? [{ id: 'reviews', label: cg.tabs.reviews }] : []),
  ];
  // The guide's own links (slice S5). Instagram, Facebook and TikTok always show; website, Google and
  // YouTube only while feature.profile_links is on. The website sits below the "Ask" box, the rest in About.
  const links = shownProfileLinks(linkRow, GUIDE_LINK_KINDS.filter((kind) => linksOn || !SWITCHED_GUIDE_LINK_KINDS.includes(kind)));
  const website = links.find((link) => link.kind === 'website');
  // Signed-in travellers find their name and phone (or email) already filled in; they can still change them.
  const defaultName = user?.fullName ?? '';
  const defaultContact = user?.phone ?? user?.email ?? '';
  // The package the traveller chose with "Ask about this package", if any.
  const askedPackage = packages.find((p) => p.id === status.package);

  const facts = [
    guide.years_experience != null && `${guide.years_experience} ${t.guides.years}`,
    guide.summits ? `${guide.summits} ${t.guides.summits}` : null,
    `${t.guides.groupUpTo} ${guide.max_group_size}`,
  ].filter((fact): fact is string => !!fact);

  // "Stated by the guide": the guide's own certificates, association and vehicle, and their expertise. A stated
  // first-aid certificate is left out when Kwetuly's own first-aid check is current, so it shows once, as checked.
  // The cached day (lib/today), not new Date(), so the page can still be prerendered.
  const firstAidChecked = !guide.is_sample && guide.verification_status === 'approved' && guideChecks(guide, await today()).some((c) => c.id === 'firstAid');
  const stated = {
    certificates: [
      ...guide.certifications.filter((c) => !(firstAidChecked && /first[\s-]*aid|huduma ya kwanza/i.test(c))),
      ...(guide.association ? [t.profile.memberOf.replace('{association}', () => guide.association!)] : []),
      ...(guide.has_vehicle ? [t.profile.vehicle] : []),
    ],
    expertise: expertiseOf(guide),
  };
  return (
    <>
    <TrackView item={{ href: `/${locale}/guides/${guide.slug}`, title: guide.display_name, subtitle: guide.headline ?? guide.base_region, image: guide.photo_url }} />
    <LogEvent event={EVENTS.guideViewed} props={{ guide: guide.slug, locale }} />
    {status.sent && <LogEvent event={EVENTS.enquirySent} props={{ kind: 'guide', guide: guide.slug, locale }} />}
    <JsonLd
      data={[
        {
          '@context': 'https://schema.org',
          '@type': 'ProfilePage',
          url: `${SITE_URL}/${locale}/guides/${guide.slug}`,
          mainEntity: {
            '@type': 'Person',
            name: guide.display_name,
            jobTitle: 'Tour guide',
            description: guide.headline ?? undefined,
            image: guide.photo_url ?? undefined,
            knowsLanguage: guide.languages,
            homeLocation: { '@type': 'Place', name: `${guide.base_region}, Tanzania` },
          },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Kwetuly', item: `${SITE_URL}/${locale}` },
            { '@type': 'ListItem', position: 2, name: t.guides.title, item: `${SITE_URL}/${locale}/guides` },
            { '@type': 'ListItem', position: 3, name: guide.display_name },
          ],
        },
      ]}
    />
    {!status.sent && <StickyCta target="contact" label={t.profile.askName.replace('{name}', guide.display_name)} track="guide_sticky_contact" />}
    <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 lg:grid-cols-[1fr_360px]">
      <div>
        <ProfileHeader
          cover={media.cover ? <CoverPhoto cover={media.cover} alt={fillText(cg.coverAlt, { name: guide.display_name })} {...photoProps} /> : null}
          avatar={<GuideAvatar guide={guide} size={112} />}
          name={guide.display_name}
          kindLine={galleryOn ? fillText(cg.guideKind, { region: guide.base_region }) : null}
          languages={galleryOn && guide.languages.length ? fillText(cg.languages, { list: guide.languages.map(languageName).join(', ') }) : null}
        >
            {guide.headline && <p className="mt-1 text-muted">{guide.headline}</p>}
            {!guide.is_sample && (
              <a href="#reviews" className="mt-2 inline-block">
                <RatingSummary avg={guide.rating_avg} count={guide.rating_count} labels={t.reviews} />
              </a>
            )}
            <div className="mt-3">
              <GuideBadges guide={guide} t={t} showApproved />
            </div>
            {/* Check pills only for approved, non-sample guides (sample data never shows checks). */}
            {!guide.is_sample && guide.verification_status === 'approved' && (
              <div className="mt-2">
                <GuideCheckPills guide={guide} t={t} />
              </div>
            )}
        </ProfileHeader>

        <ProfileTabs label={cg.tabsLabel} tabs={tabs} />

        <div id="about" className="scroll-mt-32" />
        <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-1 text-sm font-medium text-muted">
          {facts.map((fact) => <li key={fact}>{fact}</li>)}
        </ul>
        {(guide.years_experience != null || !!guide.summits) && <p className="mt-1 text-xs text-muted">{t.extras.ownFigures}</p>}

        <section className="mt-8 grid gap-6 sm:grid-cols-2">
          <Facts title={t.profile.specialties} items={guide.specialties.map((s) => specialtyName(s, locale))} />
          <Facts title={t.guides.languages} items={guide.languages.map(languageName)} />
          <Facts title={t.profile.regions} items={[guide.base_region, ...guide.regions.filter((r) => r !== guide.base_region)]} />
        </section>

        {/* Facts first: what Kwetuly checked, then what the guide states about themselves. */}
        <GuideChecksSection guide={guide} t={t} locale={locale} approved={guide.verification_status === 'approved' && !guide.is_sample} />

        {(stated.certificates.length > 0 || stated.expertise.length > 0 || guide.female_guide) && (
          <section className="mt-8">
            <h2 className="text-lg font-semibold">{t.profile.statedTitle}</h2>
            <p className="mt-1 text-sm text-muted">{t.profile.statedNote}</p>
            <div className="mt-4 grid gap-6 sm:grid-cols-2">
              <Facts title={t.profile.certifications} items={stated.certificates} />
              {(stated.expertise.length > 0 || guide.female_guide) && (
                <div>
                  <h3 className="text-sm font-semibold text-muted">{t.profile.expertise}</h3>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {stated.expertise.map((e) => (
                      <li key={e.id}>
                        <Link href={`/${locale}/guides?expertise=${e.id}`} className="inline-flex items-center gap-1.5 rounded-[5px] bg-surface px-3 py-1 text-sm hover:underline">
                          <Icon name={e.icon} className="size-4 shrink-0 text-muted" />
                          {e.label[locale]}
                        </Link>
                      </li>
                    ))}
                    {guide.female_guide && <li className="rounded-[5px] bg-surface px-3 py-1 text-sm">{t.guides.female}</li>}
                  </ul>
                </div>
              )}
            </div>
          </section>
        )}

        {guide.bio && (
          <section className="mt-8">
            <h2 className="text-lg font-semibold">{t.profile.about}</h2>
            <p className="mt-2 whitespace-pre-line leading-relaxed">{guide.bio}</p>
          </section>
        )}

        <GuidePackages packages={packages} guideName={guide.display_name} sample={guide.is_sample} t={t} locale={locale} />

        {marketOn && <SellerProducts items={products} locale={locale} />}

        {media.gallery.length > 0 && (
          <section id="photos" className="mt-8 scroll-mt-32">
            <h2 className="text-lg font-semibold">{cg.photosTitle}</h2>
            <div className="mt-3">
              <PhotoGrid photos={media.gallery} {...photoProps} />
            </div>
          </section>
        )}

        {guide.is_sample && <PhotoCredits urls={[guide.photo_url, ...packages.map((p) => p.photo_url)]} locale={locale} />}

        {guide.open_to_partners && (
          <Link
            href={`/${locale}/partners/agents`}
            className="mt-6 flex items-center gap-3 rounded-[5px] bg-night p-4 text-sm text-white hover:bg-forest"
          >
            <Icon name="handshake" className="size-6 shrink-0" />
            <span>
              <strong className="block">{t.guides.partners}</strong>
              {t.partners.applyTitle}
            </span>
          </Link>
        )}


        {/* The guide's own profiles, with the name so travellers see where the link goes. Links that
            are not a valid link of their kind (from before the checks) are left out. */}
        <ProfileLinks links={links.filter((link) => link.kind !== 'website')} name={guide.display_name} locale={locale} />

        <div className="mt-6">
          <ShareButtons path={`/${locale}/guides/${guide.slug}`} title={guide.display_name} text={`${t.share.shareGuide}: ${guide.display_name}`} labels={t.share} />
        </div>

        <Reviews guide={guide} status={status} t={t} locale={locale} />
      </div>

      <div className="space-y-6">
      <MessageButton guide={guide} t={t} locale={locale} />
      {guide.call_enabled && (
        <CallBooking guide={guide} status={status} t={t} locale={locale} />
      )}
      <aside id="contact" className="card h-fit scroll-mt-28">
        <h2 className="text-lg font-semibold">{t.profile.askName.replace('{name}', guide.display_name)}</h2>
        <p className="mt-1 text-sm font-semibold text-forest">{guide.is_sample ? t.extras.sampleGuideNote : t.profile.askNote.replace('{name}', guide.display_name)}</p>
        <p className="mt-1 text-sm text-muted">{t.profile.contactBody}</p>
        <p className="mt-1 text-sm text-muted">{t.profile.oneGroup}</p>
        {status.sent ? (
          <InViewNote className="mt-4 rounded-[5px] bg-mint p-4 font-semibold text-forest">{t.profile.sent}</InViewNote>
        ) : (
          <form action={requestGuide} className="mt-4 space-y-3">
            {status.error && <p className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{status.error === 'busy' ? limitTexts(locale).tooMany : t.auth.error}</p>}
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="slug" value={guide.slug} />
            <input type="hidden" name="guide_id" value={guide.id} />
            {askedPackage && (
              <>
                <input type="hidden" name="package_id" value={askedPackage.id} />
                <p className="rounded-[5px] bg-mint p-3 text-sm font-semibold text-forest">{t.packages.about.replace('{title}', askedPackage.title)}</p>
              </>
            )}
            <label className="block">
              <span className="label">{t.profile.name}</span>
              <input className="field" name="name" required maxLength={120} autoComplete="name" defaultValue={defaultName} />
            </label>
            <label className="block">
              <span className="label">{t.profile.contact}</span>
              <input className="field" name="contact" required maxLength={160} defaultValue={defaultContact} />
            </label>
            <label className="block">
              <span className="label">{t.profile.message}</span>
              <textarea className="field min-h-28" name="message" required maxLength={2000} />
            </label>
            <SubmitButton className="btn w-full" data-track="guide_send_enquiry">{t.profile.send}</SubmitButton>
            <p className="text-xs leading-relaxed text-muted">{t.ux.whatNextGuide}</p>
            <p className="text-xs leading-relaxed text-muted">{t.ux.privacyGuide}</p>
          </form>
        )}
      </aside>
      <ProfileWebsite link={website} name={guide.display_name} locale={locale} />
      </div>
    </div>
    <Suspense fallback={null}>
      <SimilarGuides guide={guide} t={t} locale={locale} />
    </Suspense>
    </>
  );
}

// Other approved guides who do the same kind of trip, so the profile never ends in a dead end.
async function SimilarGuides({ guide, t, locale }: { guide: Guide; t: Dictionary; locale: Locale }) {
  const specialty = guide.specialties[0];
  const others = (await listGuides(specialty ? { specialty } : {})).filter((g) => g.id !== guide.id).slice(0, 3);
  if (others.length === 0) return null;
  return (
    <section className="mx-auto max-w-5xl px-4 pb-16">
      <h2 className="text-2xl font-extrabold tracking-tight">{t.explore.similarGuides}</h2>
      <div className="mt-5 grid gap-5 md:grid-cols-3">
        {others.map((g) => (
          <GuideCard key={g.id} guide={g} locale={locale} t={t} />
        ))}
      </div>
    </section>
  );
}

async function MessageButton({ guide, t, locale }: { guide: Guide; t: Dictionary; locale: Locale }) {
  const user = await getCurrentUser();
  // Guides don't message themselves.
  if (user?.guide?.id === guide.id) return null;
  if (!user) {
    return (
      <Link href={`/${locale}/login?next=${encodeURIComponent(`/${locale}/guides/${guide.slug}`)}`} className="btn-dark w-full" data-track="guide_signin_to_message">
        <MessagesSquare className="size-5" aria-hidden /> {t.messages.signInToMessage}
      </Link>
    );
  }
  if (!user.onboarded) return <FinishSetup t={t} locale={locale} next={`/${locale}/guides/${guide.slug}`} />;
  return (
    <form action={startConversation}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="guide_id" value={guide.id} />
      <SubmitButton className="btn-dark w-full" data-track="guide_message">
        <MessagesSquare className="size-5" aria-hidden /> {t.messages.messageGuide}
      </SubmitButton>
    </form>
  );
}

async function CallBooking({
  guide,
  status,
  t,
  locale,
}: {
  guide: Guide;
  status: Record<string, string | string[] | undefined>;
  t: Dictionary;
  locale: Locale;
}) {
  const user = await getCurrentUser();

  return (
    <section id="call" className="scroll-mt-28 overflow-hidden rounded-[5px] bg-shade text-white shadow-xl">
      <div className="bg-forest px-6 py-4 text-white">
        <p className="flex items-center gap-2 text-sm font-bold">
          <Video className="size-4" aria-hidden /> {t.dashboard.callsSection}
        </p>
        <p className="mt-1 text-2xl font-extrabold">
          {guide.call_price_usd != null ? formatUsd(guide.call_price_usd) : t.calls.priceTbc}
          <span className="ml-2 text-sm font-semibold">/ {guide.call_minutes} {t.calls.minutes}</span>
        </p>
      </div>
      <div className="p-6">
        {status.callSent ? (
          <InViewNote className="rounded-[5px] bg-mint p-4 font-semibold text-forest">{t.calls.sent}</InViewNote>
        ) : !user ? (
          <div>
            <p className="text-white/80">{t.calls.signInFirst}</p>
            <div className="mt-4 flex gap-2">
              <Link href={`/${locale}/login`} className="btn-outline-light">{t.nav.signIn}</Link>
              <Link href={`/${locale}/join?role=traveler`} className="btn">{t.nav.signUp}</Link>
            </div>
          </div>
        ) : !user.onboarded ? (
          <FinishSetup t={t} locale={locale} next={`/${locale}/guides/${guide.slug}#call`} dark />
        ) : (
          <form action={requestCall} className="space-y-3">
            {status.callError && <p className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{t.auth.error}</p>}
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="slug" value={guide.slug} />
            <input type="hidden" name="guide_id" value={guide.id} />
            <label className="block">
              <span className="label text-white">{t.calls.topic}</span>
              <select name="topic" required className="field text-charcoal">
                {(guide.call_topics.length ? guide.call_topics : CALL_TOPICS.map((c) => c.id)).map((id) => (
                  <option key={id} value={id}>{topicName(id, locale)}</option>
                ))}
              </select>
            </label>
            <div>
              <label htmlFor="call-times" className="label text-white">{t.calls.times}</label>
              <textarea id="call-times" name="preferred_times" className="field min-h-20 text-charcoal" required maxLength={500} />
            </div>
            <div>
              <label htmlFor="call-contact" className="label text-white">{t.calls.contact}</label>
              <input id="call-contact" name="contact" className="field text-charcoal" maxLength={160} defaultValue={user.phone ?? user.email ?? ''} />
            </div>
            <div>
              <label htmlFor="call-message" className="label text-white">{t.profile.message}</label>
              <textarea id="call-message" name="message" className="field min-h-20 text-charcoal" maxLength={2000} />
            </div>
            <SubmitButton className="btn w-full">{t.calls.book}</SubmitButton>
            <p className="text-xs text-white/70">{t.calls.payNote}</p>
          </form>
        )}
      </div>
    </section>
  );
}

async function Reviews({
  guide,
  status,
  t,
  locale,
}: {
  guide: Guide;
  status: Record<string, string | string[] | undefined>;
  t: Dictionary;
  locale: Locale;
}) {
  const r = t.reviews;
  const reviews = await listReviews(guide.id);
  const dateFormat = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });

  return (
    <section id="reviews" className="mt-10 scroll-mt-28">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-bold">{r.title}</h2>
        <RatingSummary avg={guide.rating_avg} count={guide.rating_count} labels={r} />
      </div>

      {reviews.length === 0 ? (
        <p className="mt-3 text-muted">{r.none}</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {reviews.map((review) => (
            <li key={review.id} id={`review-${review.id}`} className="card scroll-mt-28 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Stars value={review.rating} label={`${review.rating} / 5 ${r.stars}`} />
                <span className="text-xs text-muted">{dateFormat.format(new Date(review.created_at))}</span>
              </div>
              <p className="mt-2 whitespace-pre-line">{review.body}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">— {review.author_name}</p>
                <ShareButtons compact path={`/${locale}/guides/${guide.slug}#review-${review.id}`} title={guide.display_name} text={`${t.share.shareReview}: ${"★".repeat(review.rating)} ${guide.display_name}`} labels={t.share} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <ReviewForm guide={guide} status={status} t={t} locale={locale} />
    </section>
  );
}

// Shown to signed-in travellers who had a confirmed call or booking with this guide.
async function ReviewForm({
  guide,
  status,
  t,
  locale,
}: {
  guide: Guide;
  status: Record<string, string | string[] | undefined>;
  t: Dictionary;
  locale: Locale;
}) {
  const r = t.reviews;
  const user = await getCurrentUser();
  if (user?.guide?.id === guide.id) return null;
  if (!user) {
    return (
      <Link href={`/${locale}/login`} className="btn-outline mt-5">
        {r.signIn}
      </Link>
    );
  }
  if (!user.onboarded) return <FinishSetup t={t} locale={locale} next={`/${locale}/guides/${guide.slug}#reviews`} className="mt-5" />;

  const supabase = await createClient();
  const [calls, conversations, own] = await Promise.all([
    supabase.from('call_requests').select('id', { count: 'exact', head: true })
      .eq('guide_id', guide.id).eq('traveler_id', user.id).in('status', ['accepted', 'completed']),
    supabase.from('conversations').select('id', { count: 'exact', head: true })
      .eq('guide_id', guide.id).eq('traveler_id', user.id).eq('contact_unlocked', true),
    supabase.from('guide_reviews').select('rating, body').eq('guide_id', guide.id).eq('author_id', user.id).maybeSingle(),
  ]);
  const eligible = (calls.count ?? 0) > 0 || (conversations.count ?? 0) > 0;

  if (status.reviewSent) return <InViewNote className="mt-5 rounded-[5px] bg-mint p-4 font-semibold text-forest">✓ {r.thanks}</InViewNote>;
  if (!eligible) return <p className="mt-5 rounded-[5px] bg-surface p-4 text-sm text-muted">{r.onlyAfter}</p>;

  return (
    <form action={submitReview} className="card mt-5 space-y-3">
      <h3 className="text-lg font-bold">{own.data ? r.edit : r.write}</h3>
      {status.reviewError && <p className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{t.auth.error}</p>}
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="slug" value={guide.slug} />
      <input type="hidden" name="guide_id" value={guide.id} />
      <fieldset>
        <legend className="label">{r.rating}</legend>
        {/* Star picker without JavaScript: radios shown as stars, highest first so CSS can fill to the left. */}
        <div className="flex flex-row-reverse justify-end gap-1">
          {[5, 4, 3, 2, 1].map((n) => (
            <label key={n} className="cursor-pointer rounded-[5px] text-3xl leading-none text-line transition hover:text-gold has-[:checked]:text-gold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-forest [label:has(:checked)~&]:text-gold [label:hover~&]:text-gold">
              <input type="radio" name="rating" value={n} required defaultChecked={own.data?.rating === n} className="sr-only" />
              <span aria-label={`${n} / 5 ${r.stars}`}>★</span>
            </label>
          ))}
        </div>
      </fieldset>
      <textarea name="body" className="field min-h-28" placeholder={r.body} aria-label={r.body} required minLength={10} maxLength={2000} defaultValue={own.data?.body ?? ''} />
      <SubmitButton className="btn">{r.submit}</SubmitButton>
    </form>
  );
}

function Facts({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h3 className="text-sm font-semibold text-muted">{title}</h3>
      <ul className="mt-2 flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item} className="rounded-[5px] bg-surface px-3 py-1 text-sm">{item}</li>
        ))}
      </ul>
    </div>
  );
}
