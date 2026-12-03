import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { fillText, itemDayPrice, itemPrice, marketText, variantPrice } from '@kwetuly/shared';
import { getDictionary, getLocale, type Dictionary } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { pageMeta } from '@/lib/seo';
import { SITE_URL } from '@/lib/site';
import { featureOn } from '@/lib/features';
import { getCurrentUser } from '@/lib/auth';
import { getMarketItem, type ItemPage } from '@/lib/market';
import { PhotoGrid } from '@/components/photo-grid';
import { PhotoCredits } from '@/components/sample-offer';
import { JsonLd } from '@/components/json-ld';
import { ShareButtons } from '@/components/share-buttons';
import { ItemReport } from '@/components/item-report';
import { AskSellerForm } from '@/components/ask-seller-form';

/** The item when it may be shown now (switches and rentals checked), 'error' on a read error, else null. */
async function load(id: string, locale: string): Promise<ItemPage | null | 'error'> {
  if (!(await featureOn('marketplace'))) return null;
  let page: ItemPage | null;
  try {
    page = await getMarketItem(id, locale);
  } catch {
    return 'error';
  }
  if (page?.item.listing_type === 'rent' && !(await featureOn('marketplace_rentals'))) return null;
  return page;
}

export async function generateMetadata({ params }: PageProps<'/[lang]/market/[id]'>): Promise<Metadata> {
  const { id, lang } = await params;
  const page = await load(id, lang);
  if (!page || page === 'error') return {};
  return pageMeta({ path: `/market/${id}`, title: page.item.title, description: page.item.description?.slice(0, 160) ?? page.item.title, image: page.photos[0]?.url });
}

// Cache Components needs one id to check the page at build time; real ids render on request. An unknown
// or hidden item, the market switched off, or a rental while rentals are off: a real 404, decided before
// the Suspense boundary starts streaming.
export async function generateStaticParams() {
  return [{ id: '00000000-0000-0000-0000-000000000000' }];
}

export default async function ItemPageRoute(props: PageProps<'/[lang]/market/[id]'>) {
  const { id } = await props.params;
  const [t, locale] = await Promise.all([getDictionary(), getLocale()]);
  const m = marketText(locale);
  const page = await load(id, locale);
  if (page === 'error') {
    return (
      <div role="alert" className="card mx-auto mt-10 max-w-3xl space-y-3">
        <p>{m.loadError}</p>
        <Link href={`/${locale}/market/${id}`} className="btn-outline">{m.retry}</Link>
      </div>
    );
  }
  if (!page) notFound();
  return (
    <Suspense fallback={<div className="mx-auto mt-10 h-96 max-w-5xl animate-pulse rounded-[5px] bg-surface" />}>
      <Content page={page} t={t} locale={locale} />
    </Suspense>
  );
}

async function Content({ page, t, locale }: { page: ItemPage; t: Dictionary; locale: Locale }) {
  const m = marketText(locale);
  const { item, variants, photos, seller } = page;
  const user = await getCurrentUser();
  const rent = item.listing_type === 'rent';
  const price = rent ? itemDayPrice(item) : itemPrice(item);
  const priceLine = price ? (rent ? fillText(m.perDay, { price }) : price) : m.askPrice;
  const path = `/${locale}/market/${item.id}`;
  const signInHref = user ? null : `/${locale}/login?next=${encodeURIComponent(path)}`;
  const stockLine = item.stock == null ? m.stockAsk : item.stock === 0 ? m.stockNone : fillText(m.stock, { n: item.stock });
  const handover = [item.pickup ? m.pickup : null, item.delivery ? m.delivery : null, item.delivery_note].filter(Boolean).join('. ');
  const region = item.region ?? seller?.region ?? null;

  // Product JSON-LD with only real fields (no ratings, reviews or made-up availability). Data goes only
  // through JsonLd, which writes it as escaped JSON; samples get none.
  const offers = rent
    ? []
    : [
        ...(item.price_tzs != null ? [{ '@type': 'Offer', price: Number(item.price_tzs), priceCurrency: 'TZS' }] : []),
        ...(item.price_usd != null ? [{ '@type': 'Offer', price: Number(item.price_usd), priceCurrency: 'USD' }] : []),
      ].map((o) => ({
        ...o,
        url: `${SITE_URL}${path}`,
        itemCondition: item.condition === 'new' ? 'https://schema.org/NewCondition' : 'https://schema.org/UsedCondition',
        ...(seller ? { seller: { '@type': seller.kind === 'guide' ? 'Person' : 'Organization', name: seller.name } } : {}),
      }));

  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 lg:grid-cols-[1fr_360px]">
      {!item.is_sample && (
        <JsonLd
          data={{
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: item.title,
            ...(item.description ? { description: item.description } : {}),
            ...(photos.length ? { image: photos.map((p) => p.url) } : {}),
            ...(item.brand ? { brand: { '@type': 'Brand', name: item.brand } } : {}),
            category: m.categories[item.category],
            ...(offers.length ? { offers } : {}),
          }}
        />
      )}
      <div className="min-w-0">
        <Link href={`/${locale}/market`} className="text-sm font-semibold text-forest underline">{m.backToMarket}</Link>
        <p className="mt-3 text-sm font-semibold text-leaf-dark">{m.categories[item.category]}</p>
        <h1 className="mt-1 text-3xl font-bold">{item.title}</h1>
        <div className="mt-2 flex flex-wrap gap-2 text-sm">
          <span className="rounded-[5px] bg-surface px-2 py-0.5">{m.conditions[item.condition]}</span>
          {rent && <span className="rounded-[5px] bg-gold/30 px-2 py-0.5">{m.types.rent}</span>}
          {item.is_sample && <span className="rounded-[5px] bg-sand px-2 py-0.5 font-semibold">{m.sample}</span>}
        </div>
        {item.is_sample && <p className="mt-2 text-sm text-muted">{m.sampleNote}</p>}

        <div className="mt-6">
          {photos.length > 0 ? (
            <PhotoGrid photos={photos} name={item.title} locale={locale} signInHref={signInHref} signInLabel={t.nav.signIn} contactHref={`/${locale}/contact`} />
          ) : (
            <div className="flex aspect-[4/3] items-center justify-center rounded-[5px] bg-line text-muted">{m.noPhoto}</div>
          )}
          {item.is_sample && <PhotoCredits urls={photos.map((p) => p.url)} locale={locale} />}
        </div>

        {item.description && <p className="mt-6 whitespace-pre-line leading-relaxed">{item.description}</p>}

        <dl className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {item.brand && <Fact label={m.brand} value={item.brand} />}
          {region && <Fact label={m.regionLabel} value={region} />}
          {item.condition_note && <Fact label={m.conditionNote} value={item.condition_note} />}
          {handover && <Fact label={m.handover} value={handover} />}
        </dl>
        <p className="mt-3 text-sm font-semibold">{stockLine}</p>

        {variants.length > 0 && (
          <section className="mt-6" aria-labelledby="variants-title">
            <h2 id="variants-title" className="text-lg font-semibold">{m.variants}</h2>
            <ul className="mt-2 divide-y divide-line rounded-[5px] border border-line bg-white">
              {variants.map((v) => (
                <li key={v.id} className="flex flex-wrap justify-between gap-2 px-3 py-2 text-sm">
                  <span className="font-semibold">{v.label}</span>
                  <span className="text-muted">
                    {[variantPrice(v) || null, v.stock == null ? null : v.stock === 0 ? m.stockNone : fillText(m.stock, { n: v.stock })].filter(Boolean).join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(item.specs?.length ?? 0) > 0 && (
          <section className="mt-6" aria-labelledby="specs-title">
            <h2 id="specs-title" className="text-lg font-semibold">{m.specs}</h2>
            <table className="mt-2 w-full overflow-hidden rounded-[5px] border border-line bg-white text-sm">
              <tbody>
                {item.specs!.map((s, i) => (
                  <tr key={i} className="border-b border-line last:border-0">
                    <th scope="row" className="w-2/5 px-3 py-2 text-left font-semibold">{s.key}</th>
                    <td className="px-3 py-2">{s.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <div className="mt-8 flex flex-wrap items-start gap-4">
          <ShareButtons path={path} title={item.title} text={item.title} labels={t.share} />
        </div>
        <div className="mt-4">
          <ItemReport listingId={item.id} locale={locale} signInHref={signInHref} signInLabel={t.nav.signIn} />
        </div>
      </div>

      <div className="space-y-6">
        <section className="card" aria-label={m.priceLabel}>
          <p className="text-2xl font-bold">{priceLine}</p>
          {item.price_note && <p className="mt-1 text-sm text-muted">{item.price_note}</p>}
          {rent && (
            <div className="mt-3 space-y-1 text-sm">
              <p className="font-semibold">{m.renting}</p>
              {item.deposit_note && (
                <p>
                  <span className="font-semibold">{m.deposit}:</span> {item.deposit_note}
                </p>
              )}
              <p className="text-muted">{m.noDeposit}</p>
            </div>
          )}
          <p className="mt-3 text-sm text-muted">{m.noCheckout}</p>
          {seller && (
            <div className="mt-4 border-t border-line pt-3 text-sm">
              <p className="text-muted">{m.soldBy}</p>
              <Link href={seller.href} className="font-semibold text-forest underline">{seller.name}</Link>
              {seller.kind === 'guide' && seller.region && <p className="text-muted">{fillText(m.guideIn, { region: seller.region })}</p>}
            </div>
          )}
        </section>

        {/* Samples are not for sale, so they have no question form. */}
        {!item.is_sample && (
          <aside id="ask" className="card scroll-mt-28">
            <h2 className="text-lg font-semibold">{m.askTitle}</h2>
            <p className="mt-1 text-sm text-muted">{fillText(m.askIntro, { name: seller?.name ?? '' })}</p>
            <AskSellerForm
              listingId={item.id}
              locale={locale}
              sellerName={seller?.name ?? ''}
              variants={variants.map((v) => ({ id: v.id, label: v.label }))}
              defaults={{ name: user?.fullName ?? '', contact: user?.phone ?? user?.email ?? '' }}
              setupLabel={t.auth.finishSetup}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm font-semibold text-muted">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line">{value}</dd>
    </div>
  );
}
