import { describe, expect, it } from 'vitest';
import type { CurrentRate } from './currencies';
import { localEstimate, parseRateRows } from './local-estimate';

// Round test values only, not real rates.
const ROWS: CurrentRate[] = [
  { currency: 'USD', tzs_per_unit: 2500, source: 'bot', source_name: 'Bank of Tanzania', source_url: 'https://www.bot.go.tz/', rate_date: '2026-11-27' },
  { currency: 'EUR', tzs_per_unit: '3000', source: 'bot', source_name: 'Bank of Tanzania', source_url: 'https://www.bot.go.tz/', rate_date: '2026-11-27' },
  { currency: 'PLN', tzs_per_unit: 600, source: 'admin', source_name: ' National Bank of Poland ', source_url: null, rate_date: '2026-11-26' },
];

describe('localEstimate', () => {
  it('gives the amount with the source and date', () => {
    expect(localEstimate(150_000, 'TZS', 'EUR', ROWS)).toEqual({ amount: 50, currency: 'EUR', source: 'bot', sourceName: null, rateDate: '2026-11-27' });
    expect(localEstimate(60, 'USD', 'EUR', ROWS)?.amount).toBe(50);
  });

  it('uses an override with its source name', () => {
    expect(localEstimate(60_000, 'TZS', 'PLN', ROWS)).toEqual({ amount: 100, currency: 'PLN', source: 'admin', sourceName: 'National Bank of Poland', rateDate: '2026-11-26' });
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
