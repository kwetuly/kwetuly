'use server';

import { updateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { documentRejectReasons } from '@kwetuly/shared';
import { defaultLocale, hasLocale } from '@/i18n/config';
import { getCurrentUser, isAdminSession } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { codeForError as code } from './codes';

// Admin document review (person_documents). Every call runs with the admin's own two-step session; the
// database functions check private.is_admin() (aal2) again and do the work in one transaction.
// Files are opened through [id]/file/route.ts, which streams them without a signed link.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DRIVING_CLASS = /^[A-Z][0-9]?$/;

/**
 * Forgiving: "class b, C1 and d", "B/C1/D" or "b c1 d" all give ['B', 'C1', 'D']. Words such as
 * "class", "classes", "and", "na" are dropped. Null when something is left that is not a class (the
 * database checks again).
 */
function normaliseDrivingClasses(value: string): string[] | null {
  const words = value
    .toUpperCase()
    .replace(/\b(CLASS(ES)?|DARAJA|AND|NA)\b/g, ' ')
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  const list = [...new Set(words)];
  if (list.length > 12 || list.some((c) => !DRIVING_CLASS.test(c))) return null;
  return list.sort();
}

async function adminOnly(formData: FormData) {
  const value = String(formData.get('locale') ?? '');
  const locale = hasLocale(value) ? value : defaultLocale;
  const user = await getCurrentUser();
  if (!user || !(await isAdminSession(user))) redirect(`/${locale}`);
  return { locale, back: `/${locale}/admin/documents` };
}

function done(back: string, params: Record<string, string>, anchor = ''): never {
  redirect(`${back}?${new URLSearchParams(params)}${anchor}`);
}

export async function reviewDocument(formData: FormData) {
  const { back } = await adminOnly(formData);
  const id = String(formData.get('document_id') ?? '');
  const decision = String(formData.get('decision') ?? '');
  if (!UUID.test(id) || (decision !== 'accept' && decision !== 'reject')) done(back, { e: 'not_found' });
  const kind = String(formData.get('kind') ?? '');
  const dated = formData.get('dated') === '1';
  const validUntil = String(formData.get('valid_until') ?? '').trim();
  const reason = String(formData.get('reason') ?? '');
  const note = String(formData.get('note') ?? '').trim().slice(0, 300) || null;
  if (decision === 'accept' && dated && !DATE.test(validUntil)) done(back, { e: 'date_needed' }, `#doc-${id}`);
  if (decision === 'reject' && !(documentRejectReasons as readonly string[]).includes(reason)) done(back, { e: 'reason_needed' }, `#doc-${id}`);
  // Driving licence: the classes the admin reads on it (optional; admin_set_driving_classes checks the kind).
  const classes = decision === 'accept' && kind === 'driving_licence' ? normaliseDrivingClasses(String(formData.get('driving_classes') ?? '')) : [];
  if (classes === null) done(back, { e: 'classes' }, `#doc-${id}`);

  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_review_document', {
    p_document: id,
    p_decision: decision,
    p_valid_until: decision === 'accept' && DATE.test(validUntil) ? validUntil : null,
    // A NIDA card image is the only identity check method for uploads (M11); the other kinds have none.
    p_method: decision === 'accept' && kind === 'identity' ? 'nida_card' : null,
    p_reason: decision === 'reject' ? reason : null,
    p_note: note,
  });
  if (error) done(back, { e: code(error.message) }, `#doc-${id}`);
  // Guide pages show "Checked by Kwetuly on [date]" (guide_public_checks), so they refresh now.
  if (decision === 'accept') updateTag('guides');
  if (classes.length > 0) {
    const { error: classesError } = await supabase.rpc('admin_set_driving_classes', { p_document: id, p_classes: classes });
    // The check is recorded either way; say plainly that the classes were not saved.
    if (classesError) done(back, { ok: 'accepted', e: 'classes_not_saved' });
  }
  done(back, { ok: decision === 'accept' ? 'accepted' : 'rejected' });
}

/** Sets the classes again on an accepted driving licence (the retry after "not saved", or a correction). */
export async function setDrivingClasses(formData: FormData) {
  const { back } = await adminOnly(formData);
  const id = String(formData.get('document_id') ?? '');
  if (!UUID.test(id)) done(back, { e: 'not_found' }, '#checks');
  const classes = normaliseDrivingClasses(String(formData.get('driving_classes') ?? ''));
  if (classes === null) done(back, { e: 'classes' }, '#checks');
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_set_driving_classes', { p_document: id, p_classes: classes });
  if (error) done(back, { e: 'classes_not_saved' }, '#checks');
  done(back, { ok: classes.length ? 'classes' : 'classes_cleared' }, '#checks');
}

export async function endCheck(formData: FormData) {
  const { back } = await adminOnly(formData);
  const id = String(formData.get('check_id') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!UUID.test(id)) done(back, { e: 'not_found' }, '#checks');
  if (reason.length < 5 || reason.length > 300) done(back, { e: 'end_reason' }, '#checks');
  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_end_check', { p_check: id, p_reason: reason });
  if (error) done(back, { e: code(error.message) }, '#checks');
  updateTag('guides');
  done(back, { ok: 'ended' }, '#checks');
}
