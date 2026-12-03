import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import {
  BANNED_GOODS_PLACEHOLDER,
  LISTING_COLUMNS,
  MARKETPLACE_LIMITS,
  MEDIA_COLUMNS,
  VARIANT_COLUMNS,
  bannedGoods,
  fillText,
  marketErrorText,
  marketSellerText,
  marketText,
  marketplaceCategories,
  variantPrice,
  type MarketItem,
  type MarketVariant,
  type MediaItem,
} from '@kwetuly/shared';
import { getLocale } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { requireUser } from '@/lib/auth';
import { featureOn } from '@/lib/features';
import { readErrorParam } from '@/lib/my-products';
import { createClient } from '@/lib/supabase/server';
import { MediaField } from '@/components/upload/media-field';
import { SubmitButton } from '@/components/submit-button';
import { ConfirmSubmitButton } from '@/components/confirm-submit-button';
import { addVariant, deleteItem, removeVariant, saveItem, setShown, submitItem } from '../actions';

export async function generateMetadata(): Promise<Metadata> {
  return { title: marketSellerText(await getLocale()).title, robots: { index: false } };
}

// The seller's item editor (slice S13): fields, details table, product photos (MediaField product
// mode: private until Kwetuly approves them), options, banned goods list, "Send for review", show or
// hide, delete. One main action: "Save". Works without JavaScript except the photo field.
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
  await requireUser(locale, `/${locale}/dashboard/products/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [status, on, rentalsOn, itemRes, reviewRes, variantsRes, mediaRes] = await Promise.all([
    searchParams,
    featureOn('marketplace'),
    featureOn('marketplace_rentals'),
    supabase.from('listings').select(LISTING_COLUMNS).eq('id', id).maybeSingle(),
    supabase.rpc('listing_review', { p_id: id }).maybeSingle<{ review_status: string; review_note: string | null; reviewed_at: string | null }>(),
    supabase.from('listing_variants').select(VARIANT_COLUMNS).eq('listing_id', id).order('sort_order').order('created_at'),
    supabase.from('media').select(MEDIA_COLUMNS).eq('subject_kind', 'listing').eq('subject_id', id).eq('field', 'product').not('state', 'in', '(removed,uploading)').order('sort'),
  ]);
  if (itemRes.error || variantsRes.error || mediaRes.error) {
    return (
      <div role="alert" className="card mt-6 space-y-3">
        <p>{s.loadError}</p>
        <Link href={`/${locale}/dashboard/products/${id}`} className="btn-outline">{s.retry}</Link>
      </div>
    );
  }
  const item = itemRes.data as unknown as MarketItem | null;
  // Not the seller's (row level security returns nothing) or gone.
  if (!item || reviewRes.error) return <p className="card mt-6">{s.notFound}</p>;
  const variants = (variantsRes.data ?? []) as unknown as MarketVariant[];
  const photos = (mediaRes.data ?? []) as MediaItem[];
  const rent = item.listing_type === 'rent';
  const error = readErrorParam(status.error);
  const note = reviewRes.data?.review_note;
  const specs = [...(item.specs ?? []), ...Array.from({ length: Math.min(3, MARKETPLACE_LIMITS.specsMax - (item.specs?.length ?? 0)) }, () => ({ key: '', value: '' }))];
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
      {status.submitted && <p role="status" className="rounded-[5px] bg-mint p-3 font-semibold text-forest">{s.submitted}</p>}
      {error && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{marketErrorText(error, locale)}</p>}
      {note && (
        <div className="card">
          <p className="text-sm font-semibold text-muted">{s.reviewNote}</p>
          <p className="mt-1 whitespace-pre-line">{note}</p>
        </div>
      )}
      {item.status === 'approved' && <p className="text-sm text-muted">{s.backToReview}</p>}

      <form action={saveItem} className="card space-y-4">
        {hidden}
        <h2 className="text-lg font-semibold">{s.details}</h2>
        <label className="block">
          <span className="label">{s.fields.title}</span>
          <input className="field" name="title" required minLength={MARKETPLACE_LIMITS.titleMin} maxLength={MARKETPLACE_LIMITS.titleMax} defaultValue={item.title} />
        </label>
        <label className="block">
          <span className="label">{s.fields.description}</span>
          <textarea className="field min-h-32" name="description" maxLength={MARKETPLACE_LIMITS.descriptionMax} defaultValue={item.description ?? ''} />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">{s.fields.category}</span>
            <select className="field" name="category" defaultValue={item.category}>
              {marketplaceCategories.map((c) => <option key={c} value={c}>{m.categories[c]}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="label">{s.fields.type}</span>
            <select className="field" name="listing_type" defaultValue={item.listing_type}>
              <option value="sell">{m.types.sell}</option>
              {(rentalsOn || rent) && <option value="rent">{m.types.rent}</option>}
            </select>
          </label>
          <label className="block">
            <span className="label">{s.fields.condition}</span>
            <select className="field" name="condition" defaultValue={item.condition}>
              <option value="new">{m.conditions.new}</option>
              <option value="used">{m.conditions.used}</option>
            </select>
          </label>
          <label className="block">
            <span className="label">{s.fields.brand}</span>
            <input className="field" name="brand" maxLength={MARKETPLACE_LIMITS.brandMax} defaultValue={item.brand ?? ''} />
          </label>
        </div>
        {!rentalsOn && <p className="text-sm text-muted">{s.rentalsOff}</p>}
        <label className="block">
          <span className="label">{s.fields.conditionNote}</span>
          <textarea className="field min-h-20" name="condition_note" maxLength={MARKETPLACE_LIMITS.conditionNoteMax} defaultValue={item.condition_note ?? ''} />
        </label>
        <label className="block">
          <span className="label">{s.fields.region}</span>
          <input className="field" name="region" maxLength={80} defaultValue={item.region ?? ''} />
        </label>

        <fieldset className="space-y-3">
          <legend className="label">{m.priceLabel}</legend>
          <p className="text-sm text-muted">{s.priceHint}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="label">{s.fields.priceTzs}</span>
              <input className="field" name="price_tzs" inputMode="decimal" defaultValue={item.price_tzs ?? ''} />
            </label>
            <label className="block">
              <span className="label">{s.fields.priceUsd}</span>
              <input className="field" name="price_usd" inputMode="decimal" defaultValue={item.price_usd ?? ''} />
            </label>
            {rent && (
              <>
                <label className="block">
                  <span className="label">{s.fields.pricePerDayTzs}</span>
                  <input className="field" name="price_per_day_tzs" inputMode="decimal" defaultValue={item.price_per_day_tzs ?? ''} />
                </label>
                <label className="block">
                  <span className="label">{s.fields.pricePerDayUsd}</span>
                  <input className="field" name="price_per_day_usd" inputMode="decimal" defaultValue={item.price_per_day_usd ?? ''} />
                </label>
              </>
            )}
          </div>
          <label className="block">
            <span className="label">{s.fields.priceNote}</span>
            <input className="field" name="price_note" maxLength={300} defaultValue={item.price_note ?? ''} />
          </label>
          {rent && (
            <label className="block">
              <span className="label">{s.fields.depositNote}</span>
              <textarea className="field min-h-20" name="deposit_note" maxLength={MARKETPLACE_LIMITS.depositNoteMax} defaultValue={item.deposit_note ?? ''} aria-describedby="deposit-hint" />
              <span id="deposit-hint" className="mt-1 block text-sm text-muted">{s.depositHint}</span>
            </label>
          )}
        </fieldset>

        <label className="block">
          <span className="label">{s.fields.stock}</span>
          <input className="field" name="stock" inputMode="numeric" pattern="[0-9]*" defaultValue={item.stock ?? ''} aria-describedby="stock-hint" />
          <span id="stock-hint" className="mt-1 block text-sm text-muted">{s.stockHint}</span>
        </label>
        <div className="space-y-2">
          <label className="flex items-center gap-2"><input type="checkbox" name="pickup" defaultChecked={item.pickup} className="size-4 accent-forest" /> {s.fields.pickup}</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="delivery" defaultChecked={item.delivery} className="size-4 accent-forest" /> {s.fields.delivery}</label>
          <label className="block">
            <span className="label">{s.fields.deliveryNote}</span>
            <input className="field" name="delivery_note" maxLength={MARKETPLACE_LIMITS.deliveryNoteMax} defaultValue={item.delivery_note ?? ''} />
          </label>
        </div>

        <fieldset>
          <legend className="label">{s.specsTitle}</legend>
          <p className="text-sm text-muted">{fillText(s.specsHint, { max: MARKETPLACE_LIMITS.specsMax })}</p>
          <div className="mt-2 space-y-2">
            {specs.map((spec, i) => (
              <div key={i} className="grid grid-cols-2 gap-2" role="group" aria-label={fillText(s.specRow, { i: i + 1 })}>
                <input className="field" name="spec_key" maxLength={MARKETPLACE_LIMITS.specKeyMax} defaultValue={spec.key} aria-label={`${s.specKey} ${i + 1}`} placeholder={s.specKey} />
                <input className="field" name="spec_value" maxLength={MARKETPLACE_LIMITS.specValueMax} defaultValue={spec.value} aria-label={`${s.specValue} ${i + 1}`} placeholder={s.specValue} />
              </div>
            ))}
          </div>
        </fieldset>
        <SubmitButton className="btn" disabled={!on}>{s.save}</SubmitButton>
      </form>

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
        {on && variants.length < MARKETPLACE_LIMITS.variantsPerItem && (
          <form action={addVariant} className="space-y-3 border-t border-line pt-3">
            {hidden}
            <input type="hidden" name="sort" value={variants.length} />
            <label className="block">
              <span className="label">{s.variantLabel}</span>
              <input className="field" name="label" required maxLength={MARKETPLACE_LIMITS.variantLabelMax} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block"><span className="label">{s.size}</span><input className="field" name="size" maxLength={MARKETPLACE_LIMITS.variantOptionMax} /></label>
              <label className="block"><span className="label">{s.colour}</span><input className="field" name="colour" maxLength={MARKETPLACE_LIMITS.variantOptionMax} /></label>
              <label className="block"><span className="label">{s.variantStock}</span><input className="field" name="stock" inputMode="numeric" pattern="[0-9]*" /></label>
              <label className="block"><span className="label">{s.variantPriceTzs}</span><input className="field" name="price_tzs" inputMode="decimal" /></label>
              <label className="block"><span className="label">{s.variantPriceUsd}</span><input className="field" name="price_usd" inputMode="decimal" /></label>
            </div>
            <SubmitButton className="btn-outline">{s.addVariant}</SubmitButton>
          </form>
        )}
      </section>

      {on && (item.status === 'draft' || item.status === 'rejected') && (
        <form id="submit" action={submitItem} className="card scroll-mt-24 space-y-3">
          {hidden}
          <h2 className="text-lg font-semibold">{s.bannedTitle}</h2>
          {BANNED_GOODS_PLACEHOLDER && <p className="text-sm text-muted">{s.bannedDraft}</p>}
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {bannedGoods.map((g) => <li key={g.id}>{locale === 'sw' ? g.sw : g.en}</li>)}
          </ul>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="banned_ok" required className="mt-1 size-4 accent-forest" /> {s.bannedConfirm}
          </label>
          {status.problem === 'confirm' && <p role="alert" className="text-sm text-red-800">{s.confirmNeeded}</p>}
          {status.problem === 'photo' && <p role="alert" className="text-sm text-red-800">{s.needsPhoto}</p>}
          <p className="text-sm text-muted">{s.submitHint}</p>
          <SubmitButton className="btn-outline">{s.submit}</SubmitButton>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-4">
        {item.status === 'approved' && (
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
