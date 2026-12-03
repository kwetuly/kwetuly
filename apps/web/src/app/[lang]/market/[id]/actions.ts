'use server';

// "Ask the seller" and "Report this item" (slice S13). Both run with the visitor's own session. The
// database checks the rest: private.lead_target_ok refuses an enquiry about an item that is not shown,
// not this seller's, or while feature.marketplace is off, and records the item's title and prices at that
// moment (listing_snapshot); report_content checks the item is shown, the reason, the note and the daily
// limit. The marketplace_rentals switch is checked here (the database does not check it for enquiries
// and reports yet).
import { REPORT_NOTE_MAX, isRateLimited, itemEnquiryMessage, reportErrorCode, reportReasons, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { defaultLocale, hasLocale } from '@/i18n/config';
import { getCurrentUser, welcomePath } from '@/lib/auth';
import { featureOn } from '@/lib/features';
import { getMarketItem, type ItemPage } from '@/lib/market';
import { createClient } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The item when it may be asked about or reported now: shown, not a sample, switches on. */
async function askableItem(listingId: string, locale: string, allowSample: boolean): Promise<ItemPage | null> {
  if (!UUID.test(listingId) || !(await featureOn('marketplace'))) return null;
  const page = await getMarketItem(listingId, locale).catch(() => null);
  if (!page || (!allowSample && page.item.is_sample)) return null;
  if (page.item.listing_type === 'rent' && !(await featureOn('marketplace_rentals'))) return null;
  return page;
}

export type AskState = {
  status: 'idle' | 'sent' | 'invalid' | 'error' | 'busy' | 'setup';
  /** For 'setup': where a signed-in traveller finishes sign-up (the question stays in the form). */
  setupHref?: string;
  values: { name: string; contact: string; message: string; variant_id: string };
};

/** With useActionState: a mistake keeps what the traveller typed. */
export async function askSeller(_prev: AskState, formData: FormData): Promise<AskState> {
  const value = String(formData.get('locale') ?? '');
  const locale = hasLocale(value) ? value : defaultLocale;
  const listingId = String(formData.get('listing_id') ?? '');
  const values = {
    name: String(formData.get('name') ?? '').slice(0, 120),
    contact: String(formData.get('contact') ?? '').slice(0, 160),
    message: String(formData.get('message') ?? '').slice(0, 1800),
    variant_id: String(formData.get('variant_id') ?? ''),
  };
  if (!values.name.trim() || !values.contact.trim() || !values.message.trim()) return { status: 'invalid', values };
  const page = await askableItem(listingId, locale, false);
  if (!page) return { status: 'error', values };
  const variant = page.variants.find((v) => v.id === values.variant_id) ?? null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) {
    const { data: profile } = await supabase.from('profiles').select('onboarded_at').eq('id', user.id).maybeSingle<{ onboarded_at: string | null }>();
    if (!profile?.onboarded_at) return { status: 'setup', values, setupHref: welcomePath(locale, `/${locale}/market/${listingId}#ask`) };
  }
  const { error } = await supabase.from('leads').insert({
    listing_id: listingId,
    guide_id: page.item.guide_id,
    provider_id: page.item.provider_id,
    traveler_id: user?.id ?? null,
    source: 'contact_form',
    traveler_name: values.name.trim(),
    traveler_contact: values.contact.trim(),
    message: itemEnquiryMessage(page.item.title, variant?.label ?? null, values.message.trim()),
  });
  if (isRateLimited(error)) return { status: 'busy', values };
  if (error) return { status: 'error', values };
  return { status: 'sent', values: { ...values, message: '' } };
}

export async function reportItem(input: { listingId: string; reason: string; note?: string; locale?: string }): Promise<{ ok: true } | { ok: false; error: ReportErrorCode }> {
  if (typeof input?.listingId !== 'string' || !UUID.test(input.listingId)) return { ok: false, error: 'unknown_subject' };
  if (!reportReasons.includes(input.reason as ReportReason)) return { ok: false, error: 'reason' };
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > REPORT_NOTE_MAX) return { ok: false, error: 'note_too_long' };
  if (!(await getCurrentUser())) return { ok: false, error: 'sign_in' };
  // Samples can be reported too (a wrong sample is still worth telling us about).
  if (!(await askableItem(input.listingId, hasLocale(input.locale ?? '') ? input.locale! : defaultLocale, true))) return { ok: false, error: 'unknown_subject' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('report_content', { p_subject_kind: 'listing', p_subject_id: input.listingId, p_reason: input.reason, p_note: note || null });
  if (!error) return { ok: true };
  if (isRateLimited(error)) return { ok: false, error: 'rate_limited' };
  return { ok: false, error: reportErrorCode(error.message) };
}
