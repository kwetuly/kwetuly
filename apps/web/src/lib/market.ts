import 'server-only';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { cacheLife, cacheTag } from 'next/cache';
import {
  LISTING_CARD_COLUMNS,
  LISTING_COLUMNS,
  MARKET_PAGE_SIZE,
  MEDIA_COLUMNS,
  VARIANT_COLUMNS,
  marketPriceColumn,
  mediaPublicUrl,
  sampleMediaPaths,
  type MarketCard,
  type MarketFilters,
  type MarketItem,
  type MarketVariant,
  type MediaItem,
} from '@kwetuly/shared';
import type { ShownPhoto } from './profile-media';

// Marketplace reads (slice S13). Public data, no session: row level security returns only approved,
// published items of shown sellers (S12), and only checked product photos of shown items. Cached for
// everyone under the 'market' tag; the seller's and admin's actions clear it. Every select names its
// columns (review_note is not granted). The browse list is ordered by date or price, never by a
// seller's own sort_order (that order is used only on the seller's Products tab).

export const MARKET_CACHE_TAG = 'market';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function publicClient() {
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
}

export type CardWithPhoto = MarketCard & { photo: ShownPhoto | null; seller: SellerSummary | null };
export type SellerSummary = { kind: 'guide' | 'provider'; id: string; name: string; href: string; region: string | null; isSample: boolean };

const shown = (m: MediaItem): ShownPhoto => {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  return { id: m.id, url: mediaPublicUrl(base, m.path), thumbUrl: mediaPublicUrl(base, m.thumb_path ?? m.path), width: m.width, height: m.height, placeholder: m.placeholder };
};

/** Sample items keep their old stock photo, only when it is in the sample-media bucket. */
function legacyPhoto(card: MarketCard): ShownPhoto | null {
  if (!card.is_sample) return null;
  const url = (card.photos ?? []).find((u) => sampleMediaPaths([u]).length > 0);
  return url ? { id: null, url, thumbUrl: url, width: null, height: null, placeholder: null } : null;
}

async function mainPhotos(ids: string[]): Promise<Map<string, ShownPhoto>> {
  const map = new Map<string, ShownPhoto>();
  if (!ids.length) return map;
  const { data, error } = await publicClient()
    .from('media')
    .select(`subject_id, ${MEDIA_COLUMNS}`)
    .eq('subject_kind', 'listing')
    .eq('field', 'product')
    .eq('state', 'checked')
    .in('subject_id', ids)
    .order('is_main', { ascending: false })
    .order('sort')
    .limit(ids.length * 10);
  if (error) throw new Error('photos could not be read');
  for (const row of (data ?? []) as (MediaItem & { subject_id: string })[]) if (!map.has(row.subject_id)) map.set(row.subject_id, shown(row));
  return map;
}

async function sellers(cards: MarketCard[], locale: string): Promise<Map<string, SellerSummary>> {
  const map = new Map<string, SellerSummary>();
  const guideIds = [...new Set(cards.map((c) => c.guide_id).filter((x): x is string => !!x))];
  const providerIds = [...new Set(cards.map((c) => c.provider_id).filter((x): x is string => !!x))];
  const client = publicClient();
  const [guides, providers] = await Promise.all([
    guideIds.length ? client.from('guides').select('id, slug, display_name, base_region, is_sample').in('id', guideIds) : { data: [], error: null },
    providerIds.length ? client.from('providers').select('id, business_name, base_region, is_sample').in('id', providerIds) : { data: [], error: null },
  ]);
  if (guides.error || providers.error) throw new Error('sellers could not be read');
  for (const g of (guides.data ?? []) as { id: string; slug: string; display_name: string; base_region: string | null; is_sample: boolean }[]) {
    map.set(g.id, { kind: 'guide', id: g.id, name: g.display_name, href: `/${locale}/guides/${g.slug}`, region: g.base_region, isSample: g.is_sample });
  }
  for (const p of (providers.data ?? []) as { id: string; business_name: string; base_region: string | null; is_sample: boolean }[]) {
    map.set(p.id, { kind: 'provider', id: p.id, name: p.business_name, href: `/${locale}/businesses/${p.id}`, region: p.base_region, isSample: p.is_sample });
  }
  return map;
}

async function decorate(cards: MarketCard[], locale: string): Promise<CardWithPhoto[]> {
  const [photos, people] = await Promise.all([mainPhotos(cards.map((c) => c.id)), sellers(cards, locale)]);
  return cards.map((c) => ({ ...c, photo: photos.get(c.id) ?? legacyPhoto(c), seller: people.get((c.guide_id ?? c.provider_id)!) ?? null }));
}

/** One page of the market. Throws on a read error (the page shows its error state). */
/** pastEnd: the page is beyond the last one (PostgREST PGRST103); the page then links to page 1. */
export async function listMarket(filters: MarketFilters, locale: string, rentalsOn: boolean): Promise<{ items: CardWithPhoto[]; total: number; pastEnd: boolean }> {
  'use cache';
  cacheTag(MARKET_CACHE_TAG);
  cacheLife('minutes');
  let query = publicClient()
    .from('listings')
    .select(LISTING_CARD_COLUMNS, { count: 'exact' })
    .eq('status', 'approved')
    .eq('is_published', true);
  if (!rentalsOn) query = query.eq('listing_type', 'sell');
  else if (filters.type) query = query.eq('listing_type', filters.type);
  if (filters.condition) query = query.eq('condition', filters.condition);
  if (filters.category) query = query.eq('category', filters.category);
  if (filters.region) query = query.eq('region', filters.region);
  // marketSearchText() already removed every character with a meaning in PostgREST filters.
  if (filters.q) query = query.or(`title.ilike.*${filters.q}*,brand.ilike.*${filters.q}*`);
  const priceColumn = marketPriceColumn(filters);
  if (filters.min != null) query = query.gte(priceColumn, filters.min);
  if (filters.max != null) query = query.lte(priceColumn, filters.max);
  if (filters.sort === 'newest') query = query.order('created_at', { ascending: false });
  else query = query.order(priceColumn, { ascending: filters.sort === 'price_low', nullsFirst: false }).order('created_at', { ascending: false });
  const from = (filters.page - 1) * MARKET_PAGE_SIZE;
  const { data, error, count } = await query.order('id').range(from, from + MARKET_PAGE_SIZE - 1);
  if (error?.code === 'PGRST103') return { items: [], total: 0, pastEnd: true };
  if (error) throw new Error('items could not be read');
  const items = await decorate((data ?? []) as unknown as MarketCard[], locale);
  return { items, total: count ?? 0, pastEnd: items.length === 0 && filters.page > 1 };
}

/** A seller's shown items, in the seller's own order (their Products tab). */
export async function listSellerItems(kind: 'guide' | 'provider', id: string, locale: string, rentalsOn: boolean): Promise<CardWithPhoto[]> {
  'use cache';
  cacheTag(MARKET_CACHE_TAG);
  cacheLife('minutes');
  if (!UUID.test(id)) return [];
  let query = publicClient()
    .from('listings')
    .select(LISTING_CARD_COLUMNS)
    .eq(kind === 'guide' ? 'guide_id' : 'provider_id', id)
    .eq('status', 'approved')
    .eq('is_published', true);
  if (!rentalsOn) query = query.eq('listing_type', 'sell');
  const { data, error } = await query.order('sort_order').order('created_at', { ascending: false }).limit(100);
  if (error) throw new Error('items could not be read');
  return decorate((data ?? []) as unknown as MarketCard[], locale);
}

export type ItemPage = { item: MarketItem; variants: MarketVariant[]; photos: ShownPhoto[]; seller: SellerSummary | null };

/** One shown item with its options, checked photos and seller; null when it is not shown. */
export async function getMarketItem(id: string, locale: string): Promise<ItemPage | null> {
  'use cache';
  cacheTag(MARKET_CACHE_TAG, `market:${id}`);
  cacheLife('minutes');
  if (!UUID.test(id)) return null;
  const client = publicClient();
  const { data, error } = await client.from('listings').select(LISTING_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw new Error('item could not be read');
  if (!data) return null;
  const item = data as unknown as MarketItem;
  const [variants, media, people] = await Promise.all([
    client.from('listing_variants').select(VARIANT_COLUMNS).eq('listing_id', id).order('sort_order').order('created_at').limit(30),
    client.from('media').select(MEDIA_COLUMNS).eq('subject_kind', 'listing').eq('subject_id', id).eq('field', 'product').eq('state', 'checked').order('is_main', { ascending: false }).order('sort').limit(10),
    sellers([item], locale),
  ]);
  if (variants.error || media.error) throw new Error('item details could not be read');
  const photos = ((media.data ?? []) as MediaItem[]).map(shown);
  const legacy = photos.length ? null : legacyPhoto(item);
  return {
    item,
    variants: (variants.data ?? []) as unknown as MarketVariant[],
    photos: legacy ? [legacy] : photos,
    seller: people.get((item.guide_id ?? item.provider_id)!) ?? null,
  };
}
