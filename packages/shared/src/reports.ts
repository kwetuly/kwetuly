// Content reports (slice S6, migration 20261203000000_content_reports.sql). One list of what can be
// reported and why, for the website, the app and the SQL checks (reports.test.ts compares them).
// Also the small helpers for photo grids (cover and gallery on public pages).

export const reportSubjectKinds = ['photo', 'listing', 'review', 'profile', 'crew', 'team'] as const;
export type ReportSubjectKind = (typeof reportSubjectKinds)[number];

export const reportReasons = ['privacy', 'offensive', 'misleading', 'not_theirs', 'unsafe', 'spam', 'other'] as const;
export type ReportReason = (typeof reportReasons)[number];

export const reportStatuses = ['open', 'actioned', 'dismissed'] as const;
export type ReportStatus = (typeof reportStatuses)[number];

export const REPORT_NOTE_MAX = 500;
/** Reports one person may make in 24 hours (the database refuses more with 'rate_limited'). */
export const REPORTS_PER_DAY = 10;

export type ReportErrorCode = 'sign_in' | 'unknown_subject' | 'reason' | 'note_too_long' | 'rate_limited' | 'generic';

/** Turns a database error message into a code the screens have a text for. */
export function reportErrorCode(message: string | null | undefined): ReportErrorCode {
  const m = message ?? '';
  if (m === 'rate_limited') return 'rate_limited';
  const code = /report:(\w+)/.exec(m)?.[1];
  return code === 'sign_in' || code === 'unknown_subject' || code === 'reason' || code === 'note_too_long' ? code : 'generic';
}

/** Photos the grid shows before "Show all". */
export const GALLERY_FIRST = 6;

/** Width over height for a box before the photo loads (no layout shift). Unknown sizes are 4:3. */
export function photoAspect(width: number | null | undefined, height: number | null | undefined): number {
  if (!width || !height || width < 1 || height < 1) return 4 / 3;
  return Math.min(Math.max(width / height, 0.25), 4);
}
