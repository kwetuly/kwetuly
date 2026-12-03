import { currencyForCountry, currencyForLocale, isDisplayCurrency, type DisplayCurrency } from '@kwetuly/shared';

// The visitor's currency for the "about" estimate (slice S49, design section 12.3), kept in the kw_cur
// cookie. The proxy sets it once from Vercel's x-vercel-ip-country header (else the browser language's
// region); "Show prices in" changes it in the browser. Not a secret and not personal data: just a
// currency code, readable by the page script (not httpOnly). Pages stay cacheable because the estimate
// is drawn in the browser. Used by the proxy (server) and by local-estimate.tsx (browser): no imports
// that only work on one side.

export const CURRENCY_COOKIE = 'kw_cur';
/** 180 days: long enough to remember a choice, short enough to follow a visitor who moved. */
export const CURRENCY_COOKIE_MAX_AGE = 60 * 60 * 24 * 180;
/** Fired on window after "Show prices in" changes the cookie, so every estimate on the page updates. */
export const CURRENCY_EVENT = 'kw-currency';

/** A cookie value we accept: one of the display currencies (TZS or a rate currency), else null. */
export function parseCurrencyCookie(value: string | null | undefined): DisplayCurrency | null {
  const code = (value ?? '').trim().toUpperCase();
  return isDisplayCurrency(code) ? code : null;
}

/**
 * The first guess for a visitor without the cookie: the country Vercel saw, else the region of the
 * best-ranked Accept-Language tag that has one ("de-DE" -> EUR). Null when neither gives a currency.
 */
export function guessCurrency(country: string | null | undefined, acceptLanguage: string | null | undefined): DisplayCurrency | null {
  const byCountry = currencyForCountry(country);
  if (byCountry) return byCountry;
  const tags = (acceptLanguage ?? '')
    .split(',')
    .map((part) => {
      const [tag, q] = part.trim().split(';q=');
      return { tag, q: q ? Number(q) : 1 };
    })
    .filter((t) => t.tag && Number.isFinite(t.q))
    .sort((a, b) => b.q - a.q);
  for (const { tag } of tags) {
    const byLocale = currencyForLocale(tag);
    if (byLocale) return byLocale;
  }
  return null;
}

/** Browser only: the currency in document.cookie, or null. */
export function readCurrencyCookie(): DisplayCurrency | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${CURRENCY_COOKIE}=`));
  return parseCurrencyCookie(match ? decodeURIComponent(match.slice(CURRENCY_COOKIE.length + 1)) : null);
}

/** Browser only: save the visitor's choice and tell every estimate on the page. */
export function writeCurrencyCookie(currency: DisplayCurrency) {
  if (typeof document === 'undefined') return;
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CURRENCY_COOKIE}=${currency}; Path=/; Max-Age=${CURRENCY_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(CURRENCY_EVENT));
}
