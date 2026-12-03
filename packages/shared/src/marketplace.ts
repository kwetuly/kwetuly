// Marketplace items (public.listings): categories, limits and checks shared by the website, the app
// and the SQL rules in supabase/migrations/20261203020000_marketplace_listings.sql.
// marketplace.test.ts compares this file with the migration. Design: docs/team/design-2026-11-24.md 9.1.
// No checkout in this version: buyers use "Ask the seller" (an enquiry). Kwetuly holds no deposit.

export const marketplaceCategories = [
  'outdoor_gear',
  'camping',
  'clothing',
  'curios',
  'art',
  'jewellery',
  'books_maps',
  'other',
] as const;
export type MarketplaceCategory = (typeof marketplaceCategories)[number];

export const listingTypes = ['sell', 'rent'] as const;
export type ListingType = (typeof listingTypes)[number];

export const listingConditions = ['new', 'used'] as const;
export type ListingCondition = (typeof listingConditions)[number];

export const MARKETPLACE_LIMITS = {
  itemsPerSeller: 100,
  variantsPerItem: 30,
  photosPerItem: 10,
  titleMin: 3,
  titleMax: 120,
  descriptionMax: 4000,
  conditionNoteMax: 300,
  brandMax: 60,
  specsMax: 20,
  specKeyMax: 40,
  specValueMax: 120,
  depositNoteMax: 200,
  deliveryNoteMax: 200,
  variantLabelMax: 60,
  variantOptionMax: 40,
  reviewNoteMax: 500,
} as const;

/** Error codes the database raises as 'marketplace:<code>'. */
export const marketplaceErrorCodes = [
  'switched_off',
  'rentals_off',
  'not_yours',
  'shop_reserved',
  'seller_not_approved',
  'too_many',
  'too_many_variants',
  'not_found',
  'not_pending',
  'not_approved',
  'note_needed',
  'note_too_long',
  'changed',
  'photo_not_pending',
  'photo_not_approved',
  'review_only',
  'text_length',
  'not_ready',
] as const;
export type MarketplaceErrorCode = (typeof marketplaceErrorCodes)[number] | 'generic';

export function marketplaceErrorCode(message: string | null | undefined): MarketplaceErrorCode {
  const text = message ?? '';
  // Longest first, so 'too_many_variants' is not read as 'too_many'.
  const codes = [...marketplaceErrorCodes].sort((a, b) => b.length - a.length);
  for (const code of codes) if (text.includes(`marketplace:${code}`)) return code;
  return 'generic';
}

export function isMarketplaceCategory(value: unknown): value is MarketplaceCategory {
  return typeof value === 'string' && (marketplaceCategories as readonly string[]).includes(value);
}

/**
 * Trims the white space the SQL trims (private.listing_trim): space, tab, line feed, carriage return,
 * vertical tab, form feed and no-break space. Other Unicode spaces are kept, as in the SQL.
 */
const TRIM_EDGES = /^[ \t\n\r\v\f\xa0]+|[ \t\n\r\v\f\xa0]+$/g;
export function listingTrim(text: string): string {
  return text.replace(TRIM_EDGES, '');
}

export type ListingSpec = { key: string; value: string };

/**
 * Cleans specifications from a form: trims, drops empty rows, and refuses what the database would
 * refuse (more than 20 rows, key over 40 or value over 120 characters). Returns null when refused.
 */
export function cleanSpecs(rows: { key?: unknown; value?: unknown }[]): ListingSpec[] | null {
  const out: ListingSpec[] = [];
  for (const row of rows) {
    const key = typeof row.key === 'string' ? listingTrim(row.key) : '';
    const value = typeof row.value === 'string' ? listingTrim(row.value) : '';
    if (!key && !value) continue;
    if (!key || !value) return null;
    if ([...key].length > MARKETPLACE_LIMITS.specKeyMax || [...value].length > MARKETPLACE_LIMITS.specValueMax) return null;
    out.push({ key, value });
  }
  return out.length > MARKETPLACE_LIMITS.specsMax ? null : out;
}

/** Same rule as private.listing_specs_ok(). */
export function specsOk(specs: unknown): boolean {
  if (!Array.isArray(specs) || specs.length > MARKETPLACE_LIMITS.specsMax) return false;
  return specs.every((s) => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
    const keys = Object.keys(s).sort();
    if (keys.length !== 2 || keys[0] !== 'key' || keys[1] !== 'value') return false;
    const { key, value } = s as Record<string, unknown>;
    if (typeof key !== 'string' || typeof value !== 'string') return false;
    // As the SQL: the stored text counts towards the limit; only spaces is refused.
    return listingTrim(key) !== '' && [...key].length <= MARKETPLACE_LIMITS.specKeyMax && listingTrim(value) !== '' && [...value].length <= MARKETPLACE_LIMITS.specValueMax;
  });
}

export const variantOptionKeys = ['size', 'colour'] as const;

/** Same rule as private.listing_variant_options_ok(). */
export function variantOptionsOk(options: unknown): boolean {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return false;
  return Object.entries(options).every(([k, v]) => {
    if (!(variantOptionKeys as readonly string[]).includes(k) || typeof v !== 'string') return false;
    return listingTrim(v) !== '' && [...v].length <= MARKETPLACE_LIMITS.variantOptionMax;
  });
}

/**
 * Goods that may not be listed. PLACEHOLDER until legal's list is approved (Walter, 2026-11-27:
 * version 1 uses this placeholder). Shown to sellers before they submit an item and to the admin as
 * a review checklist. It is not a keyword filter.
 */
export const BANNED_GOODS_PLACEHOLDER = true;
export const bannedGoods = [
  { id: 'wildlife', en: 'Wildlife products (ivory, horn, skins, shells, live animals, coral)', sw: 'Bidhaa za wanyamapori (pembe za ndovu, pembe, ngozi, makombe, wanyama hai, matumbawe)' },
  { id: 'gems_no_papers', en: 'Gemstones or minerals without the papers the law asks for', sw: 'Vito au madini yasiyo na nyaraka zinazotakiwa na sheria' },
  { id: 'counterfeit', en: 'Fake or copied brand goods', sw: 'Bidhaa bandia au za kuiga chapa' },
  { id: 'weapons', en: 'Weapons, ammunition and explosives', sw: 'Silaha, risasi na milipuko' },
  { id: 'drugs', en: 'Drugs, medicines and tobacco', sw: 'Dawa za kulevya, dawa za matibabu na tumbaku' },
  { id: 'stolen', en: 'Stolen goods', sw: 'Bidhaa za wizi' },
  { id: 'unsafe_gear', en: 'Unsafe or recalled safety gear', sw: 'Vifaa vya usalama visivyo salama au vilivyorudishwa' },
] as const;
