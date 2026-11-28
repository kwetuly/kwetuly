// Guide documents (slice S9): one system, person_documents. Sign-up step 3 uploads many files there
// (courses as kind 'other' with a title); public pages show only what public.guide_public_checks()
// returns (supabase/migrations/20261203010000_guide_documents_public.sql): kind, title and the date.
// Shared by the website and the app so both show exactly the same lines.
import { guideChecks, type GuideCheckFields } from './guide-checks';
import type { DocumentRejectReason, DocumentReviewState, PersonDocumentKind } from './person-documents';

/** The documents a guide can send in step 3, in the order the screens offer them. */
export const GUIDE_DOCUMENT_KINDS = ['identity', 'guide_licence', 'driving_licence', 'first_aid', 'wfr', 'other'] as const satisfies readonly PersonDocumentKind[];
export type GuideDocumentKind = (typeof GUIDE_DOCUMENT_KINDS)[number];

export const isGuideDocumentKind = (value: unknown): value is GuideDocumentKind => (GUIDE_DOCUMENT_KINDS as readonly unknown[]).includes(value);

/** One row of public.guide_public_checks(). reviewed_on is YYYY-MM-DD (Dar es Salaam day). */
export type PublicCheck = { kind: PersonDocumentKind; title: string | null; reviewed_on: string };

/** A green line: something Kwetuly checked. checkedOn and validUntil are YYYY-MM-DD. */
export type CheckedLine = { key: string; kind: GuideDocumentKind; title: string | null; checkedOn: string; validUntil: string | null };

const day = (value: string) => value.slice(0, 10);

/** Date for display: a plain day is read at noon UTC, so no time zone moves it to the day before. */
export function checkDate(value: string): Date {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
}

/**
 * The green lines: the old checks on the guide row (identity, licence, first aid that has not
 * expired) and the current checks from guide_public_checks(). One line per kind (per title for
 * 'other'); when both systems have the same kind, the newer check is shown.
 */
export function checkedLines(guide: GuideCheckFields, checks: readonly PublicCheck[], today = new Date()): CheckedLine[] {
  const lines = new Map<string, CheckedLine>();
  const add = (line: CheckedLine) => {
    const current = lines.get(line.key);
    if (!current || current.checkedOn < line.checkedOn) lines.set(line.key, line);
  };
  for (const old of guideChecks(guide, today)) {
    const kind: GuideDocumentKind = old.id === 'identity' ? 'identity' : old.id === 'licence' ? 'guide_licence' : 'first_aid';
    add({ key: kind, kind, title: null, checkedOn: day(old.checkedAt), validUntil: old.validUntil });
  }
  for (const check of checks) {
    if (!isGuideDocumentKind(check.kind) || !check.reviewed_on) continue;
    const title = check.kind === 'other' ? (check.title?.trim() || null) : null;
    if (check.kind === 'other' && !title) continue;
    add({ key: check.kind === 'other' ? `other:${title!.toLowerCase()}` : check.kind, kind: check.kind, title, checkedOn: day(check.reviewed_on), validUntil: null });
  }
  return GUIDE_DOCUMENT_KINDS.flatMap((kind) =>
    [...lines.values()].filter((l) => l.kind === kind).sort((a, b) => (a.title ?? '').localeCompare(b.title ?? '')),
  );
}

/** "ID and licence checked" (the wording stays): both an identity and a guide licence line. */
export function hasIdAndLicenceLine(lines: readonly CheckedLine[]): boolean {
  return lines.some((l) => l.kind === 'identity') && lines.some((l) => l.kind === 'guide_licence');
}

const FIRST_AID = /first[\s-]*aid|huduma ya kwanza/i;
const WFR = /\bwfr\b|wilderness first/i;

/**
 * The grey lines: certificates the guide typed in. One that is already a green line (a checked course
 * with the same title, first aid or WFR when that check is current) is left out, so it shows once.
 */
export function statedCertificates(certifications: readonly string[], lines: readonly CheckedLine[]): string[] {
  const titles = new Set(lines.filter((l) => l.kind === 'other' && l.title).map((l) => l.title!.toLowerCase()));
  const firstAid = lines.some((l) => l.kind === 'first_aid');
  const wfr = lines.some((l) => l.kind === 'wfr');
  return certifications
    .map((c) => c.trim())
    .filter(Boolean)
    .filter((c) => !titles.has(c.toLowerCase()) && !(firstAid && FIRST_AID.test(c)) && !(wfr && WFR.test(c)));
}

/** A guide's own document row, as step 3 reads it (RLS: owners read their own). */
export type OwnGuideDocument = {
  id: string;
  kind: PersonDocumentKind;
  title: string | null;
  path: string;
  review_state: DocumentReviewState;
  review_reason: DocumentRejectReason | null;
  stated_valid_until: string | null;
  uploaded_at: string;
  reviewed_at: string | null;
};

export const OWN_GUIDE_DOCUMENT_COLUMNS = 'id, kind, title, path, review_state, review_reason, stated_valid_until, uploaded_at, reviewed_at';

/** The old step 3 paths on guide_private (read-only since S9). */
export type LegacyDocumentPaths = {
  id_document_path?: string | null;
  license_document_path?: string | null;
  first_aid_document_path?: string | null;
};

const live = (state: DocumentReviewState) => state === 'waiting' || state === 'accepted';
const plain = (path: string) => path.replace(/^verification\//, '');

/**
 * Whether an old path still counts: it does unless the copy script made a row for it that is no
 * longer waiting or accepted (for example the guide withdrew it).
 */
function legacyCounts(path: string | null | undefined, documents: readonly Pick<OwnGuideDocument, 'path' | 'review_state'>[]): boolean {
  if (!path) return false;
  const row = documents.find((d) => d.path === plain(path));
  return row ? live(row.review_state) : true;
}

/** Step 3 is finished with an ID and a guide licence sent (waiting or checked); first aid or WFR is optional. */
export function guideDocumentsDone(documents: readonly Pick<OwnGuideDocument, 'kind' | 'path' | 'review_state'>[], legacy: LegacyDocumentPaths | null | undefined) {
  const has = (kind: PersonDocumentKind) => documents.some((d) => d.kind === kind && live(d.review_state));
  return {
    identity: has('identity') || legacyCounts(legacy?.id_document_path, documents),
    licence: has('guide_licence') || legacyCounts(legacy?.license_document_path, documents),
    firstAid: has('first_aid') || has('wfr') || legacyCounts(legacy?.first_aid_document_path, documents),
  };
}

export type LegacyUpload = { kind: 'identity' | 'guide_licence' | 'first_aid'; checked: boolean };

/** Files sent with the old form that have no row yet (shown read-only in step 3, with their status). */
export function legacyUploads(legacy: LegacyDocumentPaths | null | undefined, guide: Partial<GuideCheckFields> | null | undefined, documents: readonly Pick<OwnGuideDocument, 'path'>[]): LegacyUpload[] {
  const rows: [LegacyUpload['kind'], string | null | undefined, string | null | undefined][] = [
    ['identity', legacy?.id_document_path, guide?.identity_checked_at],
    ['guide_licence', legacy?.license_document_path, guide?.licence_checked_at],
    ['first_aid', legacy?.first_aid_document_path, guide?.first_aid_checked_at],
  ];
  return rows.filter(([, path]) => !!path && !documents.some((d) => d.path === plain(path!))).map(([kind, , checked]) => ({ kind, checked: !!checked }));
}

/** Kinds whose upload asks for the date printed on the document (the same list as datedDocumentKinds). */
export const DATED_GUIDE_DOCUMENT_KINDS: readonly GuideDocumentKind[] = ['guide_licence', 'driving_licence', 'first_aid', 'wfr'];

export type DocumentInputProblem = 'kind' | 'title' | 'date' | 'datePast';

/** The same rules as the database, checked first on the device and again on the server. */
export function checkDocumentInput(input: { kind: string; title?: string | null; validUntil?: string | null }, today: string): DocumentInputProblem | null {
  if (!isGuideDocumentKind(input.kind)) return 'kind';
  const title = (input.title ?? '').trim();
  if (input.kind === 'other' && (title.length < 2 || title.length > 80)) return 'title';
  if ((DATED_GUIDE_DOCUMENT_KINDS as readonly string[]).includes(input.kind)) {
    const date = (input.validUntil ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return 'date';
    if (date < today) return 'datePast';
  }
  return null;
}
