'use server';

// "Report" on public pages (slice S6). Runs with the signed-in person's own session; the database
// (public.report_content) checks the photo is shown, the reason, the note length and the limit of
// 10 reports a day. Nothing about the reporter is logged.
import { REPORT_NOTE_MAX, isRateLimited, reportErrorCode, reportReasons, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { getCurrentUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function reportPhoto(input: { photoId: string; reason: string; note?: string }): Promise<{ ok: true } | { ok: false; error: ReportErrorCode }> {
  if (typeof input?.photoId !== 'string' || !UUID.test(input.photoId)) return { ok: false, error: 'unknown_subject' };
  if (!reportReasons.includes(input.reason as ReportReason)) return { ok: false, error: 'reason' };
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > REPORT_NOTE_MAX) return { ok: false, error: 'note_too_long' };
  if (!(await getCurrentUser())) return { ok: false, error: 'sign_in' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('report_content', {
    p_subject_kind: 'photo',
    p_subject_id: input.photoId,
    p_reason: input.reason,
    p_note: note || null,
  });
  if (!error) return { ok: true };
  if (isRateLimited(error)) return { ok: false, error: 'rate_limited' };
  return { ok: false, error: reportErrorCode(error.message) };
}
