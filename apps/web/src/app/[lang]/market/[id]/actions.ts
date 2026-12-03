'use server';

// "Ask the seller" and "Report this item" (slice S13). Both run with the visitor's own session. The
// database checks the rest: private.lead_target_ok refuses an enquiry about an item that is not shown or
// not this seller's, and records the item's title and prices at that moment (listing_snapshot);
// report_content checks the item is shown, the reason, the note and the daily limit.
import { redirect } from 'next/navigation';
import { REPORT_NOTE_MAX, isRateLimited, itemEnquiryMessage, reportErrorCode, reportReasons, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { defaultLocale, hasLocale } from '@/i18n/config';
import { getCurrentUser, requireOnboarded } from '@/lib/auth';
import { getMarketItem } from '@/lib/market';
import { createClient } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function askSeller(formData: FormData) {
  const value = String(formData.get('locale') ?? '');
  const locale = hasLocale(value) ? value : defaultLocale;
  const listingId = String(formData.get('listing_id') ?? '');
  const variantId = String(formData.get('variant_id') ?? '');
  const name = String(formData.get('name') ?? '').trim().slice(0, 120);
  const contact = String(formData.get('contact') ?? '').trim().slice(0, 160);
  const text = String(formData.get('message') ?? '').trim().slice(0, 1800);
  const back = `/${locale}/market/${encodeURIComponent(listingId)}`;
  if (!UUID.test(listingId) || !name || !contact || !text) redirect(`${back}?error=1#ask`);

  let page: Awaited<ReturnType<typeof getMarketItem>>;
  try {
    page = await getMarketItem(listingId, locale);
  } catch {
    redirect(`${back}?error=1#ask`);
  }
  if (!page) redirect(`/${locale}/market`);
  const variant = page.variants.find((v) => v.id === variantId) ?? null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) await requireOnboarded(user.id, locale, `${back}#ask`);
  const { error } = await supabase.from('leads').insert({
    listing_id: listingId,
    guide_id: page.item.guide_id,
    provider_id: page.item.provider_id,
    traveler_id: user?.id ?? null,
    source: 'contact_form',
    traveler_name: name,
    traveler_contact: contact,
    message: itemEnquiryMessage(page.item.title, variant?.label ?? null, text),
  });
  redirect(`${back}?${isRateLimited(error) ? 'error=busy' : error ? 'error=1' : 'sent=1'}#ask`);
}

export async function reportItem(input: { listingId: string; reason: string; note?: string }): Promise<{ ok: true } | { ok: false; error: ReportErrorCode }> {
  if (typeof input?.listingId !== 'string' || !UUID.test(input.listingId)) return { ok: false, error: 'unknown_subject' };
  if (!reportReasons.includes(input.reason as ReportReason)) return { ok: false, error: 'reason' };
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > REPORT_NOTE_MAX) return { ok: false, error: 'note_too_long' };
  if (!(await getCurrentUser())) return { ok: false, error: 'sign_in' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('report_content', { p_subject_kind: 'listing', p_subject_id: input.listingId, p_reason: input.reason, p_note: note || null });
  if (!error) return { ok: true };
  if (isRateLimited(error)) return { ok: false, error: 'rate_limited' };
  return { ok: false, error: reportErrorCode(error.message) };
}
