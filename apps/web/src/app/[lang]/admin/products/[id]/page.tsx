import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import {
  BANNED_GOODS_PLACEHOLDER,
  LISTING_COLUMNS,
  MEDIA_COLUMNS,
  VARIANT_COLUMNS,
  bannedGoods,
  fillText,
  itemDayPrice,
  itemPrice,
  marketAdminText as a,
  marketErrorText,
  marketText,
  mediaPublicUrl,
  seenUpdatedAt,
  variantPrice,
  type MarketItem,
  type MarketVariant,
  type MediaItem,
} from '@kwetuly/shared';
import { getLocale } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { requireAdmin } from '@/lib/auth';
import { readErrorParam } from '@/lib/my-products';
import { createClient } from '@/lib/supabase/server';
import { SubmitButton } from '@/components/submit-button';
import { ConfirmSubmitButton } from '@/components/confirm-submit-button';
import { AdminMenu } from '../../admin-menu';
import { publishPhotos, reviewItem, takeDown } from '../actions';

export const metadata: Metadata = { title: 'Admin: review product', robots: { index: false } };

export default async function AdminProductPage({ params, searchParams }: PageProps<'/[lang]/admin/products/[id]'>) {
  const locale = await getLocale();
  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[1fr_260px]">
      <div>
        <Link href={`/${locale}/admin/products`} className="text-sm font-semibold text-forest underline">{a.back}</Link>
        <Suspense fallback={<div aria-busy="true" className="mt-6 h-96 animate-pulse rounded-[5px] bg-surface" />}>
          <Review locale={locale} params={params} searchParams={searchParams} />
        </Suspense>
      </div>
      <aside className="hidden lg:block">
        <AdminMenu locale={locale} current={`/${locale}/admin/products`} />
      </aside>
    </div>
  );
}

async function Review({ locale, params, searchParams }: { locale: Locale; params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin(locale);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const status = await searchParams;
  const m = marketText('en');
  const supabase = await createClient();
  const [itemRes, queueRes, variantsRes, mediaRes, reviewRes] = await Promise.all([
    supabase.from('listings').select(LISTING_COLUMNS).eq('id', id).maybeSingle(),
    supabase.rpc('admin_listing_queue', { p_limit: 1, p_listing: id }),
    supabase.from('listing_variants').select(VARIANT_COLUMNS).eq('listing_id', id).order('sort_order'),
    supabase.from('media').select(MEDIA_COLUMNS).eq('subject_kind', 'listing').eq('subject_id', id).eq('field', 'product').in('state', ['pending', 'checked']).order('sort'),
    supabase.rpc('listing_review', { p_id: id }).maybeSingle<{ review_note: string | null }>(),
  ]);
  if (itemRes.error || queueRes.error || variantsRes.error || mediaRes.error) return <p role="alert" className="card mt-6 text-red-800">{a.loadError}</p>;
  const item = itemRes.data as unknown as MarketItem | null;
  if (!item) notFound();
  // Exactly the string the database returned (never through a JavaScript Date).
  const queued = ((queueRes.data ?? []) as { seen_updated_at: unknown }[])[0];
  const seen = queued ? seenUpdatedAt(queued.seen_updated_at) : null;
  const variants = (variantsRes.data ?? []) as unknown as MarketVariant[];
  const media = (mediaRes.data ?? []) as MediaItem[];
  const pending = media.filter((p) => p.state === 'pending');
  const checked = media.filter((p) => p.state === 'checked');
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const signed = pending.length
    ? await supabase.storage.from('media-pending').createSignedUrls(pending.map((p) => p.thumb_path ?? p.path), 600)
    : { data: [] as { signedUrl: string | null }[] };
  const seller = item.guide_id
    ? await supabase.from('guides').select('slug, display_name').eq('id', item.guide_id).maybeSingle<{ slug: string; display_name: string }>()
    : await supabase.from('providers').select('id, business_name').eq('id', item.provider_id!).maybeSingle<{ id: string; business_name: string }>();
  const sellerData = seller.data as { slug?: string; display_name?: string; id?: string; business_name?: string } | null;
  const sellerLink = sellerData ? (sellerData.slug ? { href: `/${locale}/guides/${sellerData.slug}`, name: sellerData.display_name! } : { href: `/${locale}/businesses/${sellerData.id}`, name: sellerData.business_name! }) : null;
  const error = readErrorParam(status.error);
  const reportId = typeof status.report === 'string' && /^[0-9a-f-]{36}$/i.test(status.report) ? status.report : '';
  const hidden = (
    <>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="listing_id" value={item.id} />
    </>
  );

  return (
    <div className="mt-4 space-y-6">
      <h1 className="text-3xl font-bold">{item.title}</h1>
      <p className="flex flex-wrap gap-2 text-sm">
        <span className="rounded-[5px] bg-sand px-2 py-0.5">{item.status}</span>
        <span className="rounded-[5px] bg-surface px-2 py-0.5">{item.is_published ? 'shown by seller' : 'hidden by seller'}</span>
        {item.is_sample && <span className="rounded-[5px] bg-sand px-2 py-0.5 font-semibold">{a.sample}</span>}
      </p>
      {error && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{marketErrorText(error, 'en', 'admin')}</p>}
      {typeof status.publish_failed === 'string' && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{fillText(a.publishFailed, { n: status.publish_failed })}</p>}
      {status.done === 'published' && <p role="status" className="rounded-[5px] bg-mint p-3 text-sm font-semibold text-forest">{fillText(a.done.published, { n: String(status.n ?? '0') })}</p>}
      {status.problem === 'banned' && <p role="alert" className="rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{a.bannedConfirmNeeded}</p>}

      <dl className="card grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-semibold text-muted">{a.seller}</dt><dd>{sellerLink ? <Link href={sellerLink.href} className="text-forest underline">{sellerLink.name}</Link> : '-'}</dd></div>
        <div><dt className="font-semibold text-muted">Category, type, condition</dt><dd>{m.categories[item.category]} · {m.types[item.listing_type]} · {m.conditions[item.condition]}</dd></div>
        <div><dt className="font-semibold text-muted">Price</dt><dd>{itemPrice(item) || 'ask'}{item.listing_type === 'rent' ? ` · per day ${itemDayPrice(item) || 'ask'}` : ''}</dd></div>
        <div><dt className="font-semibold text-muted">Stock</dt><dd>{item.stock ?? 'ask the seller'}</dd></div>
        {item.brand && <div><dt className="font-semibold text-muted">Brand</dt><dd>{item.brand}</dd></div>}
        {item.deposit_note && <div><dt className="font-semibold text-muted">Deposit note</dt><dd>{item.deposit_note}</dd></div>}
        {item.condition_note && <div className="sm:col-span-2"><dt className="font-semibold text-muted">Condition note</dt><dd className="whitespace-pre-line">{item.condition_note}</dd></div>}
        {item.description && <div className="sm:col-span-2"><dt className="font-semibold text-muted">Description</dt><dd className="whitespace-pre-line">{item.description}</dd></div>}
        {(item.specs?.length ?? 0) > 0 && <div className="sm:col-span-2"><dt className="font-semibold text-muted">Details</dt><dd>{item.specs!.map((s) => `${s.key}: ${s.value}`).join(' · ')}</dd></div>}
        {variants.length > 0 && <div className="sm:col-span-2"><dt className="font-semibold text-muted">Options</dt><dd>{variants.map((v) => [v.label, variantPrice(v)].filter(Boolean).join(' ')).join(' · ')}</dd></div>}
        {reviewRes.data?.review_note && <div className="sm:col-span-2"><dt className="font-semibold text-muted">Last review note</dt><dd>{reviewRes.data.review_note}</dd></div>}
      </dl>

      {checked.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold">{a.checkedPhotos}</h2>
          <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
            {checked.map((p, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <li key={p.id}><img src={mediaPublicUrl(base, p.thumb_path ?? p.path)} alt={`Checked photo ${i + 1}`} className="aspect-square w-full rounded-[5px] object-cover" /></li>
            ))}
          </ul>
        </section>
      )}

      {seen ? (
        <form action={reviewItem} className="card space-y-4">
          {hidden}
          <input type="hidden" name="seen_updated_at" value={seen} />
          <fieldset>
            <legend className="text-lg font-semibold">{a.photosTitle}</legend>
            {pending.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{a.noPhotos}</p>
            ) : (
              <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {pending.map((p, i) => {
                  const url = signed.data?.[i]?.signedUrl;
                  return (
                    <li key={p.id}>
                      <label className="block space-y-1">
                        {url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={url} alt={`Pending photo ${i + 1}`} className="aspect-square w-full rounded-[5px] object-cover" style={{ backgroundColor: p.placeholder ?? '#eeece7' }} />
                        ) : (
                          <span className="block aspect-square w-full rounded-[5px] bg-line" />
                        )}
                        <span className="flex items-center gap-2 text-sm">
                          <input type="checkbox" name="media_id" value={p.id} defaultChecked className="size-4 accent-forest" />
                          {fillText(a.photoApprove, { i: i + 1 })}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-lg font-semibold">{a.bannedTitle}</legend>
            {BANNED_GOODS_PLACEHOLDER && <p className="text-sm text-muted">{a.bannedDraft}</p>}
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {bannedGoods.map((g) => <li key={g.id}>{g.en}</li>)}
            </ul>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="banned_checked" className="size-4 accent-forest" /> {a.bannedChecked}
            </label>
          </fieldset>
          <label className="block">
            <span className="label">{a.note}</span>
            <textarea className="field min-h-24" name="note" maxLength={500} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="take_down_photos" className="size-4 accent-forest" /> {a.takeDownPhotos} (reject only)
          </label>
          <div className="flex flex-wrap gap-3">
            <SubmitButton className="btn" name="decision" value="approved">{a.approve}</SubmitButton>
            <SubmitButton className="btn-outline" name="decision" value="rejected">{a.reject}</SubmitButton>
          </div>
        </form>
      ) : (
        <p className="card text-sm text-muted">Not in the review queue (no pending item or photos).</p>
      )}

      {item.status === 'approved' && pending.length > 0 && (
        <form action={publishPhotos} className="card space-y-2">
          {hidden}
          <p className="text-sm text-muted">{a.publishHint}</p>
          <SubmitButton className="btn-outline">{a.publishRetry}</SubmitButton>
        </form>
      )}

      {item.status === 'approved' && item.is_published && (
        <form action={takeDown} className="card space-y-2">
          {hidden}
          {reportId && <input type="hidden" name="report_id" value={reportId} />}
          <ConfirmSubmitButton className="btn-outline" confirmText={a.takeDownConfirm}>{a.takeDown}</ConfirmSubmitButton>
        </form>
      )}
    </div>
  );
}
