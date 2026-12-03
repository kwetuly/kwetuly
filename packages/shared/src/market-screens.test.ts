import { describe, expect, it } from 'vitest';
import { marketplaceErrorCodes } from './marketplace';
import { mediaErrorCodes } from './uploads';
import { LISTING_CARD_COLUMNS, LISTING_COLUMNS, itemEnquiryMessage, itemPrice, marketErrorKey, marketMediaExtraCodes, marketQuery, marketSearchText, parseMarketFilters, seenUpdatedAt, latestSeen, parseAmount, specRowsProblem } from './market-screens';
import { marketAdminText, marketErrorText, marketSellerText, marketText, uploadErrorText } from './dictionaries/marketplace-screens';
import { uploadsText } from './dictionaries/uploads';
import { LOCALES } from './locales';

describe('market filters', () => {
  it('keeps only known values', () => {
    const f = parseMarketFilters({ type: 'rent', condition: 'old', category: 'camping', sort: 'price_low', page: '3', region: 'Arusha', min: '900', max: '100' }, ['Arusha']);
    expect(f).toMatchObject({ type: 'rent', condition: null, category: 'camping', sort: 'price_low', page: 3, region: 'Arusha', min: 100, max: 900, currency: 'tzs' });
    expect(parseMarketFilters({ category: 'ivory', page: '-1', region: 'Nowhere', min: '1e9' }).category).toBeNull();
    expect(parseMarketFilters({ page: '0' }).page).toBe(1);
  });
  it('makes search text safe for a filter', () => {
    expect(marketSearchText('tent, (2 person)*%')).toBe('tent 2 person');
    expect(marketSearchText('x'.repeat(100))).toHaveLength(60);
  });
  it('builds links and resets the page', () => {
    const f = parseMarketFilters({ category: 'art', page: '2' });
    expect(marketQuery(f)).toBe('?category=art');
    expect(marketQuery(f, { page: 3 })).toBe('?category=art&page=3');
    expect(marketQuery(f, { category: null })).toBe('');
  });
});

describe('market data rules', () => {
  it('never selects the admin-only columns', () => {
    for (const cols of [LISTING_COLUMNS, LISTING_CARD_COLUMNS]) {
      expect(cols).not.toMatch(/review_note|reviewed_by|\*/);
    }
  });
  it('passes the seen time back as the exact string', () => {
    expect(seenUpdatedAt('2026-11-29T10:11:12.123456+00:00')).toBe('2026-11-29T10:11:12.123456+00:00');
    expect(seenUpdatedAt('yesterday')).toBeNull();
    expect(seenUpdatedAt(1)).toBeNull();
  });
  it('shows prices only as the seller set them', () => {
    expect(itemPrice({ price_tzs: 25000, price_usd: null })).toBe('TZS 25,000');
    expect(itemPrice({ price_tzs: null, price_usd: null })).toBe('');
  });
  it('writes the item into the enquiry', () => {
    expect(itemEnquiryMessage('Tent', 'Size M', 'Is it free in May?')).toBe('Item: Tent\nOption: Size M\n\nIs it free in May?');
  });
});

describe('market error texts', () => {
  it('reads both prefixes', () => {
    expect(marketErrorKey('marketplace:too_many_variants')).toEqual({ scope: 'marketplace', code: 'too_many_variants' });
    expect(marketErrorKey('media:main_not_checked')).toEqual({ scope: 'media', code: 'main_not_checked' });
    expect(marketErrorKey('media:file_changed')).toEqual({ scope: 'media', code: 'file_changed' });
    expect(marketErrorKey('media:busy')).toEqual({ scope: 'media', code: 'busy' });
    expect(marketErrorKey('boom')).toEqual({ scope: 'marketplace', code: 'generic' });
  });
  it('has a text for every code, for sellers and admins', () => {
    const codes = [
      ...marketplaceErrorCodes.map((code) => `marketplace:${code}`),
      ...[...mediaErrorCodes, ...marketMediaExtraCodes].map((code) => `media:${code}`),
    ];
    for (const locale of ['en', 'sw']) {
      for (const message of codes) expect(marketErrorText(message, locale).length).toBeGreaterThan(10);
    }
    for (const message of codes) expect(marketErrorText(message, 'en', 'admin').length).toBeGreaterThan(10);
  });
  it('has traveller texts in every language and seller texts in English and Kiswahili', () => {
    for (const locale of LOCALES) expect(marketText(locale).noDeposit.length).toBeGreaterThan(10);
    expect(marketSellerText('sw').title).not.toBe(marketSellerText('en').title);
    expect(marketSellerText('fr').title).toBe(marketSellerText('en').title);
    expect(marketAdminText.title.length).toBeGreaterThan(3);
  });
});

describe('seller and admin helpers', () => {
  it('picks the latest database time without a Date', () => {
    expect(latestSeen(['2026-12-03T10:00:00.12+00:00', '2026-12-03T10:00:00.123456+00:00', '2026-12-03T10:00:00+00:00'])).toBe('2026-12-03T10:00:00.123456+00:00');
    expect(latestSeen(['2026-12-03T10:00:01+00:00', '2026-12-03T10:00:00.999999+00:00'])).toBe('2026-12-03T10:00:01+00:00');
    expect(latestSeen(['2026-12-03T10:00:00+03:00'])).toBeNull();
    expect(latestSeen([])).toBeNull();
  });
  it('keeps the upload texts for product photo codes the marketplace has no text for', () => {
    expect(uploadErrorText('decode', 'product', 'en')).toBe(uploadsText('en').errors.decode);
    expect(uploadErrorText('main_not_checked', 'product', 'sw')).toBe(marketSellerText('sw').mediaErrors.main_not_checked);
    expect(uploadErrorText('marketplace:shop_reserved', 'product', 'en')).toBe(marketSellerText('en').errors.shop_reserved);
  });
  it('reads amounts and detail rows', () => {
    expect(parseAmount('')).toBeNull();
    expect(Number.isNaN(parseAmount('abc'))).toBe(true);
    expect(specRowsProblem([{ key: 'Size', value: '' }])).toBe(true);
    expect(specRowsProblem([{ key: '', value: '' }])).toBe(false);
  });
});
