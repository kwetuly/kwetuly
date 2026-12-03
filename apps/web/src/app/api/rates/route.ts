import { connection } from 'next/server';
import type { CurrentRate } from '@kwetuly/shared';
import { featureOn } from '@/lib/features';
import { loadCurrentRates } from '@/lib/rates';

// GET /api/rates: public.current_rates() as JSON, for the grey "about" estimate drawn in the browser
// (components/local-estimate.tsx), so pages with prices stay cacheable (slice S49, design 12.3).
// Cached for about 5 minutes (here and in lib/rates.ts, tag 'rates'). Behind the local_prices switch here and in the
// database. A failed read answers 503 with no rows and is not cached, so the page shows no estimate.

export async function GET() {
  await connection();
  let rates: CurrentRate[];
  try {
    rates = (await featureOn('local_prices')) ? await loadCurrentRates() : [];
  } catch {
    return Response.json({ rates: [] }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  return Response.json(
    { rates },
    { headers: { 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=60' } },
  );
}
