'use server';

// Admin photo queue (slice S6). Runs with the admin's own two-step session: the database functions
// (admin_check_media from S4, admin_resolve_report, the copy functions of 20261203000100) check it
// again. Removing a photo keeps its row as 'removed' and deletes both files through the Storage API
// (the "Media: delete unused files" policy lets admins do that once no shown photo uses them). For a
// photo copied from the old business photos the database also blocks the original and takes every
// link to it off the page; this action then deletes the original from `avatars` (security H2).
// updateTag (not revalidateTag): the next page view already leaves the photo out (QA M1).
import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { defaultLocale, hasLocale, type Locale } from '@/i18n/config';
import { getCurrentUser, isAdminSession } from '@/lib/auth';
import { MEDIA_CACHE_TAG } from '@/lib/profile-media';
import { createClient } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function adminOnly(formData: FormData): Promise<{ locale: Locale; back: string }> {
  const value = String(formData.get('locale') ?? '');
  const locale = hasLocale(value) ? value : defaultLocale;
  const user = await getCurrentUser();
  if (!user || !(await isAdminSession(user))) redirect(`/${locale}`);
  return { locale, back: `/${locale}/admin/photos` };
}

const id = (formData: FormData, key: string) => {
  const value = String(formData.get(key) ?? '');
  return UUID.test(value) ? value : null;
};

const clearPages = () => {
  updateTag(MEDIA_CACHE_TAG);
  // Old business photos are part of the business row.
  updateTag('businesses');
};

/** Mark a shown photo as checked, or remove it (reason 'admin', or 'report' when a report led to it). */
export async function decidePhoto(formData: FormData) {
  const { back } = await adminOnly(formData);
  const mediaId = id(formData, 'media_id');
  const decision = String(formData.get('decision') ?? '');
  const reportId = id(formData, 'report_id');
  if (!mediaId || (decision !== 'checked' && decision !== 'removed')) redirect(`${back}?error=input`);
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc('admin_check_media', { p_id: mediaId, p_decision: decision, p_reason: reportId ? 'report' : 'admin' })
    .single<{ bucket: string; paths: string[] }>();
  if (error || !data) redirect(`${back}?error=photo`);
  clearPages();
  if (data.paths?.length) {
    // If this fails the hourly sweep deletes the files (the row is already 'removed').
    await supabase.storage.from(data.bucket).remove(data.paths).catch(() => undefined);
  }
  if (decision === 'removed') {
    // A copied old business photo: delete the blocked original too (null for every other photo).
    const { data: original } = await supabase.rpc('admin_media_original', { p_id: mediaId });
    if (typeof original === 'string' && original) await supabase.storage.from('avatars').remove([original]).catch(() => undefined);
  }
  if (reportId && decision === 'removed') {
    const { error: resolveError } = await supabase.rpc('admin_resolve_report', { p_id: reportId, p_status: 'actioned' });
    // The photo is removed either way; say so when the report could not be closed (security L2).
    if (resolveError) redirect(`${back}?error=report_after_remove`);
  }
  redirect(`${back}?done=${decision}`);
}

/** Close a report without removing anything ('dismissed'), or as handled ('actioned'). */
export async function resolveReport(formData: FormData) {
  const { back } = await adminOnly(formData);
  const reportId = id(formData, 'report_id');
  const status = String(formData.get('status') ?? '');
  if (!reportId || (status !== 'dismissed' && status !== 'actioned')) redirect(`${back}?error=input`);
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_resolve_report', { p_id: reportId, p_status: status });
  redirect(error ? `${back}?error=report` : `${back}?done=${status}`);
}

/** Copy up to 10 old business photos into `media` (only after Walter approved the copy migration). */
export async function copyOldBusinessPhotos(formData: FormData) {
  const { back } = await adminOnly(formData);
  const supabase = await createClient();
  const { data: session } = await supabase.auth.getSession();
  const token = session.session?.access_token;
  if (!token) redirect(`${back}?error=copy`);
  let ok = false;
  try {
    const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/media-copy-provider-photos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ limit: 10 }),
      cache: 'no-store',
    });
    ok = res.ok;
  } catch {
    ok = false;
  }
  clearPages();
  redirect(ok ? `${back}?done=copy` : `${back}?error=copy`);
}

/** "Try again" for a skipped old photo (QA M4). */
export async function retryOldPhoto(formData: FormData) {
  const { back } = await adminOnly(formData);
  const lineId = id(formData, 'line_id');
  if (!lineId) redirect(`${back}?error=input`);
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_provider_photo_retry', { p_id: lineId });
  redirect(error ? `${back}?error=retry` : `${back}?done=retry`);
}

/** "Hide": an old photo that was not copied leaves the page and its original is deleted (security M2). */
export async function hideOldPhoto(formData: FormData) {
  const { back } = await adminOnly(formData);
  const lineId = id(formData, 'line_id');
  if (!lineId) redirect(`${back}?error=input`);
  const supabase = await createClient();
  const { data: original, error } = await supabase.rpc('admin_provider_photo_hide', { p_id: lineId });
  if (error) redirect(`${back}?error=hide`);
  clearPages();
  if (typeof original === 'string' && original) await supabase.storage.from('avatars').remove([original]).catch(() => undefined);
  redirect(`${back}?done=hide`);
}
