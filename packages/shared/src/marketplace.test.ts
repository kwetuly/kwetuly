import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BANNED_GOODS_PLACEHOLDER,
  MARKETPLACE_LIMITS,
  bannedGoods,
  cleanSpecs,
  isMarketplaceCategory,
  listingTrim,
  listingConditions,
  listingTypes,
  marketplaceCategories,
  marketplaceErrorCode,
  marketplaceErrorCodes,
  specsOk,
  variantOptionKeys,
  variantOptionsOk,
} from './marketplace';
import { UPLOAD_SPECS } from './uploads';

const main = readFileSync(new URL('../../../supabase/migrations/20261203020000_marketplace_listings.sql', import.meta.url), 'utf8');
const fixes = readFileSync(new URL('../../../supabase/migrations/20261203020100_marketplace_listings_fixes.sql', import.meta.url), 'utf8');
const sql = main + '\n' + fixes;
const quoted = (block: string) => [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

describe('marketplace matches the migration', () => {
  it('categories, types and conditions', () => {
    expect(quoted(sql.match(/listings_category_check check \(category in \(([^)]*)\)\)/)![1])).toEqual([...marketplaceCategories]);
    expect(quoted(sql.match(/listing_type text not null default 'sell' check \(listing_type in \(([^)]*)\)\)/)![1])).toEqual([...listingTypes]);
    expect(quoted(sql.match(/condition text not null default 'new' check \(condition in \(([^)]*)\)\)/)![1])).toEqual([...listingConditions]);
  });
  it('limits', () => {
    const L = MARKETPLACE_LIMITS;
    expect(sql).toContain(`listing_seller_count(new.provider_id, new.guide_id) >= ${L.itemsPerSeller}`);
    expect(sql).toContain(`where lv.listing_id = new.listing_id) >= ${L.variantsPerItem}`);
    expect(sql).toContain(`jsonb_array_length(p_specs) > ${L.specsMax}`);
    expect(sql).toContain(`char_length(e.item ->> 'key') > ${L.specKeyMax} or private.listing_trim(e.item ->> 'key') = ''`);
    expect(sql).toContain(`char_length(e.item ->> 'value') > ${L.specValueMax} or private.listing_trim(e.item ->> 'value') = ''`);
    expect(sql).toContain(`condition_note text check (char_length(condition_note) <= ${L.conditionNoteMax})`);
    expect(sql).toContain(`brand text check (char_length(brand) <= ${L.brandMax})`);
    expect(sql).toContain(`deposit_note text check (char_length(deposit_note) <= ${L.depositNoteMax})`);
    expect(sql).toContain(`delivery_note text check (char_length(delivery_note) <= ${L.deliveryNoteMax})`);
    expect(sql).toContain(`(char_length(new.title) > ${L.titleMax} or char_length(private.listing_trim(new.title)) < ${L.titleMin})`);
    expect(sql).toContain(`char_length(new.description) > ${L.descriptionMax}`);
    expect(sql).toContain(`char_length(label) <= ${L.variantLabelMax} and private.listing_trim(label) <> ''`);
    expect(sql).toContain(`char_length(e.value #>> '{}') > ${L.variantOptionMax} or private.listing_trim(e.value #>> '{}') = ''`);
    expect(sql).toContain(`char_length(v_note) > ${L.reviewNoteMax}`);
    expect(L.photosPerItem).toBe(UPLOAD_SPECS.product.maxCount);
    expect(quoted(sql.match(/when e\.key not in \(([^)]*)\)/)![1])).toEqual([...variantOptionKeys]);
  });
  it('every error code the screens know is raised', () => {
    for (const code of marketplaceErrorCodes) expect(sql, code).toContain(`'marketplace:${code}'`);
  });
  it('one seller, admin-only fields, F1 policies replaced', () => {
    expect(sql).toContain('check (num_nonnulls(provider_id, guide_id) = 1)');
    expect(sql).toContain('drop policy "Anyone reads published listings of approved providers" on public.listings;');
    expect(sql).toContain('drop policy "Owners manage own listings" on public.listings;');
    expect(sql).toContain("using (status = 'approved' and is_published and (select private.listing_seller_public(provider_id, guide_id)));");
    expect(sql).toContain('new.review_note := old.review_note;');
    expect(sql).toContain('new.is_sample := old.is_sample;');
    expect(sql).toContain('old.price_per_day_usd, old.deposit_note, old.pickup, old.delivery, old.delivery_note,');
    expect(sql).toContain("if new.status = 'approved' and old.status = 'approved'");
    expect(sql).not.toMatch(/grant select on public\.listings to/);
    expect(sql.match(/grant select \(([^)]*)\)\s+on public\.listings/)![1]).not.toMatch(/review_note|reviewed_by/);
  });
  it('no statement is glued to a comment or to the statement before it', () => {
    const nl = String.fromCharCode(10);
    expect(main).toContain(`${nl}update public.listings l${nl}set category = private.listing_legacy_category`);
    const checks = readFileSync(new URL('../../../supabase/checks/marketplace_listings_tests.sql', import.meta.url), 'utf8');
    const glued = /[.;](update|select|insert|create|alter|drop|grant|revoke|delete|set local|reset) /;
    for (const [name, text] of [['main', main], ['fixes', fixes], ['checks', checks]] as const) {
      const bad = text.split(nl).filter((line) => glued.test(line));
      expect(bad, name).toEqual([]);
    }
  });
  it('first file has placeholder guards until the second replaces them', () => {
    for (const fn of ['guard_listing', 'guard_listing_variant', 'guard_media_product']) {
      expect(main).toContain(`create or replace function private.${fn}()`);
      expect(fixes).toContain(`create or replace function private.${fn}()`);
    }
    expect(main).toContain("raise exception 'marketplace:not_ready'");
  });
  it('the sweep keeps the S6 blocked and copied_original rows and the S6 order when S6 is there', () => {
    expect(fixes).toContain("if to_regclass('private.blocked_avatar_objects') is not null then");
    expect(fixes).toContain("join private.blocked_avatar_objects b on b.name = o.name");
    expect(fixes).toContain("where o.bucket_id = 'avatars'$p$::text;");
    // S6 a81b342: copied_original rules and the list order, copied exactly.
    expect(fixes).toContain("and to_regprocedure('private.avatars_object_linked(text)') is not null");
    expect(fixes).toContain("and a.attname = 'copied_at' and not a.attisdropped");
    expect(fixes).toContain('and public.storage_public_url() is not null');
    expect(fixes).toContain("where c.object_name = o.name and (c.copied_at is null or c.copied_at >= now() - interval '7 days')");
    expect(fixes).toContain('and not private.avatars_object_linked(o.name)');
    expect(fixes).toContain('limit 100)$p$::text;');
    expect(fixes).toContain("order by case h.reason when 'removed' then 0 when 'blocked' then 1 when 'staged' then 2");
    expect(fixes).toContain("when 'copied_original' then 4 else 3 end, 1, 2");
  });
  it('unticking Sample on a business sends approved items back to review (Walter, 2026-11-28)', () => {
    expect(fixes).toContain('create or replace function private.listing_sample_follow()');
    expect(fixes).toContain("status = case when old.is_sample and not new.is_sample and l.status = 'approved'");
  });
  it('both migrations stay under 60 KB', () => {
    expect(Buffer.byteLength(main, 'utf8')).toBeLessThan(60 * 1024);
    expect(Buffer.byteLength(fixes, 'utf8')).toBeLessThan(60 * 1024);
  });
  it('only the review function approves or rejects, and the Shop is the fixed identity', () => {
    expect(fixes).toContain("raise exception 'marketplace:review_only'");
    expect(fixes).toContain('create trigger listings_guard_delete');
    expect(fixes).toContain('create trigger listing_variants_deleted');
    expect(main).toContain("or (p.business_type = 'merch' and coalesce(pf.role = 'admin', false))");
    expect(main).not.toMatch(/not valid/i);
  });
  it('the SQL trims the same white space as listingTrim', () => {
    const bs = String.fromCharCode(92);
    const set = `[ ${bs}t${bs}n${bs}r${bs}v${bs}f${bs}u00a0]`;
    expect(main).toContain(`regexp_replace(p, '^${set}+|${set}+$', '', 'g')`);
  });
});

describe('checks', () => {
  it('trims like the SQL', () => {
    const nbsp = String.fromCharCode(0xa0);
    const em = String.fromCharCode(0x2003);
    expect(listingTrim(`\t\n\r\v\f${nbsp} x y ${nbsp}`)).toBe('x y');
    expect(listingTrim(`${em}x`)).toBe(`${em}x`);
    expect(specsOk([{ key: `${nbsp}\t`, value: 'x' }])).toBe(false);
    expect(variantOptionsOk({ size: '\n' })).toBe(false);
  });
  it('categories', () => {
    expect(isMarketplaceCategory('curios')).toBe(true);
    expect(isMarketplaceCategory('curio_shop')).toBe(false);
    expect(isMarketplaceCategory(3)).toBe(false);
  });
  it('specs', () => {
    expect(specsOk([])).toBe(true);
    expect(specsOk([{ key: 'Weight', value: '1.2 kg' }])).toBe(true);
    expect(specsOk([{ key: 'Weight' }])).toBe(false);
    expect(specsOk([{ key: 'Weight', value: '1 kg', extra: 'x' }])).toBe(false);
    expect(specsOk([{ key: ' ', value: 'x' }])).toBe(false);
    expect(specsOk([{ key: 'k'.repeat(41), value: 'x' }])).toBe(false);
    expect(specsOk([{ key: ' ' + 'k'.repeat(40), value: 'x' }])).toBe(false);
    expect(specsOk([{ key: 'k'.repeat(40), value: 'x' }])).toBe(true);
    expect(specsOk([{ key: 'k', value: 'v'.repeat(121) }])).toBe(false);
    expect(specsOk(Array.from({ length: 21 }, (_, i) => ({ key: `k${i}`, value: 'v' })))).toBe(false);
    expect(specsOk({})).toBe(false);
  });
  it('cleanSpecs trims, drops empty rows and refuses half rows', () => {
    expect(cleanSpecs([{ key: ' Weight ', value: ' 1 kg ' }, { key: '', value: '' }])).toEqual([{ key: 'Weight', value: '1 kg' }]);
    expect(cleanSpecs([{ key: 'Weight', value: '' }])).toBeNull();
    expect(cleanSpecs(Array.from({ length: 21 }, (_, i) => ({ key: `k${i}`, value: 'v' })))).toBeNull();
  });
  it('variant options', () => {
    expect(variantOptionsOk({})).toBe(true);
    expect(variantOptionsOk({ size: 'M', colour: 'Red' })).toBe(true);
    expect(variantOptionsOk({ weight: '1 kg' })).toBe(false);
    expect(variantOptionsOk({ size: 3 })).toBe(false);
    expect(variantOptionsOk({ size: '' })).toBe(false);
    expect(variantOptionsOk([])).toBe(false);
  });
  it('error codes', () => {
    expect(marketplaceErrorCode('ERROR: marketplace:too_many_variants')).toBe('too_many_variants');
    expect(marketplaceErrorCode('ERROR: marketplace:too_many')).toBe('too_many');
    expect(marketplaceErrorCode(null)).toBe('generic');
  });
  it('banned goods: placeholder until legal approves, English and Kiswahili', () => {
    expect(BANNED_GOODS_PLACEHOLDER).toBe(true);
    expect(new Set(bannedGoods.map((b) => b.id)).size).toBe(bannedGoods.length);
    for (const b of bannedGoods) {
      expect(b.en.length).toBeGreaterThan(0);
      expect(b.sw.length).toBeGreaterThan(0);
      expect(b.en).not.toMatch(/[A-Z]{3,}/);
    }
  });
});
