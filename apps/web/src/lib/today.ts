import { cacheLife } from 'next/cache';
import { tanzaniaToday } from '@kwetuly/shared';

async function todayIso(): Promise<string> {
  'use cache';
  cacheLife('hours');
  return new Date().toISOString().slice(0, 10);
}

async function darIso(): Promise<string> {
  'use cache';
  cacheLife('hours');
  return tanzaniaToday();
}

/**
 * Today in Dar es Salaam as YYYY-MM-DD (for "valid until" dates, such as a licence in the badge
 * rule), cached for an hour so pages can still be prerendered.
 */
export async function tanzaniaDay(): Promise<string> {
  return darIso();
}

/** Today's date at midnight UTC, cached for an hour so pages that compare dates can still be prerendered. */
export async function today(): Promise<Date> {
  return new Date(await todayIso());
}
