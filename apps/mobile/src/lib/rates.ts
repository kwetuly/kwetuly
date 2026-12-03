import { useEffect, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLocales } from 'expo-localization';
import { currencyForCountry, isDisplayCurrency, parseRateRows, type CurrentRate, type DisplayCurrency } from '@kwetuly/shared';
import { useFeatureOn } from '@/lib/features';
import { supabase } from '@/lib/supabase';

// Rates and the visitor's currency for the grey "about" estimate (slice S49, design section 12.3).
// Display only: nobody pays in these rates. public.current_rates() is empty when feature.local_prices
// is off; the app also hides estimates with the same switch.

/** public.current_rates(), kept for an hour; the last answer stays usable for a day while offline. */
export function useCurrentRates() {
  const on = useFeatureOn('local_prices');
  const queryClient = useQueryClient();
  // Switch off: forget the rates kept from before, so nothing old comes back when it is switched on.
  useEffect(() => {
    if (!on) queryClient.removeQueries({ queryKey: ['current_rates'] });
  }, [on, queryClient]);
  const query = useQuery({
    queryKey: ['current_rates'],
    queryFn: async (): Promise<CurrentRate[]> => {
      const { data, error } = await supabase.rpc('current_rates');
      if (error) throw new Error(error.message);
      return parseRateRows(data);
    },
    enabled: on,
    staleTime: 60 * 60_000,
    gcTime: 24 * 60 * 60_000,
    networkMode: 'offlineFirst',
  });
  // With the switch off there are no rates, whatever is still in the cache.
  return { ...query, data: on ? query.data : undefined };
}

const STORAGE_KEY = 'kwetuly.currency';
const listeners = new Set<() => void>();
let chosen: DisplayCurrency | null | undefined;

// Saved choice first, then the phone's own currency or region (expo-localization), else none: then
// the visitor sees TZS and USD only.
function initialCurrency(): DisplayCurrency | null {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (isDisplayCurrency(saved)) return saved;
  } catch {
    // No storage: fall back to the phone's settings.
  }
  const first = getLocales()[0];
  if (isDisplayCurrency(first?.currencyCode)) return first.currencyCode;
  return currencyForCountry(first?.regionCode);
}

function snapshot(): DisplayCurrency | null {
  if (chosen === undefined) chosen = initialCurrency();
  return chosen;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The visitor's currency for estimates (TZS means "TZS and USD only"). */
export function useDisplayCurrency(): DisplayCurrency | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** "Show prices in": saved on the phone and used by every estimate at once. */
export function setDisplayCurrency(currency: DisplayCurrency) {
  chosen = currency;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, currency);
  } catch {
    // Kept for this session only.
  }
  listeners.forEach((l) => l());
}
