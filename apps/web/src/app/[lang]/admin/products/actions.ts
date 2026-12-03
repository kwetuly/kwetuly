'use server';

// Admin review of marketplace items (slice S13), with the admin's own two-step session. Only
// public.admin_review_listing approves or rejects (S12): it refuses 'marketplace:changed' when the item
// or an option changed after the admin opened it, so seen_updated_at goes back exactly as the database
// returned it (a string, never through a JavaScript Date). Publishing an approved photo (S12 step b):
// download both files from `media-pending` and upload them under the SAME names to `media` in one
// request each (standard upload, not resumable), cacheControl '3600', same content type, upsert false;
// then admin_publish_product_media checks the copies and returns the pending names to delete.
// Taking an item down: is_published = false, or reject it here.
import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { seenUpdatedAt } from '@kwetuly/shared';
import { defaultLocale, hasLocale } from '@/i18n/config';
import { getCurrentUser, isAdminSession } from '@/lib/auth';
import { MARKET_CACHE_TAG } from '@/lib/market';
import { errorParam } from '@/lib/my-products';
import { MEDIA_CACHE_TAG } from '@/lib/profile-media';
import { createClient } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Supabase = Awaited<ReturnType<typeof createClient>>;
type PhotoRow = { media_id: string; path: string; thumb_path: string | null };

async function adminOnly(formData: FormData) {
  const value = String(formData.get('locale') ?? '');
  const locale = hasLocale(value) ? value : defaultLocale;
  const user = await getCurrentUser();
  if (!user || !(await isAdminSession(user))) redirect(`/${locale}`);
  const raw = String(formData.get('listing_id') ?? '');
  const id = UUID.test(raw) ? raw : null;
  return { locale, id, list: `/${locale}/admin/products`, back: id ? `/${locale}/admin/products/${id}` : `/${locale}/admin/products` };
}

const clear = () => {
  updateTag(MARKET_CACHE_TAG);
  updateTag(MEDIA_CACHE_TAG);
};

/** Copies one approved photo to the public bucket and publishes it. Null when fine, else the error message. */
async function publishOne(supabase: Supabase, row: PhotoRow): Promise<string | null> {
  for (const name of [row.path, row.thumb_path].filter((n): n is string => !!n)) {
    const file = await supabase.storage.from('media-pending').download(name);
    if (file.error || !file.data) return 'media:file_missing';
    const contentType = name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    const up = await supabase.storage.from('media').upload(name, file.data, { cacheControl: '3600', contentType, upsert: false });
    // A copy left by an earlier try is fine; the database compares it with the pending copy.
    if (up.error && !/exist|duplicate/i.test(up.error.message)) {
      // The storage policy allows only photos ticked in the last approval.
      return /security|unauthori[sz]ed|forbidden|403/i.test(up.error.message) ? 'marketplace:photo_not_approved' : 'media:file_missing';
    }
  }
  const { data, error } = await supabase.rpc('admin_publish_product_media', { p_id: row.media_id }).single<{ bucket: string; paths: string[] }>();
  if (error || !data) return error?.message ?? 'generic';
  // If this fails the media sweep deletes the pending copies ('published').
  if (data.paths?.length) await supabase.storage.from(data.bucket).remove(data.paths.filter(Boolean)).catch(() => undefined);
  return null;
}

export async function reviewItem(formData: FormData) {
  const { id, back, list } = await adminOnly(formData);
  if (!id) redirect(list);
  const decision = String(formData.get('decision') ?? '');
  const seen = seenUpdatedAt(String(formData.get('seen_updated_at') ?? ''));
  const note = String(formData.get('note') ?? '').trim().slice(0, 600);
  const mediaIds = formData.getAll('media_id').map(String).filter((x) => UUID.test(x));
  if ((decision !== 'approved' && decision !== 'rejected') || !seen) redirect(`${back}?error=marketplace:changed`);
  if (decision === 'approved' && formData.get('banned_checked') !== 'on') redirect(`${back}?problem=banned`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_review_listing', {
    p_id: id,
    p_decision: decision,
    p_note: note || null,
    p_seen_updated_at: seen,
    p_media_ids: decision === 'approved' ? mediaIds : [],
  });
  if (error) redirect(`${back}?error=${errorParam(error.message)}`);
  const rows = ((data ?? []) as { media_id: string; media_state: string; path: string; thumb_path: string | null }[]);
  if (decision === 'approved') {
    let failed = 0;
    for (const row of rows) if (await publishOne(supabase, row)) failed += 1;
    clear();
    redirect(failed ? `${back}?publish_failed=${failed}` : `${list}?done=approved&n=${rows.length}`);
  }
  // Rejected: the admin may also take its public photos down.
  if (formData.get('take_down_photos') === 'on') {
    for (const row of rows) {
      const removed = await supabase.rpc('admin_check_media', { p_id: row.media_id, p_decision: 'removed', p_reason: 'admin' }).single<{ bucket: string; paths: string[] }>();
      if (removed.data?.paths?.length) await supabase.storage.from(removed.data.bucket).remove(removed.data.paths.filter(Boolean)).catch(() => undefined);
    }
  }
  clear();
  redirect(`${list}?done=rejected`);
}

/** "Publish approved photos again": every pending photo of an approved item; unapproved ones are refused by the database. */
export async function publishPhotos(formData: FormData) {
  const { id, back, list } = await adminOnly(formData);
  if (!id) redirect(list);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('media')
    .select('id, path, thumb_path')
    .eq('subject_kind', 'listing')
    .eq('subject_id', id)
    .eq('field', 'product')
    .eq('state', 'pending')
    .order('sort');
  if (error) redirect(`${back}?error=marketplace:generic`);
  let published = 0;
  let lastError: string | null = null;
  for (const row of (data ?? []) as { id: string; path: string; thumb_path: string | null }[]) {
    const problem = await publishOne(supabase, { media_id: row.id, path: row.path, thumb_path: row.thumb_path });
    if (!problem) published += 1;
    else if (!problem.includes('photo_not_approved')) lastError = problem;
  }
  clear();
  redirect(lastError ? `${back}?error=${errorParam(lastError)}` : `${back}?done=published&n=${published}`);
}

/** Takes an approved item off the market now (the seller sees it as hidden). */
export async function takeDown(formData: FormData) {
  const { id, back, list } = await adminOnly(formData);
  if (!id) redirect(list);
  const supabase = await createClient();
  const { error } = await supabase.from('listings').update({ is_published: false }).eq('id', id);
  if (error) redirect(`${back}?error=${errorParam(error.message)}`);
  const reportId = String(formData.get('report_id') ?? '');
  if (UUID.test(reportId)) await supabase.rpc('admin_resolve_report', { p_id: reportId, p_status: 'actioned' });
  clear();
  redirect(`${list}?done=takendown`);
}

/** Closes a report on an item. */
export async function resolveItemReport(formData: FormData) {
  const { list } = await adminOnly(formData);
  const reportId = String(formData.get('report_id') ?? '');
  const status = String(formData.get('status') ?? '');
  if (!UUID.test(reportId) || (status !== 'dismissed' && status !== 'actioned')) redirect(list);
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_resolve_report', { p_id: reportId, p_status: status });
  redirect(error ? `${list}?error=marketplace:generic` : `${list}?done=report`);
}
