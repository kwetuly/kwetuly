'use server';

// The seller's item tools (slice S13). Everything runs with the seller's own session: the item and
// variant guards (20261203020100) decide what is allowed (own item, approved seller, switches, limits,
// back to review after a key change). Writes never chain .select() without columns, and never set
// status beyond 'draft' or 'pending' (only admin_review_listing approves or rejects).
import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { MARKETPLACE_LIMITS, cleanSpecs, isMarketplaceCategory, listingConditions, listingTrim, type ListingCondition } from '@kwetuly/shared';
import { defaultLocale, hasLocale, type Locale } from '@/i18n/config';
import { getCurrentUser } from '@/lib/auth';
import { MARKET_CACHE_TAG } from '@/lib/market';
import { errorParam } from '@/lib/my-products';
import { createClient } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function start(formData: FormData): Promise<{ locale: Locale; id: string | null; back: string }> {
  const value = String(formData.get('locale') ?? '');
  const locale = hasLocale(value) ? value : defaultLocale;
  const raw = String(formData.get('listing_id') ?? '');
  const id = UUID.test(raw) ? raw : null;
  const back = id ? `/${locale}/dashboard/products/${id}` : `/${locale}/dashboard/products`;
  if (!(await getCurrentUser())) redirect(`/${locale}/login?next=${encodeURIComponent(back)}`);
  return { locale, id, back };
}

const text = (formData: FormData, key: string, max: number) => {
  const v = listingTrim(String(formData.get(key) ?? ''));
  return v ? v.slice(0, max) : null;
};
/** A whole amount, or null when empty. NaN when not a number (refused). */
const amount = (formData: FormData, key: string): number | null => {
  const v = String(formData.get(key) ?? '').replace(/[\s,]/g, '');
  if (!v) return null;
  return /^\d{1,12}(\.\d{1,2})?$/.test(v) ? Number(v) : Number.NaN;
};
const done = () => updateTag(MARKET_CACHE_TAG);

/** "Add an item": a draft with a name and a category, then the editor. */
export async function createItem(formData: FormData) {
  const { locale, back } = await start(formData);
  const [kind, sellerId] = String(formData.get('seller') ?? '').split(':');
  const title = text(formData, 'title', MARKETPLACE_LIMITS.titleMax);
  const category = String(formData.get('category') ?? '');
  const type = formData.get('listing_type') === 'rent' ? 'rent' : 'sell';
  if ((kind !== 'guide' && kind !== 'provider') || !UUID.test(sellerId ?? '') || !title || !isMarketplaceCategory(category)) redirect(`${back}?error=marketplace:text_length`);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('listings')
    .insert({ [kind === 'guide' ? 'guide_id' : 'provider_id']: sellerId, title, category, listing_type: type, status: 'draft', is_published: false })
    .select('id')
    .single<{ id: string }>();
  if (error || !data) redirect(`${back}?error=${errorParam(error?.message)}`);
  redirect(`/${locale}/dashboard/products/${data.id}?created=1`);
}

/** Saves the item's fields and its details table. */
export async function saveItem(formData: FormData) {
  const { id, back } = await start(formData);
  if (!id) redirect(back);
  const category = String(formData.get('category') ?? '');
  const condition = String(formData.get('condition') ?? '');
  const type = formData.get('listing_type') === 'rent' ? 'rent' : 'sell';
  const title = text(formData, 'title', 200);
  const keys = formData.getAll('spec_key').map(String);
  const values = formData.getAll('spec_value').map(String);
  const specs = cleanSpecs(keys.map((key, i) => ({ key, value: values[i] ?? '' })));
  const prices = {
    price_tzs: amount(formData, 'price_tzs'),
    price_usd: amount(formData, 'price_usd'),
    price_per_day_tzs: type === 'rent' ? amount(formData, 'price_per_day_tzs') : null,
    price_per_day_usd: type === 'rent' ? amount(formData, 'price_per_day_usd') : null,
  };
  const stockRaw = String(formData.get('stock') ?? '').trim();
  const stock = stockRaw === '' ? null : /^\d{1,6}$/.test(stockRaw) ? Number(stockRaw) : Number.NaN;
  if (!title || !isMarketplaceCategory(category) || !listingConditions.includes(condition as ListingCondition) || !specs
      || Object.values(prices).some((p) => Number.isNaN(p)) || Number.isNaN(stock)) {
    redirect(`${back}?error=marketplace:text_length`);
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from('listings')
    .update({
      title,
      description: text(formData, 'description', MARKETPLACE_LIMITS.descriptionMax + 1),
      category,
      listing_type: type,
      condition,
      condition_note: text(formData, 'condition_note', MARKETPLACE_LIMITS.conditionNoteMax),
      brand: text(formData, 'brand', MARKETPLACE_LIMITS.brandMax),
      region: text(formData, 'region', 80),
      specs,
      stock,
      ...prices,
      price_note: text(formData, 'price_note', 300),
      deposit_note: type === 'rent' ? text(formData, 'deposit_note', MARKETPLACE_LIMITS.depositNoteMax) : null,
      pickup: formData.get('pickup') === 'on',
      delivery: formData.get('delivery') === 'on',
      delivery_note: text(formData, 'delivery_note', MARKETPLACE_LIMITS.deliveryNoteMax),
    })
    .eq('id', id);
  if (error) redirect(`${back}?error=${errorParam(error.message)}`);
  done();
  redirect(`${back}?saved=1`);
}

/** "Send for review": the seller confirmed the banned goods list, and the item has a photo. */
export async function submitItem(formData: FormData) {
  const { id, back } = await start(formData);
  if (!id) redirect(back);
  if (formData.get('banned_ok') !== 'on') redirect(`${back}?problem=confirm#submit`);
  const supabase = await createClient();
  const { count } = await supabase
    .from('media')
    .select('id', { count: 'exact', head: true })
    .eq('subject_kind', 'listing')
    .eq('subject_id', id)
    .eq('field', 'product')
    .in('state', ['pending', 'checked', 'live']);
  if (!count) redirect(`${back}?problem=photo#submit`);
  const { error } = await supabase.from('listings').update({ status: 'pending' }).eq('id', id);
  if (error) redirect(`${back}?error=${errorParam(error.message)}#submit`);
  done();
  redirect(`${back}?submitted=1`);
}

/** Show or hide the item in the market (hiding works even while the market is switched off). */
export async function setShown(formData: FormData) {
  const { id, back } = await start(formData);
  if (!id) redirect(back);
  const supabase = await createClient();
  const { error } = await supabase.from('listings').update({ is_published: formData.get('shown') === '1' }).eq('id', id);
  if (error) redirect(`${back}?error=${errorParam(error.message)}`);
  done();
  redirect(`${back}?saved=1`);
}

/** Deletes the item. Its photos' files are swept by the hourly media sweep (rows go with the item). */
export async function deleteItem(formData: FormData) {
  const { locale, id, back } = await start(formData);
  if (!id) redirect(back);
  const supabase = await createClient();
  // Files first, while the rows still say where they are; if this fails the sweep deletes them.
  const { data: photos } = await supabase.from('media').select('id').eq('subject_kind', 'listing').eq('subject_id', id).not('state', 'in', '(removed)');
  for (const p of (photos ?? []) as { id: string }[]) {
    const { data } = await supabase.rpc('remove_my_media', { p_id: p.id }).single<{ bucket: string; staging: string; paths: string[] }>();
    if (data?.paths?.length) {
      for (const bucket of new Set([data.bucket, data.staging].filter(Boolean))) await supabase.storage.from(bucket).remove(data.paths).catch(() => undefined);
    }
  }
  const { error } = await supabase.from('listings').delete().eq('id', id);
  if (error) redirect(`${back}?error=${errorParam(error.message)}`);
  done();
  redirect(`/${locale}/dashboard/products?deleted=1`);
}

/** Adds an option (size, colour, own stock and price). */
export async function addVariant(formData: FormData) {
  const { id, back } = await start(formData);
  if (!id) redirect(back);
  const label = text(formData, 'label', MARKETPLACE_LIMITS.variantLabelMax);
  const size = text(formData, 'size', MARKETPLACE_LIMITS.variantOptionMax);
  const colour = text(formData, 'colour', MARKETPLACE_LIMITS.variantOptionMax);
  const priceTzs = amount(formData, 'price_tzs');
  const priceUsd = amount(formData, 'price_usd');
  const stockRaw = String(formData.get('stock') ?? '').trim();
  const stock = stockRaw === '' ? null : /^\d{1,6}$/.test(stockRaw) ? Number(stockRaw) : Number.NaN;
  if (!label || Number.isNaN(priceTzs) || Number.isNaN(priceUsd) || Number.isNaN(stock)) redirect(`${back}?error=marketplace:text_length#variants`);
  const supabase = await createClient();
  const sort = Number(formData.get('sort') ?? 0);
  const { error } = await supabase.from('listing_variants').insert({
    listing_id: id,
    label,
    options: { ...(size ? { size } : {}), ...(colour ? { colour } : {}) },
    stock,
    price_tzs: priceTzs,
    price_usd: priceUsd,
    sort_order: Number.isInteger(sort) && sort >= 0 && sort <= 1000 ? sort : 0,
  });
  if (error) redirect(`${back}?error=${errorParam(error.message)}#variants`);
  done();
  redirect(`${back}?saved=1#variants`);
}

export async function removeVariant(formData: FormData) {
  const { id, back } = await start(formData);
  const variantId = String(formData.get('variant_id') ?? '');
  if (!id || !UUID.test(variantId)) redirect(back);
  const supabase = await createClient();
  const { error } = await supabase.from('listing_variants').delete().eq('id', variantId).eq('listing_id', id);
  if (error) redirect(`${back}?error=${errorParam(error.message)}#variants`);
  done();
  redirect(`${back}?saved=1#variants`);
}
