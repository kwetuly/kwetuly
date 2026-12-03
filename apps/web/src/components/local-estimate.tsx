'use client';

import { useId, useState, useSyncExternalStore } from 'react';
import { Info } from 'lucide-react';
import {
  LOCALE_TAGS,
  RATE_CURRENCIES,
  estimateSourceText,
  fillText,
  localEstimate,
  parseRateRows,
  ratesText,
  type CurrentRate,
  type DisplayCurrency,
  type Locale,
  type PriceCurrency,
} from '@kwetuly/shared';
import { CURRENCY_EVENT, readCurrencyCookie, writeCurrencyCookie } from '@/lib/currency-cookie';

// The grey "about" line beside a TZS or USD price (slice S49, design section 12.3), for example
// "TZS 150,000" then "about EUR 51". Display only: it is never what anyone pays, and it never replaces
// the price. Drawn in the browser from /api/rates and the kw_cur cookie, so the page around it stays
// cacheable. Shows nothing while loading, on a slow or failed request, when the visitor's currency is
// TZS or USD (or unknown), when the local_prices switch is off (the route answers no rows), or when
// there is no current rate. PLN only ever comes from an admin override. Each price screen's own slice
// places it beside its prices.

// One request at a time, shared by every estimate on the page. A failed request is forgotten, so the
// next estimate that mounts (for example after moving to another page) asks again.
let rows: CurrentRate[] | null = null;
let request: Promise<void> | null = null;
const listeners = new Set<() => void>();

function loadRates() {
  if (request || (rows && rows.length > 0)) return;
  request = fetch('/api/rates', { headers: { Accept: 'application/json' } })
    .then(async (res) => {
      if (!res.ok) throw new Error('rates');
      rows = parseRateRows(await res.json());
    })
    .catch(() => {
      rows = [];
    })
    .finally(() => {
      request = null;
      listeners.forEach((l) => l());
    });
}

function subscribeRates(listener: () => void) {
  listeners.add(listener);
  loadRates();
  return () => {
    listeners.delete(listener);
  };
}

function subscribeCurrency(listener: () => void) {
  window.addEventListener(CURRENCY_EVENT, listener);
  return () => window.removeEventListener(CURRENCY_EVENT, listener);
}

const serverNull = () => null;

function useRates() {
  return useSyncExternalStore(subscribeRates, () => rows, serverNull);
}

function useCurrency() {
  return useSyncExternalStore(subscribeCurrency, readCurrencyCookie, serverNull);
}

const tagFor = (locale: string) => LOCALE_TAGS[locale as Locale] ?? 'en';

function formatDate(rateDate: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(tagFor(locale), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${rateDate}T00:00:00Z`));
  } catch {
    return rateDate;
  }
}

export function LocalEstimate({ amount, currency, locale, className = '' }: { amount: number; currency: PriceCurrency; locale: string; className?: string }) {
  const rates = useRates();
  const to = useCurrency();
  const [open, setOpen] = useState(false);
  const noteId = useId();
  const t = ratesText(locale);
  const estimate = rates ? localEstimate(amount, currency, to, rates) : null;
  if (!estimate) return null;

  // Below 10 units the estimate keeps one decimal.
  const figure = new Intl.NumberFormat(tagFor(locale), { maximumFractionDigits: estimate.amount < 10 ? 1 : 0 }).format(estimate.amount);
  const sourceLine = estimateSourceText(estimate, t, (d) => formatDate(d, locale));

  return (
    <span className={`flex flex-wrap items-center gap-x-1 text-sm text-muted ${className}`}>
      <span title={sourceLine}>{fillText(t.about, { amount: `${estimate.currency} ${figure}` })}</span>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={noteId}
        aria-label={t.details}
        title={sourceLine}
        className="-my-3 inline-flex size-11 items-center justify-center rounded-[5px] text-muted hover:text-charcoal"
      >
        <Info size={16} aria-hidden />
      </button>
      <span id={noteId} hidden={!open} className="basis-full space-y-2 pt-1">
        <span className="block">{sourceLine}</span>
        <CurrencyPicker locale={locale} />
      </span>
    </span>
  );
}

/**
 * "Show prices in": the visitor's currency for every estimate on the site (kw_cur cookie). "TZS and USD
 * only" turns estimates off; the picker in the footer stays, so it can always be changed back. Currency
 * names come from the browser (Intl), so none is typed in here.
 */
export function CurrencyPicker({ locale, tone = 'light' }: { locale: string; tone?: 'light' | 'dark' }) {
  const t = ratesText(locale);
  const id = useId();
  const current = useCurrency();
  const value = !current || current === 'USD' ? 'TZS' : current;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([tagFor(locale)], { type: 'currency' });
  } catch {
    names = null;
  }
  const options = RATE_CURRENCIES.filter((c) => c !== 'USD').map((code) => {
    let name: string | undefined;
    try {
      name = names?.of(code);
    } catch {
      name = undefined;
    }
    return { code, label: name && name !== code ? `${code}, ${name}` : code };
  });
  return (
    <span className="flex flex-wrap items-center gap-2">
      <label htmlFor={id} className={`font-semibold ${tone === 'dark' ? 'text-white' : 'text-charcoal'}`}>{t.showPricesIn}</label>
      <select
        id={id}
        value={value}
        onChange={(e) => writeCurrencyCookie(e.target.value as DisplayCurrency)}
        className="min-h-11 max-w-full rounded-[5px] border border-line bg-white px-2 py-1 text-sm text-charcoal"
      >
        <option value="TZS">{t.onlyTzsUsd}</option>
        {options.map((o) => (
          <option key={o.code} value={o.code}>{o.label}</option>
        ))}
      </select>
    </span>
  );
}
