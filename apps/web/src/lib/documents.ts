'use server';

// Guide documents (slice S9): the server half of MediaField's document mode. The browser uploads the
// file straight to the PRIVATE `verification` bucket in the person's own folder ({user}/{id}.{ext},
// with their own session; storage policies decide), then calls addMyDocument, which checks the kind,
// title, date and file name again and inserts the person_documents row with the person's own session.
// The file's bytes (real PDF or image) are checked on the device only; the database checks that the
// file is there, in the person's own folder. ACCEPTED RISK (security review L1): a changed browser can
// upload any bytes under a .pdf or image name. Nothing ever serves these files publicly; admins open
// them only through the file route, which checks the type again before sending (bad_file), and they
// are told never to follow links inside a document. The database
// guard refuses a row whose file is not there, sets the state to waiting and never lets the owner
// set driving classes or review fields. Nothing here logs a file name, number or document detail.
import { VERIFICATION_NOTICE_VERSION, checkDocumentInput, personDocumentPath, DATED_GUIDE_DOCUMENT_KINDS, OWN_GUIDE_DOCUMENT_COLUMNS, type OwnGuideDocument } from '@kwetuly/shared';
import { getCurrentUser } from './auth';
import { darToday } from './admin-format';
import { createClient } from './supabase/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTENSIONS = new Set(['webp', 'jpg', 'png', 'pdf']);

export type DocumentErrorCode = 'sign_in' | 'consent' | 'kind' | 'title' | 'titleWords' | 'date' | 'datePast' | 'file_missing' | 'too_many' | 'not_onboarded' | 'generic';

export async function addMyDocument(input: { id: string; kind: string; title: string | null; validUntil: string | null; ext: string; consent: boolean }): Promise<{ ok: true; document: OwnGuideDocument } | { ok: false; error: DocumentErrorCode }> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: 'sign_in' };
  if (input.consent !== true) return { ok: false, error: 'consent' };
  if (typeof input.id !== 'string' || !UUID.test(input.id) || !EXTENSIONS.has(String(input.ext))) return { ok: false, error: 'generic' };
  const problem = checkDocumentInput({ kind: String(input.kind), title: input.title, validUntil: input.validUntil }, darToday());
  if (problem) return { ok: false, error: problem };
  const kind = input.kind as OwnGuideDocument['kind'];
  const dated = (DATED_GUIDE_DOCUMENT_KINDS as readonly string[]).includes(kind);
  const path = personDocumentPath(user.id, input.id.toLowerCase(), input.ext);
  if (!path) return { ok: false, error: 'generic' };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('person_documents')
    .insert({
      id: input.id.toLowerCase(),
      user_id: user.id,
      provider_id: null,
      kind,
      title: kind === 'other' ? String(input.title).trim() : null,
      path,
      stated_valid_until: dated ? String(input.validUntil).trim() : null,
      notice_version: VERIFICATION_NOTICE_VERSION,
    })
    .select(OWN_GUIDE_DOCUMENT_COLUMNS)
    .single<OwnGuideDocument>();
  if (error || !data) {
    const message = error?.message ?? '';
    return { ok: false, error: message.includes('Too many') ? 'too_many' : message.includes('name of the course') ? 'titleWords' : message.includes('Upload the file first') ? 'file_missing' : error?.code === '42501' ? 'not_onboarded' : 'generic' };
  }
  return { ok: true, document: data };
}

/** Withdraws one of your own waiting documents; its file may then be deleted by you (or the sweep). */
export async function withdrawMyDocument(id: string): Promise<{ ok: boolean }> {
  if (typeof id !== 'string' || !UUID.test(id)) return { ok: false };
  const user = await getCurrentUser();
  if (!user) return { ok: false };
  const supabase = await createClient();
  const { data: row } = await supabase.from('person_documents').select('path').eq('id', id).eq('user_id', user.id).maybeSingle<{ path: string }>();
  const { error } = await supabase.rpc('withdraw_my_document', { p_document: id });
  if (error) return { ok: false };
  if (row?.path) await supabase.storage.from('verification').remove([row.path]).catch(() => undefined);
  return { ok: true };
}
