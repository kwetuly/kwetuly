import 'server-only';
import { createClient } from './supabase/server';

// The guide page and businesses a signed-in person may sell as (slice S13). Reads with their own session;
// the database decides again on every write (private.listing_is_mine, seller approved, not the Shop).
export type MySeller = { kind: 'guide' | 'provider'; id: string; name: string; approved: boolean };

export async function getMySellers(userId: string): Promise<MySeller[]> {
  const supabase = await createClient();
  const [guides, providers] = await Promise.all([
    supabase.from('guides').select('id, display_name, verification_status').eq('owner_id', userId).limit(5),
    supabase.from('providers').select('id, business_name, verification_status').eq('owner_id', userId).eq('is_sample', false).limit(20),
  ]);
  if (guides.error || providers.error) throw new Error('sellers could not be read');
  return [
    ...((guides.data ?? []) as { id: string; display_name: string; verification_status: string }[]).map((g) => ({ kind: 'guide' as const, id: g.id, name: g.display_name, approved: g.verification_status === 'approved' })),
    ...((providers.data ?? []) as { id: string; business_name: string; verification_status: string }[]).map((p) => ({ kind: 'provider' as const, id: p.id, name: p.business_name, approved: p.verification_status === 'approved' })),
  ];
}

/** Turns a database error into the code the page shows ('marketplace:<code>' or 'media:<code>'). */
export function errorParam(message: string | null | undefined): string {
  const m = /(marketplace|media):([a-z_]+)/.exec(message ?? '');
  return m ? `${m[1]}:${m[2]}` : 'marketplace:generic';
}

/** Only codes of that shape are read back from the address bar. */
export function readErrorParam(value: unknown): string | null {
  return typeof value === 'string' && /^(marketplace|media|input|submit):[a-z_]{2,40}$/.test(value) ? value : null;
}
