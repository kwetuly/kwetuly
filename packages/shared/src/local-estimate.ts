// The "about" estimate shown beside a TZS or USD price (slice S49, design section 12.3), shared by the
// website and the app. Display only: what anyone pays is always the TZS or USD price itself.
import { estimateLocal, isRateCurrency, OVERRIDE_ONLY_CURRENCIES, ratesByCurrency, type CurrentRate, type PriceCurrency } from './currencies';
import type { RatesText } from './dictionaries/rates';
import { fillText } from './dictionaries/verification';

export type RateSource = {
  /** The Bank of Tanzania, or an override entered by Kwetuly. */
  source: 'bot' | 'admin';
  /** Override only: the named source, for example "National Bank of Poland". */
  sourceName: string | null;
  /** The rate's date (YYYY-MM-DD). */
  rateDate: string;
};

export type LocalEstimate = RateSource & {
  /** Amount in the visitor's currency: one decimal below 10 units, else rounded as roundEstimate. */
  amount: number;
  currency: string;
  /** A USD price also uses the USD rate: its source and date (null for a TZS price). */
  usd: RateSource | null;
};

const OVERRIDE_ONLY: ReadonlySet<string> = new Set(OVERRIDE_ONLY_CURRENCIES);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function sourceOf(row: CurrentRate | undefined): RateSource | null {
  if (!row || (row.source !== 'bot' && row.source !== 'admin') || typeof row.rate_date !== 'string' || !DATE.test(row.rate_date)) return null;
  const name = row.source === 'admin' && typeof row.source_name === 'string' ? row.source_name.trim() : '';
  return { source: row.source, sourceName: name || null, rateDate: row.rate_date };
}

/**
 * The estimate of `amount` (in TZS or USD) in the visitor's currency, with the source and date of every
 * rate used, or null when nothing should be shown: no currency, TZS or USD, no usable rate, or the
 * result is less than one unit. Rows are public.current_rates(). PLN (not on the Bank of Tanzania list)
 * only ever uses an admin override (Walter, 2026-11-27).
 */
export function localEstimate(
  amount: number,
  from: PriceCurrency,
  to: string | null | undefined,
  rows: readonly CurrentRate[] | null | undefined,
): LocalEstimate | null {
  if (!isRateCurrency(to) || to === 'USD' || !rows?.length) return null;
  const target = sourceOf(rows.find((r) => r.currency === to));
  if (!target) return null;
  if (OVERRIDE_ONLY.has(to) && target.source !== 'admin') return null;
  const usd = from === 'USD' ? sourceOf(rows.find((r) => r.currency === 'USD')) : null;
  if (from === 'USD' && !usd) return null;
  const usable = rows.filter((r) => !OVERRIDE_ONLY.has(r.currency) || r.source === 'admin');
  const rounded = estimateLocal(amount, from, to, usable);
  if (rounded === null) return null;
  // Below 10 units a whole number hides too much (EUR 3 could be 2.5 to 3.5): keep one decimal.
  const table = ratesByCurrency(usable);
  const raw = ((from === 'USD' ? amount * (table.get('USD') ?? 0) : amount) / (table.get(to) ?? Infinity));
  const value = raw < 10 ? Math.max(1, Math.round(raw * 10) / 10) : rounded;
  return { ...target, amount: value, currency: to, usd };
}

/**
 * The line shown on hover or tap: which rate (or rates, for a USD price) the estimate comes from, and
 * the date (the older one when two rates are used). `formatDate` turns YYYY-MM-DD into the visitor's
 * own date format.
 */
export function estimateSourceText(estimate: LocalEstimate, t: RatesText, formatDate: (isoDate: string) => string): string {
  const parts: RateSource[] = estimate.usd ? [estimate, estimate.usd] : [estimate];
  const oldest = parts.map((p) => p.rateDate).sort()[0];
  const date = formatDate(oldest);
  if (parts.every((p) => p.source === 'bot')) return fillText(t.fromBot, { date });
  if (!estimate.usd) {
    return estimate.sourceName ? fillText(t.fromOverride, { source: estimate.sourceName, date }) : fillText(t.fromKwetuly, { date });
  }
  const label = (p: RateSource) => (p.source === 'bot' ? t.bankName : p.sourceName ? fillText(t.enteredBy, { source: p.sourceName }) : t.kwetulyRate);
  return fillText(t.fromTwo, { first: label(estimate), currency: estimate.currency, second: label(estimate.usd), date });
}

/**
 * The admin's "TZS per 1 unit" as typed, made safe to save: spaces removed, and a single comma read as
 * the decimal separator ("2932,59" -> "2932.59"). More than one separator ("1,234.5", "2.932,59",
 * "1,234,567") is refused (null) rather than guessed. At most 12 digits before and 6 after the separator.
 */
export function normalizeRateInput(raw: string | null | undefined): string | null {
  const text = String(raw ?? '').replace(/\s/g, '');
  if ((text.match(/[.,]/g) ?? []).length > 1) return null;
  const value = text.replace(',', '.');
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(value) || !(Number(value) > 0)) return null;
  return value;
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
