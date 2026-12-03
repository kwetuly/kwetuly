import { describe, expect, it } from 'vitest';
import type { CurrentRate } from './currencies';
import { ratesText } from './dictionaries/rates';
import { CURRENCY_NAMES_EN, currencyLabel, estimateSourceText, isThousandsComma, localEstimate, normalizeRateInput, parseRateRows } from './local-estimate';
import { RATE_CURRENCIES } from './currencies';

describe('currencyLabel', () => {
  it('has an English name for every allowed currency', () => {
    for (const code of RATE_CURRENCIES) expect(CURRENCY_NAMES_EN[code].length).toBeGreaterThan(2);
  });

  it('falls back to the English name when Intl.DisplayNames is missing', () => {
    const real = Intl.DisplayNames;
    try {
      (Intl as { DisplayNames?: unknown }).DisplayNames = undefined;
      expect(currencyLabel('EUR', 'de')).toBe('EUR, Euro');
      expect(currencyLabel('XXX', 'de')).toBe('XXX');
    } finally {
      (Intl as { DisplayNames?: unknown }).DisplayNames = real;
    }
    expect(currencyLabel('JPY', 'en')).toMatch(/^JPY, /);
  });
});

// Round test values only, not real rates.
const ROWS: CurrentRate[] = [
  { currency: 'USD', tzs_per_unit: 2500, source: 'bot', source_name: 'Bank of Tanzania', source_url: 'https://www.bot.go.tz/', rate_date: '2026-11-25' },
  { currency: 'EUR', tzs_per_unit: '3000', source: 'bot', source_name: 'Bank of Tanzania', source_url: 'https://www.bot.go.tz/', rate_date: '2026-11-27' },
  { currency: 'PLN', tzs_per_unit: 600, source: 'admin', source_name: ' National Bank of Poland ', source_url: null, rate_date: '2026-11-26' },
];
const t = ratesText('en');
const iso = (d: string) => d;

describe('localEstimate', () => {
  it('gives the amount with the source and date', () => {
    expect(localEstimate(150_000, 'TZS', 'EUR', ROWS)).toEqual({ amount: 50, currency: 'EUR', source: 'bot', sourceName: null, rateDate: '2026-11-27', usd: null });
    const fromUsd = localEstimate(60, 'USD', 'EUR', ROWS);
    expect(fromUsd?.amount).toBe(50);
    expect(fromUsd?.usd).toEqual({ source: 'bot', sourceName: null, rateDate: '2026-11-25' });
  });

  it('never shows decimals for currencies with large numbers (JPY and similar)', () => {
    const jpy: CurrentRate[] = [...ROWS, { currency: 'JPY', tzs_per_unit: 20, source: 'bot', source_name: 'Bank of Tanzania', source_url: null, rate_date: '2026-11-27' }];
    expect(localEstimate(110, 'TZS', 'JPY', jpy)?.amount).toBe(6);
    expect(Number.isInteger(localEstimate(130, 'TZS', 'JPY', jpy)?.amount)).toBe(true);
  });

  it('keeps one decimal below 10 units', () => {
    expect(localEstimate(7_500, 'TZS', 'EUR', ROWS)?.amount).toBe(2.5);
    expect(localEstimate(29_000, 'TZS', 'EUR', ROWS)?.amount).toBe(9.7);
    expect(localEstimate(31_000, 'TZS', 'EUR', ROWS)?.amount).toBe(10);
  });

  it('uses an override with its source name', () => {
    expect(localEstimate(60_000, 'TZS', 'PLN', ROWS)).toEqual({ amount: 100, currency: 'PLN', source: 'admin', sourceName: 'National Bank of Poland', rateDate: '2026-11-26', usd: null });
  });

  it('never shows PLN from anything but an override', () => {
    const bot = ROWS.map((r) => (r.currency === 'PLN' ? { ...r, source: 'bot' as const } : r));
    expect(localEstimate(60_000, 'TZS', 'PLN', bot)).toBeNull();
  });

  it('shows nothing without a currency, for TZS or USD, or without a rate', () => {
    expect(localEstimate(150_000, 'TZS', null, ROWS)).toBeNull();
    expect(localEstimate(150_000, 'TZS', 'TZS', ROWS)).toBeNull();
    expect(localEstimate(150_000, 'TZS', 'USD', ROWS)).toBeNull();
    expect(localEstimate(150_000, 'TZS', 'GBP', ROWS)).toBeNull();
    expect(localEstimate(150_000, 'TZS', 'EUR', [])).toBeNull();
    expect(localEstimate(60, 'USD', 'EUR', ROWS.filter((r) => r.currency !== 'USD'))).toBeNull();
    expect(localEstimate(0, 'TZS', 'EUR', ROWS)).toBeNull();
  });
});

describe('estimateSourceText', () => {
  it('names the Bank of Tanzania, with the older date for a USD price', () => {
    expect(estimateSourceText(localEstimate(150_000, 'TZS', 'EUR', ROWS)!, t, iso)).toBe('Estimate from Bank of Tanzania rates of 2026-11-27. You pay in TZS or USD.');
    expect(estimateSourceText(localEstimate(60, 'USD', 'EUR', ROWS)!, t, iso)).toBe('Estimate from Bank of Tanzania rates of 2026-11-25. You pay in TZS or USD.');
  });

  it('names an override source, and both rates when two are used', () => {
    expect(estimateSourceText(localEstimate(60_000, 'TZS', 'PLN', ROWS)!, t, iso)).toBe(
      'Estimate from a National Bank of Poland rate of 2026-11-26, entered by Kwetuly. You pay in TZS or USD.',
    );
    expect(estimateSourceText(localEstimate(24, 'USD', 'PLN', ROWS)!, t, iso)).toBe(
      'Estimate from two rates: National Bank of Poland (entered by Kwetuly) for PLN and Bank of Tanzania for USD; the older one is from 2026-11-25. You pay in TZS or USD.',
    );
  });

  it('falls back to "a rate set by Kwetuly" without a source name', () => {
    const unnamed = ROWS.map((r) => (r.currency === 'PLN' ? { ...r, source_name: ' ' } : r));
    expect(estimateSourceText(localEstimate(60_000, 'TZS', 'PLN', unnamed)!, t, iso)).toBe('Estimate from a rate set by Kwetuly on 2026-11-26. You pay in TZS or USD.');
    expect(estimateSourceText(localEstimate(24, 'USD', 'PLN', unnamed)!, t, iso)).toContain('a rate set by Kwetuly for PLN');
  });
});

describe('normalizeRateInput', () => {
  it('reads one comma as the decimal separator', () => {
    expect(normalizeRateInput('2932,59')).toBe('2932.59');
    expect(normalizeRateInput(' 2932.5915 ')).toBe('2932.5915');
    expect(normalizeRateInput('680')).toBe('680');
  });

  it('refuses more than one separator and other input', () => {
    expect(normalizeRateInput('1,234.5')).toBeNull();
    expect(normalizeRateInput('2.932,59')).toBeNull();
    expect(normalizeRateInput('1,234,567')).toBeNull();
  });

  it('refuses a comma with exactly 3 digits after it (maybe a thousands separator)', () => {
    expect(normalizeRateInput('2,550')).toBeNull();
    expect(normalizeRateInput('8,012')).toBeNull();
    expect(isThousandsComma('2,550')).toBe(true);
    expect(isThousandsComma('8,012')).toBe(true);
    expect(isThousandsComma('2932,59')).toBe(false);
    expect(isThousandsComma('2550')).toBe(false);
    // 1, 2 or 4 to 6 digits after the comma are still read as decimals.
    expect(normalizeRateInput('16,8')).toBe('16.8');
    expect(normalizeRateInput('16,8142')).toBe('16.8142');
    expect(normalizeRateInput('0,620700')).toBe('0.620700');
    expect(normalizeRateInput('0')).toBeNull();
    expect(normalizeRateInput('-5')).toBeNull();
    expect(normalizeRateInput('1.1234567')).toBeNull();
    expect(normalizeRateInput('')).toBeNull();
  });
});

describe('parseRateRows', () => {
  it('keeps only well-formed allow-listed rows', () => {
    const rows = parseRateRows({
      rates: [
        ...ROWS,
        { currency: 'GOLD', tzs_per_unit: 1, source: 'bot', rate_date: '2026-11-27' },
        { currency: 'GBP', tzs_per_unit: -1, source: 'bot', rate_date: '2026-11-27' },
        { currency: 'GBP', tzs_per_unit: 1, source: 'other', rate_date: '2026-11-27' },
        { currency: 'GBP', tzs_per_unit: 1, source: 'bot', rate_date: 'yesterday' },
        { currency: 'GBP', tzs_per_unit: 1, source: 'bot', rate_date: '2026-11-27', source_url: 'http://x' },
        null,
      ],
    });
    expect(rows.map((r) => r.currency)).toEqual(['USD', 'EUR', 'PLN', 'GBP']);
    expect(rows[1].tzs_per_unit).toBe(3000);
    expect(rows[3].source_url).toBeNull();
    expect(parseRateRows('nonsense')).toEqual([]);
  });
});
