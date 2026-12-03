import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { MARKETPLACE_LIMITS, fillText, marketSellerErrorText, marketSellerText, marketText, marketplaceCategories, type MarketSellerText } from '@kwetuly/shared';
import { getDictionary, getLocale } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { requireUser } from '@/lib/auth';
import { featureOn } from '@/lib/features';
import { getMySellers, readErrorParam, type MySeller } from '@/lib/my-products';
import { createClient } from '@/lib/supabase/server';
import { SubmitButton } from '@/components/submit-button';
import { createItem } from './actions';

export async function generateMetadata(): Promise<Metadata> {
  return { title: marketSellerText(await getLocale()).title, robots: { index: false } };
}

type Row = { id: string; guide_id: string | null; provider_id: string | null; title: string; status: 'draft' | 'pending' | 'approved' | 'rejected'; is_published: boolean; listing_type: string; updated_at: string };

// The seller's items (slice S13): status, shown or hidden, and "Add an item". Seller texts: English and Kiswahili.
export default async function ProductsPage({ searchParams }: PageProps<'/[lang]/dashboard/products'>) {
  const [t, locale] = await Promise.all([getDictionary(), getLocale()]);
  const s = marketSellerText(locale);
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link href={`/${locale}/dashboard`} className="text-sm font-semibold text-forest underline">{t.nav.dashboard}</Link>
      <h1 className="mt-2 text-3xl font-bold">{s.title}</h1>
      <Suspense fallback={<div aria-busy="true" className="mt-6 h-64 animate-pulse rounded-[5px] bg-line" />}>
        <Content locale={locale} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ locale, searchParams }: { locale: Locale; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = marketSellerText(locale);
  const m = marketText(locale);
  const user = await requireUser(locale, `/${locale}/dashboard/products`);
  const [params, on, rentalsOn] = await Promise.all([searchParams, featureOn('marketplace'), featureOn('marketplace_rentals')]);
  let sellers: MySeller[];
  try {
    sellers = await getMySellers(user.id);
  } catch {
    return <LoadError s={s} locale={locale} />;
  }
  if (sellers.length === 0) {
    return <p className="card mt-6">{s.forSellersOnly}</p>;
  }
  const supabase = await createClient();
  const guideIds = sellers.filter((x) => x.kind === 'guide').map((x) => x.id);
  const providerIds = sellers.filter((x) => x.kind === 'provider').map((x) => x.id);
  const filters = [guideIds.length ? `guide_id.in.(${guideIds.join(',')})` : null, providerIds.length ? `provider_id.in.(${providerIds.join(',')})` : null].filter(Boolean).join(',');
  const { data, error } = await supabase
    .from('listings')
    .select('id, guide_id, provider_id, title, status, is_published, listing_type, updated_at')
    .or(filters)
    .order('sort_order')
    .order('created_at', { ascending: false })
    .limit(220);
  if (error) return <LoadError s={s} locale={locale} />;
  const rows = (data ?? []) as Row[];
  const approved = sellers.filter((x) => x.approved);
  const error_ = readErrorParam(params.error);

  return (
    <div className="mt-2 space-y-6">
      <p className="text-muted">{s.intro}</p>
      {!on && <p className="card">{s.switchedOff}</p>}
      {params.deleted && <p role="status" className="rounded-[5px] bg-mint p-3 font-semibold text-forest">{s.removed}</p>}
      {error_ && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{marketSellerErrorText(error_, locale)}</p>}

      {rows.length === 0 ? (
        <p className="card">{s.empty}</p>
      ) : (
        <ul className="divide-y divide-line rounded-[5px] border border-line bg-white">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{row.title}</p>
                <p className="mt-1 flex flex-wrap gap-2 text-xs">
                  <span className={`rounded-[5px] px-2 py-0.5 ${row.status === 'approved' ? 'bg-mint text-forest' : row.status === 'rejected' ? 'bg-red-50 text-red-800' : 'bg-sand'}`}>{s.status[row.status]}</span>
                  <span className="rounded-[5px] bg-surface px-2 py-0.5">{row.is_published ? s.shown : s.hidden}</span>
                  {sellers.length > 1 && <span className="text-muted">{sellers.find((x) => x.id === (row.guide_id ?? row.provider_id))?.name}</span>}
                </p>
              </div>
              <Link href={`/${locale}/dashboard/products/${row.id}`} className="btn-outline px-4 py-2 text-sm" aria-label={`${s.edit}: ${row.title}`}>{s.edit}</Link>
            </li>
          ))}
        </ul>
      )}

      {on && approved.length === 0 && <p className="card">{s.notApproved}</p>}
      {on && approved.length > 0 && (
        <form action={createItem} className="card space-y-3">
          <h2 className="text-lg font-semibold">{s.add}</h2>
          <p className="text-sm text-muted">{s.addIntro}</p>
          <p className="text-sm text-muted">{fillText(s.count, { n: rows.length, max: MARKETPLACE_LIMITS.itemsPerSeller })}</p>
          <input type="hidden" name="locale" value={locale} />
          {approved.length > 1 ? (
            <label className="block">
              <span className="label">{s.sellAs}</span>
              <select className="field" name="seller" required>
                {approved.map((x) => <option key={x.id} value={`${x.kind}:${x.id}`}>{x.kind === 'guide' ? fillText(s.asGuide, { name: x.name }) : x.name}</option>)}
              </select>
            </label>
          ) : (
            <input type="hidden" name="seller" value={`${approved[0].kind}:${approved[0].id}`} />
          )}
          <label className="block">
            <span className="label">{s.fields.title}</span>
            <input className="field" name="title" required minLength={MARKETPLACE_LIMITS.titleMin} maxLength={MARKETPLACE_LIMITS.titleMax} />
          </label>
          <label className="block">
            <span className="label">{s.fields.category}</span>
            <select className="field" name="category" required defaultValue="">
              <option value="" disabled>{s.fields.category}</option>
              {marketplaceCategories.map((c) => <option key={c} value={c}>{m.categories[c]}</option>)}
            </select>
          </label>
          {rentalsOn ? (
            <fieldset className="flex flex-wrap gap-4">
              <legend className="label">{s.fields.type}</legend>
              {(['sell', 'rent'] as const).map((type) => (
                <label key={type} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="listing_type" value={type} defaultChecked={type === 'sell'} className="size-4 accent-forest" />
                  {m.types[type]}
                </label>
              ))}
            </fieldset>
          ) : (
            <input type="hidden" name="listing_type" value="sell" />
          )}
          <SubmitButton className="btn">{s.add}</SubmitButton>
        </form>
      )}
    </div>
  );
}

function LoadError({ s, locale }: { s: MarketSellerText; locale: Locale }) {
  return (
    <div role="alert" className="card mt-6 space-y-3">
      <p>{s.loadError}</p>
      <Link href={`/${locale}/dashboard/products`} className="btn-outline">{s.retry}</Link>
    </div>
  );
}
