// Guide documents (slice S9), the same tables and rules as the website's sign-up step 3.
// ACCEPTED RISK (security review L1): the database checks the kind, title, date and that the file is
// there, not its bytes; files are never public and admins open them through the checked file route.
// Photos only in the app (PDFs on the website): each one is saved again as a new JPEG of at most
// 2400 px, which drops the camera's location data, then uploaded to the PRIVATE `verification` bucket
// ({user}/{id}.jpg) before the person_documents row is added (lib/verification uploadDocument). The
// database guard refuses a row without its file, sets the state to waiting and never lets the owner
// set driving classes or review fields. Nothing here logs a file name, number or document detail.
import { OWN_GUIDE_DOCUMENT_COLUMNS, UPLOAD_SPECS, checkDocumentInput, DATED_GUIDE_DOCUMENT_KINDS, type DocumentInputProblem, type GuideDocumentKind, type OwnGuideDocument, type PublicCheck } from '@kwetuly/shared';
import { cleanPhoto } from './clean-photo';
import { supabase } from './supabase';
import { uploadDocument, type UploadError } from './verification';

/** The guide's own documents (not a business's), newest first. Row level security: owners read their own. */
export async function loadMyGuideDocuments(userId: string): Promise<OwnGuideDocument[]> {
  const { data, error } = await supabase
    .from('person_documents')
    .select(OWN_GUIDE_DOCUMENT_COLUMNS)
    .eq('user_id', userId)
    .is('provider_id', null)
    .order('uploaded_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as OwnGuideDocument[];
}

/** Ids of the guide's documents whose check has not ended (an ended check no longer counts in step 3). */
export async function loadMyCurrentCheckDocumentIds(userId: string): Promise<string[]> {
  const { data, error } = await supabase.from('person_document_checks').select('document_id').eq('user_id', userId).is('ended_at', null).is('provider_id', null);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { document_id: string | null }[]).flatMap((c) => (c.document_id ? [c.document_id] : []));
}

/**
 * The checks travellers may see: kind, title (courses) and the day checked, only for approved,
 * non-sample guides (public.guide_public_checks). Before that migration is applied the function is
 * missing: the older checks on the guide row are then the only ones shown.
 */
export async function getGuidePublicChecks(guideId: string): Promise<PublicCheck[]> {
  const { data, error } = await supabase.rpc('guide_public_checks', { p_guide_id: guideId });
  if (error) return [];
  return (data ?? []) as PublicCheck[];
}

export type AddDocumentError = DocumentInputProblem | UploadError | 'decode';

/** One picked photo: checked like the server does, cleaned, uploaded and recorded. Null when it worked. */
export async function addGuideDocument(input: {
  userId: string;
  kind: GuideDocumentKind;
  title: string | null;
  validUntil: string | null;
  asset: { uri: string; width: number; height: number };
  today: string;
}): Promise<AddDocumentError | null> {
  const problem = checkDocumentInput({ kind: input.kind, title: input.title, validUntil: input.validUntil }, input.today);
  if (problem) return problem;
  let file: { uri: string; mimeType: 'image/jpeg' };
  try {
    file = await cleanPhoto(input.asset, { maxSide: UPLOAD_SPECS.document.maxWidth });
  } catch {
    // Never fall back to the original photo (it may carry the place it was taken).
    return 'decode';
  }
  const dated = (DATED_GUIDE_DOCUMENT_KINDS as readonly string[]).includes(input.kind);
  return uploadDocument({
    userId: input.userId,
    kind: input.kind,
    providerId: null,
    title: input.kind === 'other' ? (input.title ?? '').trim() : null,
    validUntil: dated ? (input.validUntil ?? '').trim() : null,
    file,
  });
}
