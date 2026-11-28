import { describe, expect, it } from 'vitest';
import { safeProps } from './analytics';
import { commissionSplit, hasValidBadge } from './businesses';
import { DICTIONARIES, UX_TEXT } from './dictionaries';
import { isDisplayNameReservedError, isReservedDisplayName } from './display-name';
import { isGroupTripLimitError, isOrganiserPhone } from './group-trip-rules';
import { hasIdAndLicenceCheck, hasRecordedCheck } from './guide-checks';
import { PACKAGE_KINDS } from './packages';
import { filterTours, formatPrice, guideSpecialtiesForTour, readTourFilters, tourMatchesTheme, verifiedPrice, type Tour } from './tours';
import { TRIP_CATEGORIES } from './trips';

describe('analytics', () => {
  it('drops properties that could hold personal details', () => {
    expect(safeProps({ guide: 'amani', email: 'a@b.c', phone_number: '+255', full_name: 'X', message: 'hi', locale: 'en', skip: undefined })).toEqual({
      guide: 'amani',
      locale: 'en',
    });
  });
});

describe('dictionaries', () => {
  // Every language must have every key English has, so no screen ever shows a blank.
  const keysOf = (value: unknown, prefix = ''): string[] =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.entries(value).flatMap(([k, v]) => keysOf(v, `${prefix}${k}.`))
      : [prefix.slice(0, -1)];
  const english = keysOf(DICTIONARIES.en);

  for (const [locale, dictionary] of Object.entries(DICTIONARIES)) {
    it(`${locale} has every English key`, () => {
      const own = new Set(keysOf(dictionary));
      expect(english.filter((k) => !own.has(k))).toEqual([]);
    });
  }

  it('error-page texts exist in every language', () => {
    for (const texts of Object.values(UX_TEXT)) expect(Object.keys(texts).sort()).toEqual(Object.keys(UX_TEXT.en).sort());
  });
});

describe('tour prices', () => {
  const today = new Date('2026-10-15');
  const base = { price_from: 2450, price_currency: 'USD', price_verified_at: '2026-10-01', price_valid_until: '2026-12-31' };

  it('shows a verified, unexpired price', () => {
    expect(verifiedPrice(base, today)).toEqual({ amount: 2450, currency: 'USD' });
  });
  it('hides a price nobody verified', () => {
    expect(verifiedPrice({ ...base, price_verified_at: null }, today)).toBeNull();
  });
  it('hides an expired price', () => {
    expect(verifiedPrice({ ...base, price_valid_until: '2026-09-30' }, today)).toBeNull();
  });
  it('formats currencies', () => {
    expect(formatPrice(2450, 'USD')).toBe('$2,450');
    expect(formatPrice(450000, 'TZS')).toBe('TSh 450,000');
  });
});

describe('tour filters', () => {
  it('ignores unknown URL values and keeps old links working', () => {
    const params = new URLSearchParams('theme=nonsense&category=beach&signature=1&month=13&q=  serengeti ');
    expect(readTourFilters((k) => params.get(k) ?? undefined)).toMatchObject({ theme: 'coast', type: 'signature', month: undefined, q: '  serengeti ' });
  });

  const tour = (over: Partial<Tour>) =>
    ({
      title_en: 'Tour',
      title_sw: null,
      summary_en: '',
      start_from: 'Arusha',
      end_at: null,
      tour_operators: null,
      destinations: [],
      highlights: [],
      categories: ['safari'],
      kind: 'circuit',
      circuit: 'northern',
      tour_type: 'signature',
      travel_styles: [],
      accommodation: null,
      group_type: 'private',
      days: 5,
      best_months: [],
      ...over,
    }) as unknown as Tour;

  it('matches search words, theme and duration', () => {
    const tours = [tour({ title_en: 'Serengeti migration', days: 6 }), tour({ title_en: 'Kilimanjaro Machame', categories: ['mountain'], days: 7 })];
    expect(filterTours(tours, { q: 'serengeti' }).map((t) => t.title_en)).toEqual(['Serengeti migration']);
    expect(filterTours(tours, { theme: 'mountain' }).map((t) => t.title_en)).toEqual(['Kilimanjaro Machame']);
    expect(filterTours(tours, { duration: 'day' })).toEqual([]);
  });

  it('counts cycling tours as culture and matches cultural and day-trip guides', () => {
    const bike = tour({ categories: ['cultural', 'cycling'] });
    const onlyBike = tour({ categories: ['cycling'] });
    expect(tourMatchesTheme(onlyBike, 'cultural')).toBe(true);
    expect(tourMatchesTheme(onlyBike, 'safari')).toBe(false);
    expect(filterTours([bike, onlyBike, tour({})], { theme: 'cultural' })).toHaveLength(2);
    expect(guideSpecialtiesForTour(['cycling'])).toEqual(['cultural', 'day_trips']);
    const cycling = TRIP_CATEGORIES.find((c) => c.id === 'cycling');
    expect(cycling?.icon).toBe('bike');
    expect(cycling?.sw).toBeTruthy();
  });
});

describe('package kinds', () => {
  it('has the two host kinds labelled in every language', () => {
    for (const id of ['personal_host', 'investment_visit']) {
      const kind = PACKAGE_KINDS.find((k) => k.id === id);
      expect(kind).toBeDefined();
      for (const locale of ['en', 'sw', 'fr', 'it', 'de', 'pl', 'zh'] as const) expect(kind?.[locale]).toBeTruthy();
    }
  });
});

describe('business badge', () => {
  it('shows only while valid and when something was checked', () => {
    expect(hasValidBadge({ badge_checks: ['licence'], badge_valid_until: '2027-10-15' }, '2026-10-15')).toBe(true);
    expect(hasValidBadge({ badge_checks: ['licence'], badge_valid_until: '2026-10-14' }, '2026-10-15')).toBe(false);
    expect(hasValidBadge({ badge_checks: [], badge_valid_until: '2027-10-15' }, '2026-10-15')).toBe(false);
    expect(hasValidBadge({ badge_checks: ['photos'], badge_valid_until: null }, '2026-10-15')).toBe(false);
  });
});

describe('referral commission', () => {
  it('splits a sale by the agreement and pays nothing without one', () => {
    expect(commissionSplit(100000, { kwetuly_pct: 10, guide_pct: 5 })).toEqual({ kwetuly: 10000, guide: 5000 });
    expect(commissionSplit(100000, null)).toEqual({ kwetuly: 0, guide: 0 });
  });
});

describe('recorded guide checks', () => {
  const none = { identity_checked_at: null, licence_checked_at: null, first_aid_checked_at: null, first_aid_valid_until: null };
  const today = new Date('2026-11-08T12:00:00Z');
  it('needs at least one current check', () => {
    expect(hasRecordedCheck(none, today)).toBe(false);
    expect(hasRecordedCheck({ ...none, licence_checked_at: '2026-10-01' }, today)).toBe(true);
    expect(hasRecordedCheck({ ...none, first_aid_checked_at: '2026-10-01' }, today)).toBe(true);
    expect(hasRecordedCheck({ ...none, first_aid_checked_at: '2026-10-01', first_aid_valid_until: '2027-10-01' }, today)).toBe(true);
  });
  it('does not count an expired first-aid check', () => {
    expect(hasRecordedCheck({ ...none, first_aid_checked_at: '2024-10-01', first_aid_valid_until: '2026-10-31' }, today)).toBe(false);
  });
  it('"ID and licence checked" needs both checks', () => {
    expect(hasIdAndLicenceCheck({ ...none, identity_checked_at: '2026-10-01' })).toBe(false);
    expect(hasIdAndLicenceCheck({ ...none, licence_checked_at: '2026-10-01' })).toBe(false);
    // A variable, not an inline object: the extra first-aid field is fine at run time but not as a literal.
    const firstAidOnly = { ...none, first_aid_checked_at: '2026-10-01' };
    expect(hasIdAndLicenceCheck(firstAidOnly)).toBe(false);
    expect(hasIdAndLicenceCheck({ ...none, identity_checked_at: '2026-10-01', licence_checked_at: '2026-10-02' })).toBe(true);
    // A licence checked in Documents has a valid-until date (badge sync, S9): expired means no badge.
    const dated = { ...none, identity_checked_at: '2026-10-01', licence_checked_at: '2026-10-02', licence_valid_until: '2026-12-31' };
    expect(hasIdAndLicenceCheck(dated, '2026-12-31')).toBe(true);
    expect(hasIdAndLicenceCheck(dated, '2027-01-01')).toBe(false);
    expect(hasIdAndLicenceCheck(dated)).toBe(false);
    expect(hasRecordedCheck({ ...none, licence_checked_at: '2026-10-02', licence_valid_until: '2026-10-31' }, today)).toBe(false);
  });
});

describe('reserved display names', () => {
  it('refuses the brand name in any form', () => {
    for (const name of [
      'Kwetuly', 'kwetuly support', 'KWETULY Team', 'Kwe.tuly', 'kwetu_ly', 'Kwetu1y',
      'KwetuIy', // capital i
      'Kwetu ly', 'Kwetu\u00a0ly', // space, non-breaking space
      'Kw\u0435tuly', 'Kwetul\u0443', // Cyrillic e, Cyrillic u that looks like y
      '\uff2bwetuly', // fullwidth K
      'Kvvetuly', 'Kw\u00e9tuly', 'Kwe\u200btuly', 'Kwetu\u04cfy', '\u039a\u03c9etuly',
      'Kwetul\u00fd', 'Kwe tuly', 'Kwe-tuly Tours', 'K w e t u l y',
      'Rafrika', 'rafrika-help', 'Mr Rafr1ka', 'RafrikaTeam', 'Rafrlka', 'R\u0430frika', 'Safari-Rafrika', 'Ra.frika',
    ]) {
      expect(isReservedDisplayName(name), JSON.stringify(name)).toBe(true);
    }
  });
  it('allows ordinary names', () => {
    for (const name of ['Amani Mushi', 'Kwetu Lyimo', 'Kwetu-Lyimo', 'Kwetu.Lyimo', 'Kwetu Lyimo-Mushi', 'Nyumbani Kwetu Lyamba', 'Safarafrika Tours', 'Afrika Safaris', '', null, undefined, '\u674e\u660e', 'Zo\u00eb Kowalska']) {
      expect(isReservedDisplayName(name), String(name)).toBe(false);
    }
  });
  it('recognises the database error code', () => {
    expect(isDisplayNameReservedError({ message: 'display_name_reserved' })).toBe(true);
    expect(isDisplayNameReservedError({ message: 'other' })).toBe(false);
    expect(isDisplayNameReservedError(null)).toBe(false);
  });
});

describe('traveller group trip rules', () => {
  it('needs a full international number, as the database does', () => {
    expect(isOrganiserPhone('+255712345678')).toBe(true);
    expect(isOrganiserPhone('+4915112345678')).toBe(true);
    expect(isOrganiserPhone('0712345678')).toBe(false);
    expect(isOrganiserPhone('+255 712 345 678')).toBe(false);
    expect(isOrganiserPhone('+0712345678')).toBe(false);
    expect(isOrganiserPhone('+1234567')).toBe(false);
    expect(isOrganiserPhone(null)).toBe(false);
  });
  it('recognises the limit error', () => {
    expect(isGroupTripLimitError({ message: 'group_trip_limit' })).toBe(true);
    expect(isGroupTripLimitError({ message: 'other' })).toBe(false);
    expect(isGroupTripLimitError(null)).toBe(false);
  });
});
