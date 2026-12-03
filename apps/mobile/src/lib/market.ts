import {
  LISTING_CARD_COLUMNS,
  LISTING_COLUMNS,
  MARKETPLACE_LIMITS,
  MARKET_PAGE_SIZE,
  MEDIA_COLUMNS,
  REGIONS,
  VARIANT_COLUMNS,
  cleanSpecs,
  isFeatureOn,
  isMarketplaceCategory,
  isRateLimited,
  listingConditions,
  listingTrim,
  parseAmount,
  parseStock,
  specRowsProblem,
  itemEnquiryMessage,
  marketPriceColumn,
  mediaPublicUrl,
  reportErrorCode,
  sampleMediaPaths,
  type ListingCondition,
  type ListingSpec,
  type ListingType,
  type MarketCard,
  type MarketFilters,
  type MarketItem,
  type MarketVariant,
  type MarketplaceCategory,
  type MediaItem,
  type ReportErrorCode,
  type ReportReason,
  type SellerInputError,
} from '@kwetuly/shared';
import { getFeatures } from './features';
import type { ShownPhoto } from './profile-media';
import { supabase } from './supabase';

// The market in the app (slice S13), the same reads and rules as apps/web/src/lib/market.ts: row level
// security shows only approved, published items of shown sellers and their checked photos; every select
// names its columns; the browse list never ranks across sellers by sort_order. Seller writes go through
// the item and variant guards (20261203020100), which decide what is allowed.

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL!;

export class MarketError extends Error {}
const check = (error: { message: string } | null) => {
  if (error) throw new MarketError(error.message);
};

export type SellerSummary = { kind: 'guide' | 'provider'; id: string; name: string; slug: string | null; region: string | null };
export type CardWithPhoto = MarketCard & { photo: ShownPhoto | null; seller: SellerSummary | null };

const shown = (m: MediaItem): ShownPhoto => ({
  id: m.id,
  url: mediaPublicUrl(SUPABASE_URL, m.path),
  thumbUrl: mediaPublicUrl(SUPABASE_URL, m.thumb_path ?? m.path),
  width: m.width,
  height: m.height,
  placeholder: m.placeholder,
});

function legacyPhoto(card: MarketCard): ShownPhoto | null {
  if (!card.is_sample) return null;
  const url = (card.photos ?? []).find((u) => sampleMediaPaths([u]).length > 0);
  return url ? { id: null, url, thumbUrl: url, width: null, height: null, placeholder: null } : null;
}

async function decorate(cards: MarketCard[]): Promise<CardWithPhoto[]> {
  if (!cards.length) return [];
  const ids = cards.map((c) => c.id);
  const guideIds = [...new Set(cards.map((c) => c.guide_id).filter((x): x is string => !!x))];
  const providerIds = [...new Set(cards.map((c) => c.provider_id).filter((x): x is string => !!x))];
  const [media, guides, providers] = await Promise.all([
    supabase.from('media').select(`subject_id, ${MEDIA_COLUMNS}`).eq('subject_kind', 'listing').eq('field', 'product').eq('state', 'checked').in('subject_id', ids).order('is_main', { ascending: false }).order('sort').limit(ids.length * 10),
    guideIds.length ? supabase.from('guides').select('id, slug, display_name, base_region').in('id', guideIds) : Promise.resolve({ data: [], error: null }),
    providerIds.length ? supabase.from('providers').select('id, business_name, base_region').in('id', providerIds) : Promise.resolve({ data: [], error: null }),
  ]);
  check(media.error);
  check(guides.error);
  check(providers.error);
  const photos = new Map<string, ShownPhoto>();
  for (const row of (media.data ?? []) as (MediaItem & { subject_id: string })[]) if (!photos.has(row.subject_id)) photos.set(row.subject_id, shown(row));
  const people = new Map<string, SellerSummary>();
  for (const g of (guides.data ?? []) as { id: string; slug: string; display_name: string; base_region: string | null }[]) people.set(g.id, { kind: 'guide', id: g.id, name: g.display_name, slug: g.slug, region: g.base_region });
  for (const p of (providers.data ?? []) as { id: string; business_name: string; base_region: string | null }[]) people.set(p.id, { kind: 'provider', id: p.id, name: p.business_name, slug: null, region: p.base_region });
  return cards.map((c) => ({ ...c, photo: photos.get(c.id) ?? legacyPhoto(c), seller: people.get((c.guide_id ?? c.provider_id)!) ?? null }));
}

export async function listMarket(filters: MarketFilters, rentalsOn: boolean): Promise<{ items: CardWithPhoto[]; total: number }> {
  let query = supabase.from('listings').select(LISTING_CARD_COLUMNS, { count: 'exact' }).eq('status', 'approved').eq('is_published', true);
  if (!rentalsOn) query = query.eq('listing_type', 'sell');
  else if (filters.type) query = query.eq('listing_type', filters.type);
  if (filters.condition) query = query.eq('condition', filters.condition);
  if (filters.category) query = query.eq('category', filters.category);
  if (filters.region) query = query.eq('region', filters.region);
  // marketSearchText() has removed every character with a meaning in PostgREST filters.
  if (filters.q) query = query.or(`title.ilike.*${filters.q}*,brand.ilike.*${filters.q}*`);
  const priceColumn = marketPriceColumn(filters);
  if (filters.min != null) query = query.gte(priceColumn, filters.min);
  if (filters.max != null) query = query.lte(priceColumn, filters.max);
  if (filters.sort === 'newest') query = query.order('created_at', { ascending: false });
  else query = query.order(priceColumn, { ascending: filters.sort === 'price_low', nullsFirst: false }).order('created_at', { ascending: false });
  const from = (filters.page - 1) * MARKET_PAGE_SIZE;
  const { data, error, count } = await query.order('id').range(from, from + MARKET_PAGE_SIZE - 1);
  check(error);
  return { items: await decorate((data ?? []) as unknown as MarketCard[]), total: count ?? 0 };
}

export async function listSellerItems(kind: 'guide' | 'provider', id: string, rentalsOn: boolean): Promise<CardWithPhoto[]> {
  let query = supabase.from('listings').select(LISTING_CARD_COLUMNS).eq(kind === 'guide' ? 'guide_id' : 'provider_id', id).eq('status', 'approved').eq('is_published', true);
  if (!rentalsOn) query = query.eq('listing_type', 'sell');
  const { data, error } = await query.order('sort_order').order('created_at', { ascending: false }).limit(100);
  check(error);
  return decorate((data ?? []) as unknown as MarketCard[]);
}

export type ItemPage = { item: MarketItem; variants: MarketVariant[]; photos: ShownPhoto[]; seller: SellerSummary | null };

/** A shown item, or null when it is not shown. */
export async function getMarketItem(id: string): Promise<ItemPage | null> {
  const { data, error } = await supabase.from('listings').select(LISTING_COLUMNS).eq('id', id).eq('status', 'approved').eq('is_published', true).maybeSingle();
  check(error);
  if (!data) return null;
  const item = data as unknown as MarketItem;
  const [variants, media, [card]] = await Promise.all([
    supabase.from('listing_variants').select(VARIANT_COLUMNS).eq('listing_id', id).order('sort_order').order('created_at').limit(30),
    supabase.from('media').select(MEDIA_COLUMNS).eq('subject_kind', 'listing').eq('subject_id', id).eq('field', 'product').eq('state', 'checked').order('is_main', { ascending: false }).order('sort').limit(10),
    decorate([item]),
  ]);
  check(variants.error);
  check(media.error);
  const photos = ((media.data ?? []) as MediaItem[]).map(shown);
  const legacy = photos.length ? null : legacyPhoto(item);
  return { item, variants: (variants.data ?? []) as unknown as MarketVariant[], photos: legacy ? [legacy] : photos, seller: card?.seller ?? null };
}

/**
 * The switches read again just before an enquiry or a report (security L3, QA L12): the market must be on,
 * and rentals too for a rental. The database does not check these switches for enquiries and reports yet.
 */
async function switchesAllow(item: Pick<MarketItem, 'listing_type'>): Promise<boolean> {
  const features = await getFeatures().catch(() => null);
  return !!features && isFeatureOn(features, 'marketplace') && (item.listing_type !== 'rent' || isFeatureOn(features, 'marketplace_rentals'));
}

/** "Ask the seller": an enquiry with the item (the database records its title and price). Not for samples. */
export async function askSeller(input: { page: ItemPage; variant: MarketVariant | null; userId?: string; name: string; contact: string; text: string }): Promise<'sent' | 'busy' | 'error'> {
  const { item } = input.page;
  if (item.is_sample || !(await switchesAllow(item))) return 'error';
  const { error } = await supabase.from('leads').insert({
    listing_id: item.id,
    guide_id: item.guide_id,
    provider_id: item.provider_id,
    traveler_id: input.userId ?? null,
    source: 'contact_form',
    traveler_name: input.name.trim().slice(0, 120),
    traveler_contact: input.contact.trim().slice(0, 160),
    message: itemEnquiryMessage(item.title, input.variant?.label ?? null, input.text.trim().slice(0, 1800)),
  });
  if (!error) return 'sent';
  return isRateLimited(error) ? 'busy' : 'error';
}

export async function reportItem(item: Pick<MarketItem, 'id' | 'listing_type'>, reason: ReportReason, note: string): Promise<ReportErrorCode | null> {
  if (!(await switchesAllow(item))) return 'generic';
  const listingId = item.id;
  const { error } = await supabase.rpc('report_content', { p_subject_kind: 'listing', p_subject_id: listingId, p_reason: reason, p_note: note.trim() || null });
  if (!error) return null;
  if (isRateLimited(error)) return 'rate_limited';
  return reportErrorCode(error.message);
}

// ---------------------------------------------------------------------------------------------------
// Seller tools
// ---------------------------------------------------------------------------------------------------
export type MySeller = { kind: 'guide' | 'provider'; id: string; name: string; approved: boolean };
export type MyRow = { id: string; guide_id: string | null; provider_id: string | null; title: string; status: MarketItem['status']; is_published: boolean };

export async function getMySellers(userId: string): Promise<MySeller[]> {
  const [guides, providers] = await Promise.all([
    supabase.from('guides').select('id, display_name, verification_status').eq('owner_id', userId).limit(5),
    supabase.from('providers').select('id, business_name, verification_status').eq('owner_id', userId).eq('is_sample', false).limit(20),
  ]);
  check(guides.error);
  check(providers.error);
  return [
    ...((guides.data ?? []) as { id: string; display_name: string; verification_status: string }[]).map((g) => ({ kind: 'guide' as const, id: g.id, name: g.display_name, approved: g.verification_status === 'approved' })),
    ...((providers.data ?? []) as { id: string; business_name: string; verification_status: string }[]).map((p) => ({ kind: 'provider' as const, id: p.id, name: p.business_name, approved: p.verification_status === 'approved' })),
  ];
}

export async function listMyItems(sellers: MySeller[]): Promise<MyRow[]> {
  const guideIds = sellers.filter((x) => x.kind === 'guide').map((x) => x.id);
  const providerIds = sellers.filter((x) => x.kind === 'provider').map((x) => x.id);
  const filters = [guideIds.length ? `guide_id.in.(${guideIds.join(',')})` : null, providerIds.length ? `provider_id.in.(${providerIds.join(',')})` : null].filter(Boolean).join(',');
  if (!filters) return [];
  const { data, error } = await supabase.from('listings').select('id, guide_id, provider_id, title, status, is_published').or(filters).order('sort_order').order('created_at', { ascending: false }).limit(220);
  check(error);
  return (data ?? []) as MyRow[];
}

export async function createItem(seller: MySeller, title: string, category: MarketplaceCategory, type: ListingType): Promise<string> {
  const name = listingTrim(title);
  if ([...name].length < MARKETPLACE_LIMITS.titleMin || [...name].length > MARKETPLACE_LIMITS.titleMax) throw new MarketError('input:title');
  if (!isMarketplaceCategory(category)) throw new MarketError('input:category');
  // The item starts in the seller's own region (QA M3), which the seller can change.
  const base = await supabase.from(seller.kind === 'guide' ? 'guides' : 'providers').select('base_region').eq('id', seller.id).maybeSingle<{ base_region: string | null }>();
  const region = base.data?.base_region && (REGIONS as readonly string[]).includes(base.data.base_region) ? base.data.base_region : null;
  const { data, error } = await supabase
    .from('listings')
    .insert({ [seller.kind === 'guide' ? 'guide_id' : 'provider_id']: seller.id, title: name, category, listing_type: type, region, status: 'draft', is_published: false })
    .select('id')
    .single<{ id: string }>();
  check(error);
  return data!.id;
}

export type MyItem = { item: MarketItem; reviewNote: string | null; variants: MarketVariant[]; photos: MediaItem[] };

/** The seller's own item, or null when it is missing or belongs to someone else (security L4). */
export async function getMyItem(id: string, userId: string): Promise<MyItem | null> {
  const [sellers, item, review, variants, photos] = await Promise.all([
    getMySellers(userId),
    supabase.from('listings').select(LISTING_COLUMNS).eq('id', id).maybeSingle(),
    supabase.rpc('listing_review', { p_id: id }).maybeSingle<{ review_note: string | null }>(),
    supabase.from('listing_variants').select(VARIANT_COLUMNS).eq('listing_id', id).order('sort_order').order('created_at'),
    supabase.from('media').select(MEDIA_COLUMNS).eq('subject_kind', 'listing').eq('subject_id', id).eq('field', 'product').not('state', 'in', '(removed,uploading)').order('sort'),
  ]);
  check(item.error);
  check(variants.error);
  check(photos.error);
  if (!item.data) return null;
  const own = item.data as unknown as MarketItem;
  if (!sellers.some((x) => x.id === (x.kind === 'guide' ? own.guide_id : own.provider_id))) return null;
  return { item: own, reviewNote: review.data?.review_note ?? null, variants: (variants.data ?? []) as unknown as MarketVariant[], photos: (photos.data ?? []) as MediaItem[] };
}

export type ItemForm = {
  title: string;
  description: string;
  category: MarketplaceCategory;
  listing_type: ListingType;
  condition: ListingCondition;
  condition_note: string;
  brand: string;
  region: string;
  price_tzs: string;
  price_usd: string;
  price_per_day_tzs: string;
  price_per_day_usd: string;
  price_note: string;
  deposit_note: string;
  stock: string;
  pickup: boolean;
  delivery: boolean;
  delivery_note: string;
  specs: ListingSpec[];
};

const opt = (v: string) => v.trim() || null;
const inputError = (code: SellerInputError) => new MarketError(`input:${code}`);

/** Saves the item. Each input mistake has its own code ('input:<SellerInputError>'), as on the website. */
export async function saveItem(id: string, f: ItemForm): Promise<void> {
  const rent = f.listing_type === 'rent';
  const title = listingTrim(f.title);
  const prices = {
    price_tzs: parseAmount(f.price_tzs),
    price_usd: parseAmount(f.price_usd),
    price_per_day_tzs: rent ? parseAmount(f.price_per_day_tzs) : null,
    price_per_day_usd: rent ? parseAmount(f.price_per_day_usd) : null,
  };
  const stock = parseStock(f.stock);
  const specs = specRowsProblem(f.specs) ? null : cleanSpecs(f.specs);
  if ([...title].length < MARKETPLACE_LIMITS.titleMin || [...title].length > MARKETPLACE_LIMITS.titleMax) throw inputError('title');
  if (!isMarketplaceCategory(f.category)) throw inputError('category');
  if (!listingConditions.includes(f.condition)) throw inputError('condition');
  if (Object.values(prices).some((p) => Number.isNaN(p))) throw inputError('price');
  if (Number.isNaN(stock)) throw inputError('stock');
  if (!specs) throw inputError('spec_row');
  const { error } = await supabase
    .from('listings')
    .update({
      title,
      description: opt(f.description),
      category: f.category,
      listing_type: f.listing_type,
      condition: f.condition,
      condition_note: opt(f.condition_note),
      brand: opt(f.brand),
      // A region from the list, or none; an older free-text region is left as it is (QA N2).
      ...(f.region === '' ? { region: null } : (REGIONS as readonly string[]).includes(f.region) ? { region: f.region } : {}),
      specs,
      stock,
      ...prices,
      price_note: opt(f.price_note),
      deposit_note: rent ? opt(f.deposit_note) : null,
      pickup: f.pickup,
      delivery: f.delivery,
      delivery_note: opt(f.delivery_note),
    })
    .eq('id', id);
  check(error);
}

export async function submitItem(id: string): Promise<void> {
  const { error } = await supabase.from('listings').update({ status: 'pending' }).eq('id', id);
  check(error);
}

export async function setShown(id: string, shown: boolean): Promise<void> {
  const { error } = await supabase.from('listings').update({ is_published: shown }).eq('id', id);
  check(error);
}

export async function deleteItem(id: string, photos: MediaItem[]): Promise<void> {
  for (const p of photos) {
    const { data } = await supabase.rpc('remove_my_media', { p_id: p.id }).single<{ bucket: string; staging: string; paths: string[] }>();
    if (data?.paths?.length) for (const bucket of new Set([data.bucket, data.staging].filter(Boolean))) await supabase.storage.from(bucket).remove(data.paths).catch(() => undefined);
  }
  const { error } = await supabase.from('listings').delete().eq('id', id);
  check(error);
}

export async function addVariant(listingId: string, v: { label: string; size: string; colour: string; stock: string; price_tzs: string; price_usd: string; sort: number }): Promise<void> {
  const label = listingTrim(v.label);
  const size = listingTrim(v.size);
  const colour = listingTrim(v.colour);
  const stock = parseStock(v.stock);
  const priceTzs = parseAmount(v.price_tzs);
  const priceUsd = parseAmount(v.price_usd);
  if (!label || [...label].length > MARKETPLACE_LIMITS.variantLabelMax || [...size].length > MARKETPLACE_LIMITS.variantOptionMax || [...colour].length > MARKETPLACE_LIMITS.variantOptionMax) throw inputError('variant_label');
  if (Number.isNaN(stock) || Number.isNaN(priceTzs) || Number.isNaN(priceUsd)) throw inputError('variant_number');
  const { error } = await supabase.from('listing_variants').insert({
    listing_id: listingId,
    label,
    options: { ...(size ? { size } : {}), ...(colour ? { colour } : {}) },
    stock,
    price_tzs: priceTzs,
    price_usd: priceUsd,
    sort_order: Math.min(1000, v.sort),
  });
  check(error);
}

export async function removeVariant(listingId: string, variantId: string): Promise<void> {
  const { error } = await supabase.from('listing_variants').delete().eq('id', variantId).eq('listing_id', listingId);
  check(error);
}
