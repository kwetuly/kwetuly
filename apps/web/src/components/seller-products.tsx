import { marketText } from '@kwetuly/shared';
import { listSellerItems, type CardWithPhoto } from '@/lib/market';
import { MarketCard } from './market-card';
import { PhotoCredits } from './sample-offer';
import type { Locale } from '@/i18n/config';

/** The seller's shown items (or [] when the read fails, so the page still renders). */
export async function sellerItems(kind: 'guide' | 'provider', id: string, locale: string, rentalsOn: boolean): Promise<CardWithPhoto[] | null> {
  try {
    return await listSellerItems(kind, id, locale, rentalsOn);
  } catch {
    return null;
  }
}

// The Products tab on guide and business pages (slice S13): only this seller's items, in the seller's
// own order. Empty: the section (and its tab) is left out by the page. Read error: a short note.
export function SellerProducts({ items, locale }: { items: CardWithPhoto[] | null; locale: Locale }) {
  const t = marketText(locale);
  if (items && items.length === 0) return null;
  return (
    <section id="products" className="mt-8 scroll-mt-32" aria-labelledby="products-title">
      <h2 id="products-title" className="text-lg font-semibold">{t.productsTitle}</h2>
      {!items ? (
        <p role="alert" className="mt-2 rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{t.loadError}</p>
      ) : (
        <>
          {items.some((i) => i.is_sample) && <p className="mt-1 text-sm text-muted">{t.sampleNote}</p>}
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {items.map((item) => (
              <MarketCard key={item.id} item={item} locale={locale} showSeller={false} />
            ))}
          </ul>
          <PhotoCredits urls={items.filter((i) => i.is_sample && i.photo && !i.photo.id).map((i) => i.photo!.url)} locale={locale} />
        </>
      )}
    </section>
  );
}
