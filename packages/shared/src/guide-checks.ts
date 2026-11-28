// What Kwetuly checked about a guide, and how complete their profile is.
// Shared by the website and the app so both show exactly the same thing.

export type GuideCheckId = 'identity' | 'licence' | 'firstAid';

export type GuideCheckFields = {
  identity_checked_at: string | null;
  licence_checked_at: string | null;
  first_aid_checked_at: string | null;
  first_aid_valid_until: string | null; // yyyy-mm-dd
  /**
   * yyyy-mm-dd, from the current guide_licence check in person_document_checks (badge sync, S9).
   * Null for a licence checked with the old ticks (no date). Optional: older selects do not read it.
   */
  licence_valid_until?: string | null;
};

export type GuideCheck = { id: GuideCheckId; checkedAt: string; validUntil: string | null };

function isExpired(validUntil: string | null, today: Date) {
  return !!validUntil && validUntil < today.toISOString().slice(0, 10);
}

/** The checks an admin has done, in display order. An expired first-aid check is left out. */
export function guideChecks(guide: GuideCheckFields, today = new Date()): GuideCheck[] {
  const checks: GuideCheck[] = [];
  if (guide.identity_checked_at) checks.push({ id: 'identity', checkedAt: guide.identity_checked_at, validUntil: null });
  if (guide.licence_checked_at && !isExpired(guide.licence_valid_until ?? null, today)) {
    checks.push({ id: 'licence', checkedAt: guide.licence_checked_at, validUntil: guide.licence_valid_until ?? null });
  }
  if (guide.first_aid_checked_at && !isExpired(guide.first_aid_valid_until, today)) {
    checks.push({ id: 'firstAid', checkedAt: guide.first_aid_checked_at, validUntil: guide.first_aid_valid_until });
  }
  return checks;
}

/**
 * True when Kwetuly has at least one current document check on record (identity, licence, or first aid
 * that has not expired). Uses the same rule as `guideChecks`, so a badge never contradicts the checks list.
 */
export function hasRecordedCheck(guide: GuideCheckFields, today = new Date()) {
  return guideChecks(guide, today).length > 0;
}

/**
 * The "ID and licence checked" badge: only when both the identity and the licence check are on record,
 * and the licence has not passed its valid-until date (when it has one) on `today` (YYYY-MM-DD, the
 * Dar es Salaam day: tanzaniaToday()). Callers also require an approved, non-sample guide.
 * `today` is passed in, never read here, so server pages can use a cached day and still prerender.
 * Without a `today`, a dated licence does not count (fail closed).
 */
export function hasIdAndLicenceCheck(guide: Pick<GuideCheckFields, 'identity_checked_at' | 'licence_checked_at' | 'licence_valid_until'>, today?: string) {
  if (!guide.identity_checked_at || !guide.licence_checked_at) return false;
  if (!guide.licence_valid_until) return true;
  return !!today && guide.licence_valid_until >= today;
}

export type DocumentStatus = 'checked' | 'waiting' | 'missing' | 'expired';

/** Where one private document stands, for the guide's own dashboard. */
export function documentStatus(uploaded: boolean, checkedAt: string | null, validUntil: string | null = null, today = new Date()): DocumentStatus {
  if (checkedAt && isExpired(validUntil, today)) return 'expired';
  if (checkedAt) return 'checked';
  return uploaded ? 'waiting' : 'missing';
}

export type CompletionItemId =
  | 'photo'
  | 'headline'
  | 'bio'
  | 'specialties'
  | 'languages'
  | 'regions'
  | 'years'
  | 'phone'
  | 'trips'
  | 'idDocument'
  | 'licenceDocument'
  | 'firstAidDocument';

export type CompletionInput = {
  photo_url?: string | null;
  headline?: string | null;
  bio?: string | null;
  specialties?: string[];
  languages?: string[];
  regions?: string[];
  years_experience?: number | null;
  phone?: string | null;
  id_document_path?: string | null;
  license_document_path?: string | null;
  first_aid_document_path?: string | null;
  /** Packages sent for checking or approved (step 4 of the six sign-up steps). */
  trip_count?: number | null;
};

/**
 * Profile strength: required items count towards the percentage. It follows the six sign-up steps
 * (slice S8): items from steps 1-4 are required, so is at least one trip; the bio is on the optional
 * step 5 "Your page", and first aid is optional, so neither lowers the percentage.
 */
export function profileCompletion(p: CompletionInput) {
  const items: { id: CompletionItemId; done: boolean; optional: boolean }[] = [
    { id: 'photo', done: !!p.photo_url, optional: false },
    { id: 'headline', done: !!p.headline?.trim(), optional: false },
    { id: 'specialties', done: (p.specialties?.length ?? 0) > 0, optional: false },
    { id: 'languages', done: (p.languages?.length ?? 0) > 0, optional: false },
    { id: 'regions', done: (p.regions?.length ?? 0) > 0, optional: false },
    { id: 'years', done: p.years_experience != null, optional: false },
    { id: 'phone', done: !!p.phone?.trim(), optional: false },
    { id: 'idDocument', done: !!p.id_document_path, optional: false },
    { id: 'licenceDocument', done: !!p.license_document_path, optional: false },
    { id: 'trips', done: (p.trip_count ?? 0) > 0, optional: false },
    { id: 'bio', done: !!p.bio?.trim(), optional: true },
    { id: 'firstAidDocument', done: !!p.first_aid_document_path, optional: true },
  ];
  const required = items.filter((i) => !i.optional);
  const percent = Math.round((required.filter((i) => i.done).length / required.length) * 100);
  return { items, percent };
}
