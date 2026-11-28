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

// Old business photos (providers.photos, slice S6). Pages never show the stored link: they read the
// `avatars` object name from it, in the exact form the website and app write, and build the link from
// this project's own address (security N2). The pattern matches private.avatars_object_name in
// 20261203000100_copy_provider_photos.sql (reports.test.ts compares them).
export const AVATARS_OBJECT_PATTERN = /^\/storage\/v1\/object\/public\/avatars\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(business(?:-extra)?-[0-9]{10,16}\.(?:jpg|png|webp))$/;

/** The `avatars` object name of an old business photo link at `base` (this project's address), or null. */
export function avatarsObjectName(url: string | null | undefined, base: string): string | null {
  const root = base.replace(/\/$/, '');
  if (!url || !root || !url.startsWith(root)) return null;
  const m = AVATARS_OBJECT_PATTERN.exec(url.slice(root.length));
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The public link to an `avatars` object, built from this project's address. */
export function avatarsPublicUrl(base: string, name: string): string {
  return `${base.replace(/\/$/, '')}/storage/v1/object/public/avatars/${name}`;
}

/**
 * The old photo links a page may show: real businesses only through their object name (rebuilt at this
 * project's address; anything else is left out); sample businesses keep their stock photo links, which
 * their credit lines are matched on.
 */
export function shownOldPhotos(urls: (string | null | undefined)[], base: string, isSample: boolean): string[] {
  const out: string[] = [];
  for (const url of urls) {
    if (!url) continue;
    if (isSample) out.push(url);
    else {
      const name = avatarsObjectName(url, base);
      if (name) out.push(avatarsPublicUrl(base, name));
    }
  }
  return [...new Set(out)];
}
