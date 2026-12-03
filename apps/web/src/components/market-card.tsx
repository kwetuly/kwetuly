import Image from 'next/image';
import Link from 'next/link';
import { fillText, itemDayPrice, itemPrice, marketText, photoAspect } from '@kwetuly/shared';
import type { CardWithPhoto } from '@/lib/market';

// A light item card (slice S13): main photo thumbnail in a fixed 4:3 box (coloured before it loads),
// name, the seller's own price, condition, and the seller's name. Sample items keep their label.
export function MarketCard({ item, locale, showSeller = true }: { item: CardWithPhoto; locale: string; showSeller?: boolean }) {
  const t = marketText(locale);
  const price = item.listing_type === 'rent' ? itemDayPrice(item) : itemPrice(item);
  const priceLine = price ? (item.listing_type === 'rent' ? fillText(t.perDay, { price }) : price) : t.askPrice;
  return (
    <li className="h-full">
      <Link
        href={`/${locale}/market/${item.id}`}
        className="flex h-full flex-col overflow-hidden rounded-[5px] border border-line bg-white hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-forest"
      >
        <div className="relative aspect-[4/3] w-full" style={{ backgroundColor: item.photo?.placeholder ?? '#eeece7' }}>
          {item.photo ? (
            <Image
              src={item.photo.thumbUrl}
              alt=""
              width={item.photo.width ?? 400}
              height={item.photo.height ?? 300}
              sizes="(max-width: 640px) 50vw, 260px"
              unoptimized={!!item.photo.id}
              className="size-full object-cover"
              style={{ aspectRatio: String(photoAspect(item.photo.width, item.photo.height)) }}
            />
          ) : (
            <span className="flex size-full items-center justify-center text-sm text-muted">{t.noPhoto}</span>
          )}
          {item.is_sample && <span className="absolute left-2 top-2 rounded-[5px] bg-sand px-2 py-0.5 text-xs font-semibold text-charcoal">{t.sample}</span>}
        </div>
        <div className="flex flex-1 flex-col gap-1 p-3">
          <h3 className="line-clamp-2 font-semibold leading-snug">{item.title}</h3>
          <p className="text-sm font-semibold text-forest">{priceLine}</p>
          <p className="flex flex-wrap gap-1 text-xs">
            <span className="rounded-[5px] bg-surface px-2 py-0.5">{t.conditions[item.condition]}</span>
            {item.listing_type === 'rent' && <span className="rounded-[5px] bg-gold/30 px-2 py-0.5">{t.types.rent}</span>}
          </p>
          {showSeller && item.seller && <p className="mt-auto pt-1 text-xs text-muted">{item.seller.name}</p>}
        </div>
      </Link>
    </li>
  );
}
