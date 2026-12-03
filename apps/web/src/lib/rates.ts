import 'server-only';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { cacheLife, cacheTag } from 'next/cache';
import { parseRateRows, type CurrentRate } from '@kwetuly/shared';

// public.current_rates() for the grey "about" estimate (slice S49, design 12.3). No session: the same
// answer for everyone, cached for minutes under the 'rates' tag (new fetches show within about 5 minutes); the admin rates screen refreshes the
// tag after every change. Display only: nothing is charged in these rates. current_rates() is empty
// when feature.local_prices is off.

export const RATES_CACHE_TAG = 'rates';

export async function loadCurrentRates(): Promise<CurrentRate[]> {
  'use cache';
  cacheTag(RATES_CACHE_TAG);
  cacheLife('minutes');
  const supabase = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
  const { data, error } = await supabase.rpc('current_rates');
  // Throwing keeps a failed read out of the cache.
  if (error) throw new Error('rates could not be read');
  return parseRateRows(data);
}
