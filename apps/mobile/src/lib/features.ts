import { useQuery } from '@tanstack/react-query';
import { isFeatureOn, parseFeatureRows, type FeatureMap } from '@kwetuly/shared';
import { supabase } from '@/lib/supabase';

// Feature switches (public site_settings rows feature.<id> = {"on": bool}), the same rule as the website
// and the database: a missing or broken row reads as off. Switches change rarely, so the answer is kept
// for 5 minutes and the last one is kept while the phone is offline. Screens hide with this; the database
// still refuses writes behind a switch that is off. No admin screen or team preview in the app: switches
// change on the web.

export async function getFeatures(): Promise<FeatureMap> {
  const { data, error } = await supabase.from('site_settings').select('key, value').like('key', 'feature.%').limit(500);
  if (error) throw new Error(error.message);
  return parseFeatureRows(data as { key: string; value: unknown }[]);
}

export function useFeatures() {
  return useQuery({
    queryKey: ['features'],
    queryFn: getFeatures,
    staleTime: 5 * 60_000,
    gcTime: 24 * 60 * 60_000,
    networkMode: 'offlineFirst',
  });
}

/** False while loading or on error (fail closed). */
export function useFeatureOn(id: string): boolean {
  const { data } = useFeatures();
  return !!data && isFeatureOn(data, id);
}

export type SwitchState = 'loading' | 'error' | 'off' | 'on';

/**
 * A switch for screens that must not say "not open" while the switches are still loading or could not be
 * read (S13, QA M6): 'loading', 'error' (offer Retry), 'off' or 'on'.
 */
export function useSwitch(id: string): { state: SwitchState; retry: () => void } {
  const query = useFeatures();
  const state: SwitchState = query.data ? (isFeatureOn(query.data, id) ? 'on' : 'off') : query.isError ? 'error' : 'loading';
  return { state, retry: () => void query.refetch() };
}
