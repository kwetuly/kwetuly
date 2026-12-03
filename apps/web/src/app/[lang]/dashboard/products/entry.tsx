import Link from 'next/link';
import { ShoppingBag } from 'lucide-react';
import { marketSellerText } from '@kwetuly/shared';
import type { Locale } from '@/i18n/config';
import { featureOn } from '@/lib/features';

// The "Your products" line on the guide and business dashboards (slice S13), while feature.marketplace is on.
export async function ProductsEntry({ locale }: { locale: Locale }) {
  if (!(await featureOn('marketplace'))) return null;
  const s = marketSellerText(locale);
  return (
    <Link href={`/${locale}/dashboard/products`} className="card mt-6 flex items-center gap-3 hover:border-leaf">
      <ShoppingBag className="size-5 shrink-0 text-leaf-dark" aria-hidden />
      <span className="min-w-0">
        <span className="block font-bold">{s.title}</span>
        <span className="block text-sm text-muted">{s.menuHint}</span>
      </span>
    </Link>
  );
}
