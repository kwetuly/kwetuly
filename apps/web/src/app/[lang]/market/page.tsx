import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { MARKET_PAGE_SIZE, REGIONS, fillText, marketQuery, marketSorts, marketText, marketplaceCategories, parseMarketFilters, type MarketFilters, type MarketText } from '@kwetuly/shared';
import { getLocale } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { pageMeta } from '@/lib/seo';
import { featureOn } from '@/lib/features';
import { listMarket, type CardWithPhoto } from '@/lib/market';
import { MarketCard } from '@/components/market-card';

export async function generateMetadata({ params }: PageProps<'/[lang]/market'>): Promise<Metadata> {
  const { lang } = await params;
  if (!(await featureOn('marketplace'))) return {};
  const t = marketText(lang);
  return pageMeta({ path: '/market', title: t.title, description: t.intro });
}

// The market (slice S13, design 9.1): every shown item, newest first or by price, 24 a page. Filters are
// plain links and one GET form, so the page works without JavaScript and on slow connections. While
// feature.marketplace is off the page is a real 404 (checked before the Suspense boundary).
export default async function MarketPage({ searchParams }: PageProps<'/[lang]/market'>) {
  if (!(await featureOn('marketplace'))) notFound();
  const locale = await getLocale();
  const t = marketText(locale);
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-3xl font-bold">{t.title}</h1>
      <p className="mt-2 max-w-3xl text-muted">{t.intro}</p>
      <Suspense fallback={<Loading />}>
        <Content locale={locale} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function Loading() {
  return (
    <div aria-busy="true" className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 8 }, (_, i) => <div key={i} className="aspect-[3/4] animate-pulse rounded-[5px] bg-line" />)}
    </div>
  );
}

async function Content({ locale, searchParams }: { locale: Locale; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = marketText(locale);
  const [rentalsOn, params] = await Promise.all([featureOn('marketplace_rentals'), searchParams]);
  const filters = parseMarketFilters(params, REGIONS);
  if (!rentalsOn) filters.type = null;
  let result: { items: CardWithPhoto[]; total: number; pastEnd: boolean } | null = null;
  try {
    result = await listMarket(filters, locale, rentalsOn);
  } catch {
    result = null;
  }
  const base = `/${locale}/market`;
  const filtered = !!(filters.type || filters.condition || filters.category || filters.q || filters.region || filters.min != null || filters.max != null);
  const pages = result ? Math.max(1, Math.ceil(result.total / MARKET_PAGE_SIZE)) : 1;
  const form = <FilterForm t={t} filters={filters} base={base} rentalsOn={rentalsOn} filtered={filtered} />;

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[240px_1fr]">
      {/* Phones: the filters fold away behind "Filters"; wide screens: always open in a side column. */}
      <details className="card h-fit lg:hidden" open={filtered || undefined}>
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
          {t.filtersTitle}
          {filtered && <span className="ml-2 rounded-[5px] bg-mint px-2 py-0.5 text-xs text-forest">{t.filtersActive}</span>}
        </summary>
        <div className="mt-3">{form}</div>
      </details>
      <div className="card hidden h-fit lg:block">{form}</div>

      <div className="min-w-0">
        <nav aria-label={t.categoryLabel} className="-mx-4 overflow-x-auto px-4">
          <ul className="flex gap-2 pb-1">
            <li><CategoryLink href={`${base}${marketQuery(filters, { category: null })}`} active={!filters.category} label={t.allCategories} /></li>
            {marketplaceCategories.map((c) => (
              <li key={c}><CategoryLink href={`${base}${marketQuery(filters, { category: c })}`} active={filters.category === c} label={t.categories[c]} /></li>
            ))}
          </ul>
        </nav>
        {!result ? (
          <div role="alert" className="card mt-4 space-y-3">
            <p>{t.loadError}</p>
            <Link href={`${base}${marketQuery(filters, { page: filters.page })}`} className="btn-outline">{t.retry}</Link>
          </div>
        ) : result.pastEnd ? (
          <div className="card mt-4 space-y-3">
            <p>{t.pastEnd}</p>
            <Link href={`${base}${marketQuery(filters)}`} className="btn-outline">{t.firstPage}</Link>
          </div>
        ) : result.items.length === 0 ? (
          <div className="card mt-4 space-y-3">
            <p>{filtered ? t.emptyFiltered : t.empty}</p>
            {filtered && <Link href={base} className="btn-outline">{t.clear}</Link>}
          </div>
        ) : (
          <>
            <p className="mt-3 text-sm text-muted" role="status">{result.total === 1 ? t.resultsOne : fillText(t.results, { n: result.total })}</p>
            {result.items.some((i) => i.is_sample) && <p className="mt-1 text-sm text-muted">{t.sampleNote}</p>}
            <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {result.items.map((item) => <MarketCard key={item.id} item={item} locale={locale} />)}
            </ul>
            {pages > 1 && <Pager filters={filters} pages={pages} base={base} t={t} />}
          </>
        )}
      </div>
    </div>
  );
}

function FilterForm({ t, filters, base, rentalsOn, filtered }: { t: MarketText; filters: MarketFilters; base: string; rentalsOn: boolean; filtered: boolean }) {
  return (
    <form method="get" action={base} className="space-y-4" aria-label={t.filtersTitle}>
      <h2 className="hidden font-semibold lg:block">{t.filtersTitle}</h2>
      <label className="block">
        <span className="label">{t.searchLabel}</span>
        <input className="field" type="search" name="q" defaultValue={filters.q} maxLength={60} />
      </label>
      <label className="block">
        <span className="label">{t.categoryLabel}</span>
        <select className="field" name="category" defaultValue={filters.category ?? ''}>
          <option value="">{t.allCategories}</option>
          {marketplaceCategories.map((c) => <option key={c} value={c}>{t.categories[c]}</option>)}
        </select>
      </label>
      {rentalsOn && (
        <label className="block">
          <span className="label">{t.typeLabel}</span>
          <select className="field" name="type" defaultValue={filters.type ?? ''}>
            <option value="">{t.typeAll}</option>
            <option value="sell">{t.types.sell}</option>
            <option value="rent">{t.types.rent}</option>
          </select>
        </label>
      )}
      <label className="block">
        <span className="label">{t.conditionLabel}</span>
        <select className="field" name="condition" defaultValue={filters.condition ?? ''}>
          <option value="">{t.conditionAll}</option>
          <option value="new">{t.conditions.new}</option>
          <option value="used">{t.conditions.used}</option>
        </select>
      </label>
      <label className="block">
        <span className="label">{t.regionLabel}</span>
        <select className="field" name="region" defaultValue={filters.region ?? ''}>
          <option value="">{t.regionAll}</option>
          {REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </label>
      <fieldset>
        <legend className="label">{t.priceLabel}</legend>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-xs text-muted">{t.priceMin}</span>
            <input className="field" name="min" inputMode="numeric" pattern="[0-9]*" defaultValue={filters.min ?? ''} />
          </label>
          <label className="block">
            <span className="text-xs text-muted">{t.priceMax}</span>
            <input className="field" name="max" inputMode="numeric" pattern="[0-9]*" defaultValue={filters.max ?? ''} />
          </label>
        </div>
        <label className="mt-2 block">
          <span className="text-xs text-muted">{t.currencyLabel}</span>
          <select className="field" name="currency" defaultValue={filters.currency}>
            <option value="tzs">TZS</option>
            <option value="usd">USD</option>
          </select>
        </label>
      </fieldset>
      <label className="block">
        <span className="label">{t.sortLabel}</span>
        <select className="field" name="sort" defaultValue={filters.sort}>
          {marketSorts.map((s) => <option key={s} value={s}>{t.sorts[s]}</option>)}
        </select>
      </label>
      <button type="submit" className="btn w-full">{t.apply}</button>
      {filtered && <Link href={base} className="block text-center text-sm font-semibold text-forest underline">{t.clear}</Link>}
    </form>
  );
}

function CategoryLink({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-[5px] border px-3 text-sm font-semibold ${active ? 'border-leaf bg-mint text-forest' : 'border-line bg-white hover:bg-mint'}`}
    >
      {label}
    </Link>
  );
}

function Pager({ filters, pages, base, t }: { filters: MarketFilters; pages: number; base: string; t: MarketText }) {
  return (
    <nav aria-label={fillText(t.page, { i: filters.page })} className="mt-6 flex flex-wrap items-center justify-between gap-3">
      {filters.page > 1 ? <Link href={`${base}${marketQuery(filters, { page: filters.page - 1 })}`} className="btn-outline">{t.previous}</Link> : <span />}
      <span className="text-sm text-muted">{fillText(t.page, { i: filters.page })} / {pages}</span>
      {filters.page < pages ? <Link href={`${base}${marketQuery(filters, { page: filters.page + 1 })}`} className="btn-outline">{t.next}</Link> : <span />}
    </nav>
  );
}
