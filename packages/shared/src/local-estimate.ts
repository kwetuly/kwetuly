// The "about" estimate shown beside a TZS or USD price (slice S49, design section 12.3), shared by the
// website and the app. Display only: what anyone pays is always the TZS or USD price itself.
import { estimateLocal, isRateCurrency, OVERRIDE_ONLY_CURRENCIES, type CurrentRate, type PriceCurrency } from './currencies';

export type LocalEstimate = {
  /** Rounded amount in the visitor's currency (see roundEstimate). */
  amount: number;
  currency: string;
  /** Where the visitor's currency rate came from: the Bank of Tanzania, or an override set by Kwetuly. */
  source: 'bot' | 'admin';
  /** Override only: the named source, for example "National Bank of Poland". */
  sourceName: string | null;
  /** The rate's date (YYYY-MM-DD). */
  rateDate: string;
};

const OVERRIDE_ONLY: ReadonlySet<string> = new Set(OVERRIDE_ONLY_CURRENCIES);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The estimate of `amount` (in TZS or USD) in the visitor's currency, with the rate's source and date,
 * or null when nothing should be shown: no currency, TZS or USD, no usable rate, or the result is less
 * than one unit. Rows are public.current_rates(). PLN (not on the Bank of Tanzania list) only ever uses
 * an admin override (Walter, 2026-11-27).
 */
export function localEstimate(
  amount: number,
  from: PriceCurrency,
  to: string | null | undefined,
  rows: readonly CurrentRate[] | null | undefined,
): LocalEstimate | null {
  if (!isRateCurrency(to) || to === 'USD' || !rows?.length) return null;
  const row = rows.find((r) => r.currency === to);
  if (!row || (row.source !== 'bot' && row.source !== 'admin') || typeof row.rate_date !== 'string' || !DATE.test(row.rate_date)) return null;
  if (OVERRIDE_ONLY.has(to) && row.source !== 'admin') return null;
  const usable = rows.filter((r) => !OVERRIDE_ONLY.has(r.currency) || r.source === 'admin');
  const value = estimateLocal(amount, from, to, usable);
  if (value === null) return null;
  const name = row.source === 'admin' && typeof row.source_name === 'string' ? row.source_name.trim() : '';
  return { amount: value, currency: to, source: row.source, sourceName: name || null, rateDate: row.rate_date };
}

/** The rows of /api/rates or current_rates(), keeping only well-formed ones. */
export function parseRateRows(value: unknown): CurrentRate[] {
  const list = Array.isArray(value) ? value : value && typeof value === 'object' && Array.isArray((value as { rates?: unknown }).rates) ? (value as { rates: unknown[] }).rates : [];
  const out: CurrentRate[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const rate = Number(r.tzs_per_unit);
    if (!isRateCurrency(r.currency) || !Number.isFinite(rate) || rate <= 0) continue;
    if (r.source !== 'bot' && r.source !== 'admin') continue;
    if (typeof r.rate_date !== 'string' || !DATE.test(r.rate_date)) continue;
    out.push({
      currency: r.currency,
      tzs_per_unit: rate,
      source: r.source,
      source_name: typeof r.source_name === 'string' ? r.source_name : null,
      source_url: typeof r.source_url === 'string' && r.source_url.startsWith('https://') ? r.source_url : null,
      rate_date: r.rate_date,
    });
  }
  return out;
}
