import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import {
  LISTING_COLUMNS,
  MARKETPLACE_LIMITS,
  MEDIA_COLUMNS,
  VARIANT_COLUMNS,
  fillText,
  itemPublic,
  marketSellerErrorText,
  marketSellerText,
  marketText,
  variantPrice,
  type MarketItem,
  type MarketVariant,
  type MediaItem,
} from '@kwetuly/shared';
import { getLocale } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { requireUser } from '@/lib/auth';
import { featureOn } from '@/lib/features';
import { getMySellers, readErrorParam } from '@/lib/my-products';
import { createClient } from '@/lib/supabase/server';
import { MediaField } from '@/components/upload/media-field';
import { SubmitButton } from '@/components/submit-button';
import { ConfirmSubmitButton } from '@/components/confirm-submit-button';
import { deleteItem, removeVariant, setShown } from '../actions';
import { ItemEditorForm, VariantAddForm } from './item-editor';

export async function generateMetadata(): Promise<Metadata> {
  return { title: marketSellerText(await getLocale()).title, robots: { index: false } };
}

// The seller's item editor (slice S13): fields and details table (one form with "Save" and "Send for
// review"), product photos (MediaField product mode: private until Kwetuly approves them, shown to the
// seller through short-lived links), options, show or hide, delete.
export default async function ProductEditorPage({ params, searchParams }: PageProps<'/[lang]/dashboard/products/[id]'>) {
  const locale = await getLocale();
  const s = marketSellerText(locale);
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link href={`/${locale}/dashboard/products`} className="text-sm font-semibold text-forest underline">{s.back}</Link>
      <Suspense fallback={<div aria-busy="true" className="mt-6 h-96 animate-pulse rounded-[5px] bg-line" />}>
        <Editor locale={locale} params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Editor({ locale, params, searchParams }: { locale: Locale; params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = marketSellerText(locale);
  const m = marketText(locale);
  const { id } = await params;
  const user = await requireUser(locale, `/${locale}/dashboard/products/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [status, on, rentalsOn, sellers, itemRes, reviewRes, variantsRes, mediaRes] = await Promise.all([
    searchParams,
    featureOn('marketplace'),
    featureOn('marketplace_rentals'),
    getMySellers(user.id).catch(() => null),
    supabase.from('listings').select(LISTING_COLUMNS).eq('id', id).maybeSingle(),
    supabase.rpc('listing_review', { p_id: id }).maybeSingle<{ review_status: string; review_note: string | null; reviewed_at: string | null }>(),
    supabase.from('listing_variants').select(VARIANT_COLUMNS).eq('listing_id', id).order('sort_order').order('created_at'),
    supabase.from('media').select(MEDIA_COLUMNS).eq('subject_kind', 'listing').eq('subject_id', id).eq('field', 'product').not('state', 'in', '(removed,uploading)').order('sort'),
  ]);
  if (!sellers || itemRes.error || variantsRes.error || mediaRes.error) {
    return (
      <div role="alert" className="card mt-6 space-y-3">
        <p>{s.loadError}</p>
        <Link href={`/${locale}/dashboard/products/${id}`} className="btn-outline">{s.retry}</Link>
      </div>
    );
  }
  const item = itemRes.data as unknown as MarketItem | null;
  // Only the seller's own items (security L4): a shown item of another seller is readable by everyone,
  // and admins read all, but this editor is for the item's own seller.
  const mine = !!item && sellers.some((x) => x.id === (item.guide_id ?? item.provider_id));
  if (!item || !mine || reviewRes.error) return <p className="card mt-6">{s.notFound}</p>;
  const variants = (variantsRes.data ?? []) as unknown as MarketVariant[];
  const photos = (mediaRes.data ?? []) as MediaItem[];
  const error = readErrorParam(status.error);
  const note = reviewRes.data?.review_note;
  const hidden = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="listing_id" value={item.id} />
    </>
  );

  return (
    <div className="mt-2 space-y-6">
      <h1 className="text-3xl font-bold">{item.title}</h1>
      <p className="flex flex-wrap gap-2 text-sm">
        <span className={`rounded-[5px] px-2 py-0.5 ${item.status === 'approved' ? 'bg-mint text-forest' : item.status === 'rejected' ? 'bg-red-50 text-red-800' : 'bg-sand'}`}>{s.status[item.status]}</span>
        <span className="rounded-[5px] bg-surface px-2 py-0.5">{item.is_published ? s.shown : s.hidden}</span>
        {item.is_sample && <span className="rounded-[5px] bg-sand px-2 py-0.5 font-semibold">{m.sample}</span>}
      </p>
      {!on && <p className="card">{s.switchedOff}</p>}
      {(status.saved || status.created) && <p role="status" className="rounded-[5px] bg-mint p-3 font-semibold text-forest">{s.saved}</p>}
      {error && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{marketSellerErrorText(error, locale)}</p>}
      {note && (
        <div className={`card ${item.status === 'rejected' ? 'border-red-200' : ''}`}>
          <p className="text-sm font-semibold text-muted">{s.reviewNote}</p>
          <p className="mt-1 whitespace-pre-line">{note}</p>
        </div>
      )}
      {item.status === 'approved' && <p className="text-sm text-muted">{s.backToReview}</p>}

      <ItemEditorForm item={item} locale={locale} on={on} rentalsOn={rentalsOn} canSubmit={item.status === 'draft' || item.status === 'rejected'} />

      <section className="card space-y-3" aria-labelledby="photos-title">
        <h2 id="photos-title" className="text-lg font-semibold">{s.photosTitle}</h2>
        {item.status === 'approved' && <p className="text-sm text-muted">{s.newPhotoWaits}</p>}
        {on ? (
          <MediaField field="product" subjectKind="listing" subjectId={item.id} initial={photos} locale={locale} supabaseUrl={process.env.NEXT_PUBLIC_SUPABASE_URL!} />
        ) : (
          <p className="text-sm text-muted">{s.mediaErrors.switched_off}</p>
        )}
      </section>

      <section id="variants" className="card scroll-mt-24 space-y-3" aria-labelledby="variants-title">
        <h2 id="variants-title" className="text-lg font-semibold">{s.variantsTitle}</h2>
        <p className="text-sm text-muted">{fillText(s.variantsHint, { max: MARKETPLACE_LIMITS.variantsPerItem })}</p>
        {variants.length === 0 ? (
          <p className="text-sm">{s.noVariants}</p>
        ) : (
          <ul className="divide-y divide-line rounded-[5px] border border-line">
            {variants.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <span className="flex-1">
                  <span className="font-semibold">{v.label}</span>
                  <span className="block text-muted">{[v.options?.size, v.options?.colour, variantPrice(v) || null, v.stock != null ? fillText(m.stock, { n: v.stock }) : null].filter(Boolean).join(' · ')}</span>
                </span>
                <form action={removeVariant}>
                  {hidden}
                  <input type="hidden" name="variant_id" value={v.id} />
                  <SubmitButton className="text-sm font-semibold text-red-700 underline" aria-label={`${s.removeVariant}: ${v.label}`}>{s.removeVariant}</SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        )}
        {on && variants.length < MARKETPLACE_LIMITS.variantsPerItem && <VariantAddForm listingId={item.id} locale={locale} sort={variants.length} />}
      </section>

      <div className="flex flex-wrap items-center gap-4">
        {itemPublic(item) && (
          <Link href={`/${locale}/market/${item.id}`} className="font-semibold text-forest underline">{s.view}</Link>
        )}
        <form action={setShown}>
          {hidden}
          <input type="hidden" name="shown" value={item.is_published ? '0' : '1'} />
          <SubmitButton className="btn-outline" disabled={!item.is_published && !on}>{item.is_published ? s.hide : s.show}</SubmitButton>
        </form>
        <form action={deleteItem}>
          {hidden}
          <ConfirmSubmitButton className="font-semibold text-red-700 underline" confirmText={s.removeConfirm}>{s.remove}</ConfirmSubmitButton>
        </form>
      </div>
    </div>
  );
}
