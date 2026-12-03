'use server';

// The seller's item tools (slice S13). Everything runs with the seller's own session: the item and
// variant guards (20261203020100) decide what is allowed (own item, approved seller, switches, limits,
// back to review after a key change). Writes never chain .select() without columns, and never set
// status beyond 'draft' or 'pending' (only admin_review_listing approves or rejects). The editor and the
// option form use useActionState, so a mistake keeps what the seller typed; each input mistake has its
// own code (SellerInputError) and text.
import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  MARKETPLACE_LIMITS,
  PRODUCT_PHOTO_STATES,
  REGIONS,
  cleanSpecs,
  isMarketplaceCategory,
  listingConditions,
  listingTrim,
  parseAmount,
  parseStock,
  specRowsProblem,
  type ListingCondition,
  type SellerInputError,
} from '@kwetuly/shared';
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

const str = (formData: FormData, key: string) => String(formData.get(key) ?? '');
const text = (formData: FormData, key: string, max: number) => {
  const v = listingTrim(str(formData, key));
  return v ? v.slice(0, max) : null;
};
const done = () => updateTag(MARKET_CACHE_TAG);

/** "Add an item": a draft with a name, a category and the seller's base region, then the editor. */
export async function createItem(formData: FormData) {
  const { locale, back } = await start(formData);
  const [kind, sellerId] = str(formData, 'seller').split(':');
  const title = text(formData, 'title', MARKETPLACE_LIMITS.titleMax + 1);
  const category = str(formData, 'category');
  const type = formData.get('listing_type') === 'rent' ? 'rent' : 'sell';
  if ((kind !== 'guide' && kind !== 'provider') || !UUID.test(sellerId ?? '')) redirect(`${back}?error=marketplace:not_yours`);
  if (!title || [...title].length < MARKETPLACE_LIMITS.titleMin || [...title].length > MARKETPLACE_LIMITS.titleMax) redirect(`${back}?error=input:title`);
  if (!isMarketplaceCategory(category)) redirect(`${back}?error=input:category`);
  const supabase = await createClient();
  const { data: seller } = await supabase
    .from(kind === 'guide' ? 'guides' : 'providers')
    .select('base_region')
    .eq('id', sellerId)
    .maybeSingle<{ base_region: string | null }>();
  const region = seller?.base_region && (REGIONS as readonly string[]).includes(seller.base_region) ? seller.base_region : null;
  const { data, error } = await supabase
    .from('listings')
    .insert({ [kind === 'guide' ? 'guide_id' : 'provider_id']: sellerId, title, category, region, listing_type: type, status: 'draft', is_published: false })
    .select('id')
    .single<{ id: string }>();
  if (error || !data) redirect(`${back}?error=${errorParam(error?.message)}`);
  done();
  redirect(`/${locale}/dashboard/products/${data.id}?created=1`);
}

export type EditorState = {
  status: 'idle' | 'saved' | 'submitted' | 'error';
  /** 'input:<SellerInputError>', 'marketplace:<code>', 'media:<code>', 'submit:confirm' or 'submit:photo'. */
  error: string | null;
  values: Record<string, string>;
  specs: { key: string; value: string }[];
};

/** "Save", or "Send for review" (which saves first, then sends: QA M10). */
export async function saveItemState(_prev: EditorState, formData: FormData): Promise<EditorState> {
  const { id } = await start(formData);
  const keys = formData.getAll('spec_key').map(String);
  const vals = formData.getAll('spec_value').map(String);
  const rows = keys.map((key, i) => ({ key, value: vals[i] ?? '' }));
  const values: Record<string, string> = {};
  for (const k of ['title', 'description', 'category', 'listing_type', 'condition', 'condition_note', 'brand', 'region', 'price_tzs', 'price_usd', 'price_per_day_tzs', 'price_per_day_usd', 'price_note', 'deposit_note', 'stock', 'delivery_note']) values[k] = str(formData, k);
  values.pickup = formData.get('pickup') === 'on' ? 'on' : '';
  values.delivery = formData.get('delivery') === 'on' ? 'on' : '';
  values.banned_ok = formData.get('banned_ok') === 'on' ? 'on' : '';
  const keep = (error: string, status: EditorState['status'] = 'error'): EditorState => ({ status, error, values, specs: rows });
  if (!id) return keep('marketplace:not_found');

  const type = values.listing_type === 'rent' ? 'rent' : 'sell';
  const title = listingTrim(values.title);
  const prices = {
    price_tzs: parseAmount(values.price_tzs),
    price_usd: parseAmount(values.price_usd),
    price_per_day_tzs: type === 'rent' ? parseAmount(values.price_per_day_tzs) : null,
    price_per_day_usd: type === 'rent' ? parseAmount(values.price_per_day_usd) : null,
  };
  const stock = parseStock(values.stock);
  const specs = specRowsProblem(rows) ? null : cleanSpecs(rows);
  const problem: SellerInputError | null =
    [...title].length < MARKETPLACE_LIMITS.titleMin || [...title].length > MARKETPLACE_LIMITS.titleMax ? 'title'
    : !isMarketplaceCategory(values.category) ? 'category'
    : !listingConditions.includes(values.condition as ListingCondition) ? 'condition'
    : Object.values(prices).some((p) => Number.isNaN(p)) ? 'price'
    : Number.isNaN(stock) ? 'stock'
    : !specs ? 'spec_row'
    : null;
  if (problem) return keep(`input:${problem}`);
  // A region from the list, or none; any other value is the seller's older free text, kept as it is
  // (left out of the update, so it does not change and does not send the item back to review).
  const region = values.region === '' ? null : (REGIONS as readonly string[]).includes(values.region) ? values.region : undefined;

  const supabase = await createClient();
  const { error } = await supabase
    .from('listings')
    .update({
      title,
      description: text(formData, 'description', MARKETPLACE_LIMITS.descriptionMax + 1),
      category: values.category,
      listing_type: type,
      condition: values.condition,
      condition_note: text(formData, 'condition_note', MARKETPLACE_LIMITS.conditionNoteMax),
      brand: text(formData, 'brand', MARKETPLACE_LIMITS.brandMax),
      ...(region === undefined ? {} : { region }),
      specs,
      stock,
      ...prices,
      price_note: text(formData, 'price_note', 300),
      deposit_note: type === 'rent' ? text(formData, 'deposit_note', MARKETPLACE_LIMITS.depositNoteMax) : null,
      pickup: values.pickup === 'on',
      delivery: values.delivery === 'on',
      delivery_note: text(formData, 'delivery_note', MARKETPLACE_LIMITS.deliveryNoteMax),
    })
    .eq('id', id);
  if (error) return keep(errorParam(error.message));
  done();

  if (formData.get('intent') !== 'submit') return { status: 'saved', error: null, values, specs: rows };
  // "Send for review": the seller confirmed the banned goods list, and the item has a photo.
  if (values.banned_ok !== 'on') return keep('submit:confirm', 'saved');
  const { count } = await supabase
    .from('media')
    .select('id', { count: 'exact', head: true })
    .eq('subject_kind', 'listing')
    .eq('subject_id', id)
    .eq('field', 'product')
    .in('state', [...PRODUCT_PHOTO_STATES]);
  if (!count) return keep('submit:photo', 'saved');
  const { error: sendError } = await supabase.from('listings').update({ status: 'pending' }).eq('id', id);
  if (sendError) return keep(errorParam(sendError.message), 'saved');
  done();
  return { status: 'submitted', error: null, values, specs: rows };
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

/** Deletes the item and its photo files (if a file delete fails the hourly media sweep removes it). */
export async function deleteItem(formData: FormData) {
  const { locale, id, back } = await start(formData);
  if (!id) redirect(back);
  const supabase = await createClient();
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

export type VariantState = { status: 'idle' | 'added' | 'error'; error: string | null; values: Record<string, string> };

/** Adds an option (size, colour, own stock and price). */
export async function addVariantState(_prev: VariantState, formData: FormData): Promise<VariantState> {
  const { id } = await start(formData);
  const values: Record<string, string> = {};
  for (const k of ['label', 'size', 'colour', 'stock', 'price_tzs', 'price_usd']) values[k] = str(formData, k);
  const keep = (error: string): VariantState => ({ status: 'error', error, values });
  if (!id) return keep('marketplace:not_found');
  const label = listingTrim(values.label);
  const size = listingTrim(values.size);
  const colour = listingTrim(values.colour);
  const priceTzs = parseAmount(values.price_tzs);
  const priceUsd = parseAmount(values.price_usd);
  const stock = parseStock(values.stock);
  if (!label || [...label].length > MARKETPLACE_LIMITS.variantLabelMax || [...size].length > MARKETPLACE_LIMITS.variantOptionMax || [...colour].length > MARKETPLACE_LIMITS.variantOptionMax) return keep('input:variant_label');
  if (Number.isNaN(priceTzs) || Number.isNaN(priceUsd) || Number.isNaN(stock)) return keep('input:variant_number');
  const sort = Number(formData.get('sort') ?? 0);
  const supabase = await createClient();
  const { error } = await supabase.from('listing_variants').insert({
    listing_id: id,
    label,
    options: { ...(size ? { size } : {}), ...(colour ? { colour } : {}) },
    stock,
    price_tzs: priceTzs,
    price_usd: priceUsd,
    sort_order: Number.isInteger(sort) && sort >= 0 && sort <= 1000 ? sort : 0,
  });
  if (error) return keep(errorParam(error.message));
  done();
  return { status: 'added', error: null, values: {} };
}

export async function removeVariant(formData: FormData) {
  const { id, back } = await start(formData);
  const variantId = str(formData, 'variant_id');
  if (!id || !UUID.test(variantId)) redirect(back);
  const supabase = await createClient();
  const { error } = await supabase.from('listing_variants').delete().eq('id', variantId).eq('listing_id', id);
  if (error) redirect(`${back}?error=${errorParam(error.message)}#variants`);
  done();
  redirect(`${back}?saved=1#variants`);
}
