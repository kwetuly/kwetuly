'use server';

import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { isRateCurrency, isThousandsComma, normalizeRateInput } from '@kwetuly/shared';
import { defaultLocale, hasLocale } from '@/i18n/config';
import { getCurrentUser, isAdminSession } from '@/lib/auth';
import { RATES_CACHE_TAG } from '@/lib/rates';
import { createClient } from '@/lib/supabase/server';

// Exchange rates for the "about" estimate (slice S49; functions from migration
// 20261203030000_exchange_rates.sql, API in supabase/README-exchange-rates.md). Every call runs with the
// admin's own two-step session; the database checks private.is_admin() (aal2) again, validates every
// value and logs every change. Display only: nothing here charges or pays anyone.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function adminOnly(formData: FormData) {
  const value = String(formData.get('locale') ?? '');
  const locale = hasLocale(value) ? value : defaultLocale;
  const user = await getCurrentUser();
  if (!user || !(await isAdminSession(user))) redirect(`/${locale}`);
  return `/${locale}/admin/rates`;
}

// Only fixed codes go into the address; the page maps them to fixed texts.
function done(back: string, params: Record<string, string>, anchor: string): never {
  redirect(`${back}?${new URLSearchParams(params)}${anchor}`);
}

function code(message: string | undefined, sqlCode?: string): string {
  const m = message ?? '';
  if (sqlCode === '42501' || /two-step/i.test(m)) return 'not_admin';
  if (sqlCode === 'P0002' || /no (active override|suspect rate)/i.test(m)) return 'not_found';
  if (/currency/i.test(m)) return 'currency';
  if (/TZS per 1 unit/i.test(m)) return 'rate';
  if (/source name/i.test(m)) return 'source_name';
  if (/source link/i.test(m)) return 'source_url';
  if (/source date/i.test(m)) return 'rate_date';
  if (/valid until/i.test(m)) return 'valid_until';
  if (/note/i.test(m)) return 'note';
  return 'failed';
}

/** "Fetch now": calls the exchange-rates Edge Function from the server with the admin's own token. */
export async function fetchRatesNow(formData: FormData) {
  const back = await adminOnly(formData);
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) done(back, { e: 'not_admin' }, '#fetch');
  let status = 0;
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/exchange-rates`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        'Content-Type': 'application/json',
      },
      body: '{}',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
  } catch {
    done(back, { e: 'unreachable' }, '#fetch');
  }
  if (status === 202) done(back, { ok: 'fetch_started' }, '#fetch');
  if (status === 429) done(back, { e: 'too_soon' }, '#fetch');
  if (status === 403) done(back, { e: 'not_admin' }, '#fetch');
  if (status === 503) done(back, { e: 'not_configured' }, '#fetch');
  done(back, { e: 'unreachable' }, '#fetch');
}

/** "Use anyway" (use=yes) or "Ignore" (use=no) for a suspect Bank of Tanzania row. Logged. */
export async function reviewSuspectRate(formData: FormData) {
  const back = await adminOnly(formData);
  const id = String(formData.get('rate_id') ?? '');
  const use = String(formData.get('use') ?? '');
  if (!UUID.test(id) || (use !== 'yes' && use !== 'no')) done(back, { e: 'not_found' }, '#suspect');
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_review_suspect_rate', { p_id: id, p_use: use === 'yes' });
  if (error) done(back, { e: code(error.message, error.code) }, '#suspect');
  updateTag(RATES_CACHE_TAG);
  done(back, { ok: use === 'yes' ? 'suspect_used' : 'suspect_ignored' }, '#suspect');
}

export async function endRateOverride(formData: FormData) {
  const back = await adminOnly(formData);
  const id = String(formData.get('rate_id') ?? '');
  if (!UUID.test(id)) done(back, { e: 'not_found' }, '#current');
  if (formData.get('confirm') !== 'yes') done(back, { e: 'confirm' }, '#current');
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_end_rate_override', { p_id: id });
  if (error) done(back, { e: code(error.message, error.code) }, '#current');
  updateTag(RATES_CACHE_TAG);
  done(back, { ok: 'override_ended' }, '#current');
}

export type OverrideValues = {
  currency: string;
  rate: string;
  source_name: string;
  source_url: string;
  rate_date: string;
  valid_until: string;
  note: string;
};

export type OverrideState =
  | { status: 'idle' }
  | { status: 'error'; code: string; values: OverrideValues }
  | { status: 'confirm'; reason: 'far' | 'first'; reference: number | null; diffPct: number | null; values: OverrideValues };

const field = (formData: FormData, name: string, max: number) => String(formData.get(name) ?? '').trim().slice(0, max);

/**
 * Set an override. A rate more than 25% from the reference, or with nothing to compare with, is not
 * saved at first: the screen shows the reason and the reference rate, and "Yes, save this rate" sends
 * the very same values again with p_confirm_far = true (the database only accepts that within 10
 * minutes and for an unchanged form).
 */
export async function setRateOverride(_prev: OverrideState, formData: FormData): Promise<OverrideState> {
  const back = await adminOnly(formData);
  const typedRate = field(formData, 'rate', 30).replace(/\s/g, '');
  // One comma is read as the decimal separator; the converted value is what is saved and shown back.
  const rate = normalizeRateInput(typedRate);
  const values: OverrideValues = {
    currency: field(formData, 'currency', 3).toUpperCase(),
    rate: rate ?? typedRate,
    source_name: field(formData, 'source_name', 200),
    source_url: field(formData, 'source_url', 600),
    rate_date: field(formData, 'rate_date', 10),
    valid_until: field(formData, 'valid_until', 10),
    note: field(formData, 'note', 400),
  };
  const fail = (c: string): OverrideState => ({ status: 'error', code: c, values });
  if (!isRateCurrency(values.currency)) return fail('currency');
  if (rate === null) return fail(isThousandsComma(typedRate) ? 'thousands' : 'rate');
  if (values.source_name.length < 2 || values.source_name.length > 120) return fail('source_name');
  if (values.source_url && (!/^https:\/\/\S+$/.test(values.source_url) || values.source_url.length > 500)) return fail('source_url');
  if (!DATE.test(values.rate_date)) return fail('rate_date');
  if (!DATE.test(values.valid_until)) return fail('valid_until');
  if (values.note.length > 300) return fail('note');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_set_rate_override', {
    p_currency: values.currency,
    p_tzs_per_unit: values.rate,
    p_source_name: values.source_name,
    p_source_url: values.source_url || null,
    p_rate_date: values.rate_date,
    p_valid_until: values.valid_until,
    p_note: values.note || null,
    p_confirm_far: formData.get('confirm_far') === 'yes',
  });
  if (error) return fail(code(error.message, error.code));
  const reply = (data ?? {}) as { saved?: unknown; needs_confirm?: unknown; reason?: unknown; reference_rate?: unknown; diff_pct?: unknown };
  if (reply.saved === true) {
    updateTag(RATES_CACHE_TAG);
    done(back, { ok: 'override_saved' }, '#current');
  }
  if (reply.needs_confirm === true && (reply.reason === 'far' || reply.reason === 'first')) {
    const num = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
    return { status: 'confirm', reason: reply.reason, reference: num(reply.reference_rate), diffPct: num(reply.diff_pct), values };
  }
  return fail('failed');
}
