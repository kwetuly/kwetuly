import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { coverGalleryText } from './dictionaries/cover-gallery';
import { LOCALES as locales } from './locales';
import { REPORT_NOTE_MAX, photoAspect, reportErrorCode, reportReasons, reportStatuses, reportSubjectKinds } from './reports';

const sql = readFileSync(new URL('../../../supabase/migrations/20261203000000_content_reports.sql', import.meta.url), 'utf8');
const copySql = readFileSync(new URL('../../../supabase/migrations/20261203000100_copy_provider_photos.sql', import.meta.url), 'utf8');
const listIn = (column: string) => {
  const m = sql.match(new RegExp(`${column} text not null[^\\n]*check \\(${column} in \\(([^)]*)\\)\\)`));
  return [...m![1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
};

describe('content reports', () => {
  it('match the table checks', () => {
    expect(listIn('subject_kind')).toEqual([...reportSubjectKinds]);
    expect(listIn('reason')).toEqual([...reportReasons]);
    expect(listIn('status')).toEqual([...reportStatuses]);
    expect(sql).toContain(`char_length(note) <= ${REPORT_NOTE_MAX}`);
  });

  it('report_content checks the same lists', () => {
    for (const reason of reportReasons) expect(sql).toMatch(new RegExp(`p_reason not in \\([^)]*'${reason}'`));
    for (const kind of reportSubjectKinds) expect(sql).toMatch(new RegExp(`p_subject_kind not in \\([^)]*'${kind}'`));
  });

  it('keeps the PL/pgSQL rules from the live pastes', () => {
    // A CASE inside an IF condition must be in brackets; jsonb minus needs brackets too.
    for (const text of [sql, copySql]) {
      expect(text).not.toMatch(/\bif case\b/i);
      expect(text).not.toMatch(/->\s*'[a-z_]+'\s*-\s*array/);
    }
  });

  it('turns database errors into codes', () => {
    expect(reportErrorCode('rate_limited')).toBe('rate_limited');
    expect(reportErrorCode('report:unknown_subject')).toBe('unknown_subject');
    expect(reportErrorCode('something else')).toBe('generic');
  });

  it('has a reason text in every language', () => {
    for (const locale of locales) {
      const t = coverGalleryText(locale);
      for (const reason of reportReasons) expect(t.reasons[reason]).toBeTruthy();
      expect(t.showAll).toContain('{n}');
      expect(t.anonymous && t.oldPhotoNote && t.contactUs).toBeTruthy();
    }
  });

  it('boxes photos without layout shift', () => {
    expect(photoAspect(1600, 1200)).toBeCloseTo(4 / 3);
    expect(photoAspect(null, 10)).toBeCloseTo(4 / 3);
    expect(photoAspect(10000, 1)).toBe(4);
  });
});
