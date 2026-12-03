import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import { BUSINESS_TYPES, ORDER_TYPES, USER_LINK_REL, coverGalleryText, fillText, limitTexts, normaliseWebsite } from '@kwetuly/shared';
import { pageMeta } from '@/lib/seo';
import { getDictionary, getLocale, type Dictionary } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { getBusiness, listBusinesses } from '@/lib/businesses';
import { today } from '@/lib/today';
import { BusinessBadge } from '@/components/business-card';
import { askBusiness } from './actions';
import { PrefillContact } from '@/components/prefill-contact';
import { SubmitButton } from '@/components/submit-button';
import { PhotoCredits, SampleOffer } from '@/components/sample-offer';
import { ReserveEntry } from './reserve-entry';
import { featureOn } from '@/lib/features';
import { getCurrentUser } from '@/lib/auth';
import { getBusinessMedia, oldPhoto, oldPhotoLinks } from '@/lib/profile-media';
import { CoverPhoto, PhotoGrid } from '@/components/photo-grid';
import { ProfileHeader, ProfileTabs } from '@/components/profile-header';
import { SellerProducts, sellerItems } from '@/components/seller-products';

export async function generateMetadata({ params }: PageProps<'/[lang]/businesses/[id]'>): Promise<Metadata> {
  const { id } = await params;
  const business = await getBusiness(id);
  if (!business) return {};
  return pageMeta({ path: `/businesses/${id}`, title: business.business_name, description: business.story?.slice(0, 160) ?? business.base_region, image: oldPhotoLinks([business.photo_url], business.is_sample)[0] });
}

// Cache Components needs at least one sample id to check the page at build time. Unknown ids
// are still rendered on request; the cached lookup below answers them with a real 404.
export async function generateStaticParams() {
  const [first] = await listBusinesses(BUSINESS_TYPES.map((b) => b.id));
  return [{ id: first?.id ?? '00000000-0000-0000-0000-000000000000' }];
}

export default async function BusinessPage(props: PageProps<'/[lang]/businesses/[id]'>) {
  // Checked before the Suspense boundary so a missing business returns HTTP 404, not 200.
  const { id } = await props.params;
  if (!(await getBusiness(id))) notFound();
  const [t, locale] = await Promise.all([getDictionary(), getLocale()]);
  return (
    <Suspense fallback={<div className="mx-auto h-96 max-w-5xl animate-pulse px-4 py-10" />}>
      <Content {...props} t={t} locale={locale} />
    </Suspense>
  );
}

async function Content({ params, searchParams, t, locale }: PageProps<'/[lang]/businesses/[id]'> & { t: Dictionary; locale: Locale }) {
  const { id } = await params;
  const [business, status, now] = await Promise.all([getBusiness(id), searchParams, today()]);
  if (!business) notFound();
  const bt = t.business;
  // Shown with its host so travellers see where it goes; a stored value that is not a valid site is left out.
  const website = business.website ? normaliseWebsite(business.website) : null;
  const isShop = ORDER_TYPES.includes(business.business_type);
  // Cover and gallery (slice S6). The media photos are read with either layout, so a photo copied into
  // `media` still shows (and a removed one never does) when feature.cover_gallery is off.
  const [galleryOn, user, marketOn, rentalsOn] = await Promise.all([featureOn('cover_gallery'), getCurrentUser(), featureOn('marketplace'), featureOn('marketplace_rentals')]);
  // The seller's Products (slice S13), while feature.marketplace is on.
  const products = marketOn ? await sellerItems('provider', business.id, locale, rentalsOn) : [];
  const media = await getBusinessMedia(business.id, business.photos, business.is_sample);
  // The main photo's link is rebuilt from its object name too (security N2).
  const mainPhoto = oldPhotoLinks([business.photo_url], business.is_sample)[0] ?? null;
  // Old layout (switch off): the main photo, then the gallery, as before.
  const photos = [...new Set([mainPhoto, ...media.gallery.map((p) => p.url)].filter((p): p is string => !!p))].slice(0, 7);
  // The cover is the business's cover photo, or its main photo until it has one.
  const cover = media.cover ?? (mainPhoto ? oldPhoto(mainPhoto) : null);
  const cg = coverGalleryText(locale);
  const kindLine = BUSINESS_TYPES.find((b) => b.id === business.business_type)?.[locale];
  const place = [business.location, business.base_region].filter(Boolean).join(', ');
  const tabs = [{ id: 'about', label: cg.tabs.about }, ...(products?.length !== 0 ? [{ id: 'products', label: cg.tabs.products }] : []), ...(media.gallery.length ? [{ id: 'photos', label: cg.tabs.photos }] : [])];
  const photoProps = {
    name: business.business_name,
    locale,
    signInHref: user ? null : `/${locale}/login?next=${encodeURIComponent(`/${locale}/businesses/${business.id}#photos`)}`,
    signInLabel: t.nav.signIn,
    contactHref: `/${locale}/contact`,
  };

  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 lg:grid-cols-[1fr_360px]">
      <div>
        {galleryOn ? (
          <>
            <ProfileHeader
              cover={cover ? <CoverPhoto cover={cover} alt={fillText(cg.coverAlt, { name: business.business_name })} {...photoProps} /> : null}
              avatar={
                <div className="flex size-20 items-center justify-center rounded-[5px] bg-sand text-3xl font-bold text-leaf-dark" aria-hidden>
                  {business.business_name.charAt(0)}
                </div>
              }
              name={business.business_name}
              kindLine={kindLine}
            >
              <p className="mt-1 flex items-center gap-1 text-sm text-muted">
                <MapPin className="size-4" aria-hidden /> {place}
              </p>
            </ProfileHeader>
            <ProfileTabs label={cg.tabsLabel} tabs={tabs} />
            <div id="about" className="scroll-mt-32" />
          </>
        ) : (
          <>
            <p className="text-sm font-semibold text-leaf-dark">{kindLine}</p>
            <h1 className="mt-1 text-3xl font-bold">{business.business_name}</h1>
            <p className="mt-2 flex items-center gap-1 text-muted">
              <MapPin className="size-4" aria-hidden /> {place}
            </p>
            {photos.length > 0 && (
              <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {photos.map((src, i) => (
                  <Image key={src} src={src} alt="" width={400} height={300} className={`h-40 w-full rounded-[5px] object-cover ${i === 0 ? 'col-span-2 h-64 sm:col-span-3' : ''}`} />
                ))}
              </div>
            )}
            {business.is_sample && <PhotoCredits urls={photos} locale={locale} />}
          </>
        )}
        <div className="mt-6">
          <BusinessBadge business={business} t={t} locale={locale} today={now.toISOString().slice(0, 10)} full />
        </div>
        {business.has_referral_agreement && <p className="mt-3 text-sm text-muted">{bt.commissionNote}</p>}
        <Suspense fallback={null}>
          <ReserveEntry providerId={business.id} businessType={business.business_type} isSample={business.is_sample} locale={locale} />
        </Suspense>
        {business.story && <p className="mt-6 whitespace-pre-line leading-relaxed">{business.story}</p>}
        {website?.ok && (
          <a href={website.url} target="_blank" rel={USER_LINK_REL} className="mt-4 inline-flex flex-wrap items-center gap-1 font-semibold text-forest underline">
            {bt.website}: <span className="break-all font-normal">{website.host}</span> <ExternalLink className="size-4" aria-hidden />
          </a>
        )}
        {marketOn && <SellerProducts items={products} locale={locale} />}
        {/* Sample businesses only (security finding F1); with the market on, their items are in Products. */}
        {business.is_sample && !marketOn && (
          <Suspense fallback={<div className="mt-8 h-40 animate-pulse rounded-[5px] bg-surface" aria-hidden />}>
            <SampleOffer providerId={business.id} sampleLabel={t.extras.sampleBadge} locale={locale} />
          </Suspense>
        )}
        {galleryOn && media.gallery.length > 0 && (
          <section id="photos" className="mt-8 scroll-mt-32">
            <h2 className="text-lg font-semibold">{cg.photosTitle}</h2>
            <div className="mt-3">
              <PhotoGrid photos={media.gallery} {...photoProps} />

            </div>
          </section>
        )}
        {galleryOn && business.is_sample && <PhotoCredits urls={[mainPhoto, ...media.gallery.map((p) => p.url)]} locale={locale} />}
      </div>

      <aside id="ask" className="card h-fit scroll-mt-28">
        <h2 className="text-lg font-semibold">{(isShop ? bt.orderTitle : bt.askTitle).replace('{name}', business.business_name)}</h2>
        {/* Sample listings: the business has not joined, so the message goes to Kwetuly. */}
        <p className="mt-1 text-sm text-muted">{business.is_sample ? bt.askBodySample : isShop ? bt.orderBody : bt.askBody}</p>
        {status.sent ? (
          <p className="mt-4 rounded-[5px] bg-mint p-4 text-forest">{bt.sent}</p>
        ) : (
          <form action={askBusiness} className="mt-4 space-y-3">
            {status.error && <p className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{status.error === 'busy' ? limitTexts(locale).tooMany : t.auth.error}</p>}
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="provider_id" value={business.id} />
            <label className="block">
              <span className="label">{t.profile.name}</span>
              <input className="field" name="name" required maxLength={120} autoComplete="name" />
              <PrefillContact />
            </label>
            <label className="block">
              <span className="label">{t.profile.contact}</span>
              <input className="field" name="contact" required maxLength={160} />
            </label>
            {isShop && (
              <>
                <fieldset className="space-y-2">
                  {(['deliver', 'collect'] as const).map((mode) => (
                    <label key={mode} className="flex items-center gap-2 text-sm">
                      <input type="radio" name="order_mode" value={mode} defaultChecked={mode === 'deliver'} className="size-4 accent-forest" />
                      {mode === 'deliver' ? bt.orderDeliver : bt.orderCollect}
                    </label>
                  ))}
                </fieldset>
                <label className="block">
                  <span className="label">{bt.orderWhere}</span>
                  <input className="field" name="order_where" maxLength={300} />
                </label>
              </>
            )}
            <label className="block">
              <span className="label">{isShop ? bt.orderWhat : t.profile.message}</span>
              <textarea className="field min-h-28" name="message" required maxLength={2000} />
            </label>
            <SubmitButton className="btn w-full" data-track="business_send_enquiry">{t.profile.send}</SubmitButton>
          </form>
        )}
      </aside>
    </div>
  );
}
