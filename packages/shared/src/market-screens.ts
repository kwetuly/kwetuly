// Marketplace screens (slice S13, design docs/team/design-2026-11-24.md 9.1): the columns the website
// and the app read, the browse filters, prices and the "Ask the seller" message. The data rules are in
// supabase/migrations/20261203020000_marketplace_listings.sql and 20261203020100_marketplace_listings_fixes.sql.
// Rules from S12 kept here: every select names its columns (review_note and reviewed_by are not granted,
// so `select *` fails); the browse list never ranks across sellers by sort_order (that order is only the
// seller's own, on their Products tab). No checkout: buyers ask the seller. Kwetuly holds no deposit.
import { isMarketplaceCategory, listingConditions, listingTypes, marketplaceErrorCode, type ListingCondition, type ListingSpec, type ListingType, type MarketplaceCategory, type MarketplaceErrorCode } from './marketplace';
import { mediaErrorCode, type MediaErrorCode } from './uploads';
import { formatUsd } from './money';
import { formatTzs } from './reservations';

/** Items on one page of the market. */
export const MARKET_PAGE_SIZE = 24;

/** Public item columns (only granted ones). */
export const LISTING_COLUMNS =
  'id, provider_id, guide_id, category, title, description, region, price_note, photos, listing_type, condition, condition_note, brand, specs, stock, price_tzs, price_usd, price_per_day_tzs, price_per_day_usd, deposit_note, pickup, delivery, delivery_note, status, is_published, is_sample, sort_order, created_at, updated_at';
/** Columns for cards in lists. */
export const LISTING_CARD_COLUMNS =
  'id, provider_id, guide_id, category, title, brand, region, photos, listing_type, condition, price_tzs, price_usd, price_per_day_tzs, price_per_day_usd, price_note, is_sample, sort_order, created_at';
export const VARIANT_COLUMNS = 'id, listing_id, label, options, stock, price_tzs, price_usd, sort_order';
/** Variant columns for the admin review page (updated_at gives the seen time). */
export const VARIANT_ADMIN_COLUMNS = `${VARIANT_COLUMNS}, updated_at`;

export type MarketCard = {
  id: string;
  provider_id: string | null;
  guide_id: string | null;
  category: MarketplaceCategory;
  title: string;
  brand: string | null;
  region: string | null;
  photos: string[] | null;
  listing_type: ListingType;
  condition: ListingCondition;
  price_tzs: number | null;
  price_usd: number | null;
  price_per_day_tzs: number | null;
  price_per_day_usd: number | null;
  price_note: string | null;
  is_sample: boolean;
  sort_order: number;
  created_at: string;
};

export type MarketItem = MarketCard & {
  description: string | null;
  condition_note: string | null;
  specs: ListingSpec[] | null;
  stock: number | null;
  deposit_note: string | null;
  pickup: boolean;
  delivery: boolean;
  delivery_note: string | null;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  is_published: boolean;
  updated_at: string;
};

export type MarketVariant = {
  id: string;
  listing_id: string;
  label: string;
  options: { size?: string; colour?: string } | null;
  stock: number | null;
  price_tzs: number | null;
  price_usd: number | null;
  sort_order: number;
};

export const marketSorts = ['newest', 'price_low', 'price_high'] as const;
export type MarketSort = (typeof marketSorts)[number];
export const marketCurrencies = ['tzs', 'usd'] as const;
export type MarketCurrency = (typeof marketCurrencies)[number];

export type MarketFilters = {
  type: ListingType | null;
  condition: ListingCondition | null;
  category: MarketplaceCategory | null;
  q: string;
  region: string | null;
  currency: MarketCurrency;
  min: number | null;
  max: number | null;
  sort: MarketSort;
  page: number;
};

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

/**
 * The search text, made safe for a PostgREST `ilike` filter: characters with a meaning in filters
 * (commas, brackets, quotes, wildcards, backslashes, colons) become spaces; at most 60 characters.
 */
export function marketSearchText(value: string): string {
  return value.replace(/[,()%*\\:"'.;]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function amount(value: string): number | null {
  if (!/^\d{1,12}$/.test(value.trim())) return null;
  const n = Number(value.trim());
  return Number.isFinite(n) ? n : null;
}

export function parseMarketFilters(params: Params, regions: readonly string[] = []): MarketFilters {
  const type = one(params.type);
  const condition = one(params.condition);
  const category = one(params.category);
  const region = one(params.region);
  const currency = one(params.currency);
  const sort = one(params.sort);
  const page = Number(one(params.page));
  let min = amount(one(params.min));
  let max = amount(one(params.max));
  if (min != null && max != null && min > max) [min, max] = [max, min];
  return {
    type: (listingTypes as readonly string[]).includes(type) ? (type as ListingType) : null,
    condition: (listingConditions as readonly string[]).includes(condition) ? (condition as ListingCondition) : null,
    category: isMarketplaceCategory(category) ? category : null,
    q: marketSearchText(one(params.q)),
    region: regions.includes(region) ? region : null,
    currency: currency === 'usd' ? 'usd' : 'tzs',
    min,
    max,
    sort: (marketSorts as readonly string[]).includes(sort) ? (sort as MarketSort) : 'newest',
    page: Number.isInteger(page) && page > 1 && page <= 500 ? page : 1,
  };
}

/** The query string for these filters, with `patch` applied (page goes back to 1 unless patched). */
export function marketQuery(filters: MarketFilters, patch: Partial<MarketFilters> = {}): string {
  const f = { ...filters, page: 1, ...patch };
  const out = new URLSearchParams();
  if (f.type) out.set('type', f.type);
  if (f.condition) out.set('condition', f.condition);
  if (f.category) out.set('category', f.category);
  if (f.q) out.set('q', f.q);
  if (f.region) out.set('region', f.region);
  if (f.min != null || f.max != null || f.currency === 'usd') out.set('currency', f.currency);
  if (f.min != null) out.set('min', String(f.min));
  if (f.max != null) out.set('max', String(f.max));
  if (f.sort !== 'newest') out.set('sort', f.sort);
  if (f.page > 1) out.set('page', String(f.page));
  const s = out.toString();
  return s ? `?${s}` : '';
}

/** The price column the filters and price sort use: the per-day price for rentals. */
export function marketPriceColumn(filters: Pick<MarketFilters, 'type' | 'currency'>): string {
  return filters.type === 'rent' ? `price_per_day_${filters.currency}` : `price_${filters.currency}`;
}

const money = (tzs: number | null | undefined, usd: number | null | undefined) =>
  [tzs != null ? formatTzs(Number(tzs)) : null, usd != null ? formatUsd(Number(usd)) : null].filter((x): x is string => !!x).join(' / ');

/** The seller's own prices: "TZS 25,000 / $10", or '' when none is set (then "ask the seller"). */
export function itemPrice(item: Pick<MarketCard, 'price_tzs' | 'price_usd'>): string {
  return money(item.price_tzs, item.price_usd);
}
/** The per-day price of a rental, or ''. */
export function itemDayPrice(item: Pick<MarketCard, 'price_per_day_tzs' | 'price_per_day_usd'>): string {
  return money(item.price_per_day_tzs, item.price_per_day_usd);
}
export function variantPrice(variant: Pick<MarketVariant, 'price_tzs' | 'price_usd'>): string {
  return money(variant.price_tzs, variant.price_usd);
}

/**
 * The enquiry text the seller reads (in their inbox, next to the price recorded by the database). The
 * lines are fixed in English, like orderMessage(); the traveller's own words follow.
 */
export function itemEnquiryMessage(title: string, variantLabel: string | null, text: string): string {
  return [`Item: ${title}`, ...(variantLabel ? [`Option: ${variantLabel}`] : []), '', text].join('\n');
}

/** Media codes the marketplace adds to the upload system's codes (S12). */
export const marketMediaExtraCodes = ['main_not_checked', 'file_changed'] as const;
export type MarketMediaCode = MediaErrorCode | (typeof marketMediaExtraCodes)[number];

export type MarketErrorKey = { scope: 'marketplace'; code: MarketplaceErrorCode } | { scope: 'media'; code: MarketMediaCode };

/** Reads 'marketplace:<code>' or 'media:<code>' from a database or storage error message. */
export function marketErrorKey(message: string | null | undefined): MarketErrorKey {
  const text = message ?? '';
  if (text.includes('marketplace:')) return { scope: 'marketplace', code: marketplaceErrorCode(text) };
  for (const code of marketMediaExtraCodes) if (text.includes(`media:${code}`)) return { scope: 'media', code };
  if (text.includes('media:')) return { scope: 'media', code: mediaErrorCode(text) };
  return { scope: 'marketplace', code: 'generic' };
}

/** Approved and shown by the seller (the database also needs the seller shown; this is for screens). */
export function itemPublic(item: Pick<MarketItem, 'status' | 'is_published'>): boolean {
  return item.status === 'approved' && item.is_published;
}

/** Product photo states that count as "has a photo" before "Send for review" (web and app, one rule). */
export const PRODUCT_PHOTO_STATES = ['pending', 'checked', 'live'] as const;
export function hasProductPhoto(photos: readonly { state: string }[]): boolean {
  return photos.some((p) => (PRODUCT_PHOTO_STATES as readonly string[]).includes(p.state));
}

/** Upload errors a product photo field can show: the upload codes, the marketplace media codes and 'marketplace:<code>'. */
export type UploadErrorCode = MarketMediaCode | `marketplace:${MarketplaceErrorCode}`;
export function uploadErrorCode(message: string | null | undefined): UploadErrorCode {
  const text = message ?? '';
  if (text.includes('marketplace:')) return `marketplace:${marketplaceErrorCode(text)}`;
  for (const code of marketMediaExtraCodes) if (text.includes(`media:${code}`)) return code;
  return mediaErrorCode(text);
}

/** The seller's input mistakes, each with its own text (marketSellerText().inputErrors). */
export const sellerInputErrors = ['title', 'category', 'condition', 'price', 'stock', 'spec_row', 'variant_label', 'variant_number'] as const;
export type SellerInputError = (typeof sellerInputErrors)[number];

/** True when a details row is half filled or too long (the cleanSpecs rules). */
export function specRowsProblem(rows: { key: string; value: string }[]): boolean {
  return rows.some((r) => {
    const k = r.key.trim();
    const v = r.value.trim();
    return (!!k !== !!v) || [...k].length > 40 || [...v].length > 120;
  });
}

/** A price typed by a seller: null when empty, NaN when not a plain amount. */
export function parseAmount(value: string): number | null {
  const v = value.replace(/[\s,]/g, '');
  if (!v) return null;
  return /^\d{1,12}(\.\d{1,2})?$/.test(v) ? Number(v) : Number.NaN;
}
/** A stock number typed by a seller: null when empty, NaN when not a whole number. */
export function parseStock(value: string): number | null {
  const v = value.trim();
  if (!v) return null;
  return /^\d{1,6}$/.test(v) ? Number(v) : Number.NaN;
}

/**
 * The timestamp to pass back to admin_review_listing: exactly the string the database returned, never
 * through a JavaScript Date (milliseconds only, so every review would be refused as changed).
 */
export function seenUpdatedAt(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/.test(value) ? value : null;
}

/**
 * The latest of several database timestamps (the item's and its options' updated_at), returned as the
 * database's own string, to pass to admin_review_listing for an item that is not in the queue. Only UTC
 * strings are compared (PostgREST returns +00:00); fractions are padded to microseconds for comparing.
 */
export function latestSeen(values: unknown[]): string | null {
  let best: { key: string; raw: string } | null = null;
  for (const value of values) {
    const raw = seenUpdatedAt(value);
    const m = raw?.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|\+00(?::?00)?)$/);
    if (!raw || !m) return null;
    const key = m[1] + (m[2] ?? '').padEnd(6, '0');
    if (!best || key > best.key) best = { key, raw };
  }
  return best?.raw ?? null;
}
