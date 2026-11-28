import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkDocumentInput, checkedLines, darDay, guideDocumentsDone, hasIdAndLicenceLine, keptDocumentCount, legacyUploads, statedCertificates } from './guide-documents';
import { UPLOAD_SPECS } from './uploads';
import { guideDocumentsPublicText, guideDocumentsText } from './dictionaries/guide-documents';
import { LOCALES } from './locales';
import { datedDocumentKinds } from './person-documents';

const noOld = { identity_checked_at: null, licence_checked_at: null, first_aid_checked_at: null, first_aid_valid_until: null };
const today = new Date('2026-12-03T09:00:00Z');

describe('checkedLines', () => {
  it('merges old and new checks, one line per kind, newest wins', () => {
    const lines = checkedLines(
      { ...noOld, identity_checked_at: '2026-10-01T10:00:00Z', first_aid_checked_at: '2026-10-01T10:00:00Z', first_aid_valid_until: '2026-01-01' },
      [
        { kind: 'identity', title: null, reviewed_on: '2026-11-30' },
        { kind: 'guide_licence', title: null, reviewed_on: '2026-11-30' },
        { kind: 'other', title: 'Mountain rescue course', reviewed_on: '2026-11-29' },
        { kind: 'business_licence', title: null, reviewed_on: '2026-11-29' },
      ],
      today,
    );
    expect(lines.map((l) => l.key)).toEqual(['identity', 'guide_licence', 'other:mountain rescue course']);
    expect(lines[0].checkedOn).toBe('2026-11-30');
    expect(hasIdAndLicenceLine(lines)).toBe(true);
  });

  it('reads old check times as Dar es Salaam days', () => {
    expect(darDay('2026-09-01T22:30:00Z')).toBe('2026-09-02');
    expect(darDay('2026-09-01')).toBe('2026-09-01');
    const lines = checkedLines({ ...noOld, identity_checked_at: '2026-09-01T22:30:00Z' }, [], today);
    expect(lines[0].checkedOn).toBe('2026-09-02');
  });

  it('keeps the old licence check when there is no new one', () => {
    const lines = checkedLines({ ...noOld, licence_checked_at: '2026-09-01T08:00:00Z' }, [], today);
    expect(lines).toEqual([{ key: 'guide_licence', kind: 'guide_licence', title: null, checkedOn: '2026-09-01', validUntil: null }]);
    expect(hasIdAndLicenceLine(lines)).toBe(false);
  });
});

describe('statedCertificates', () => {
  it('leaves out what is already checked', () => {
    const lines = checkedLines(noOld, [{ kind: 'wfr', title: null, reviewed_on: '2026-11-30' }, { kind: 'other', title: 'Rope course', reviewed_on: '2026-11-30' }], today);
    expect(statedCertificates(['WFR', 'rope course', 'First Aid', ' '], lines)).toEqual(['First Aid']);
  });
});

describe('step 3', () => {
  it('needs an ID and a licence that are waiting or checked', () => {
    expect(guideDocumentsDone([{ id: '1', kind: 'identity', path: 'u/1.webp', review_state: 'waiting' }, { id: '2', kind: 'guide_licence', path: 'u/2.pdf', review_state: 'rejected' }], null)).toEqual({ identity: true, licence: false, firstAid: false });
    expect(guideDocumentsDone([], { id_document_path: 'u/guide-id-1.jpg', license_document_path: 'u/guide-licence-1.jpg' })).toEqual({ identity: true, licence: true, firstAid: false });
  });

  it('an old path stops counting once its copied row was withdrawn', () => {
    const docs = [{ id: '1', kind: 'identity' as const, path: 'u/guide-id-1.jpg', review_state: 'withdrawn' as const }];
    expect(guideDocumentsDone(docs, { id_document_path: 'verification/u/guide-id-1.jpg' }).identity).toBe(false);
    expect(legacyUploads({ id_document_path: 'verification/u/guide-id-1.jpg' }, null, docs)).toEqual([]);
    expect(legacyUploads({ license_document_path: 'u/guide-licence-1.jpg' }, { licence_checked_at: '2026-01-01' }, [])).toEqual([{ kind: 'guide_licence', checked: true }]);
  });

  it('an accepted document whose check ended no longer counts', () => {
    const docs = [{ id: 'a', kind: 'identity' as const, path: 'u/a.webp', review_state: 'accepted' as const }];
    expect(guideDocumentsDone(docs, null, ['a']).identity).toBe(true);
    expect(guideDocumentsDone(docs, null, []).identity).toBe(false);
    expect(guideDocumentsDone(docs, { id_document_path: 'u/a.webp' }, []).identity).toBe(false);
  });

  it('counts kept files like the database cap', () => {
    expect(keptDocumentCount([{ removed_at: null }, { removed_at: '2026-12-01T00:00:00Z' }, { removed_at: null }])).toBe(2);
  });

  it('checks the title and the printed date like the database', () => {
    expect(checkDocumentInput({ kind: 'passport' }, '2026-12-03')).toBe('kind');
    expect(checkDocumentInput({ kind: 'other', title: 'x' }, '2026-12-03')).toBe('title');
    expect(checkDocumentInput({ kind: 'other', title: 'Recommended by Kwetuly' }, '2026-12-03')).toBe('titleWords');
    expect(checkDocumentInput({ kind: 'other', title: 'Verified guide course' }, '2026-12-03')).toBe('titleWords');
    expect(checkDocumentInput({ kind: 'other', title: 'Mountain rescue course' }, '2026-12-03')).toBeNull();
    expect(checkDocumentInput({ kind: 'guide_licence', validUntil: '2026-12-02' }, '2026-12-03')).toBe('datePast');
    expect(checkDocumentInput({ kind: 'wfr', validUntil: 'soon' }, '2026-12-03')).toBe('date');
    expect(checkDocumentInput({ kind: 'identity' }, '2026-12-03')).toBeNull();
  });
});

describe('texts', () => {
  it('has the public lines in every language and never says recommended', () => {
    for (const locale of LOCALES) {
      const p = guideDocumentsPublicText(locale);
      for (const value of Object.values(p.kinds)) expect(value.length).toBeGreaterThan(2);
      expect(p.checkedBy).toContain('{date}');
      expect(p.kinds.other).toContain('{title}');
      expect(JSON.stringify(p).toLowerCase()).not.toContain('recommend');
    }
    expect(guideDocumentsText('sw').title).not.toBe(guideDocumentsText('en').title);
  });
});

describe('SQL', () => {
  const sql = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations/20261203010000_guide_documents_public.sql'), 'utf8');
  it('the public function returns only kind, title and the date', () => {
    expect(sql).toMatch(/returns table \(kind public\.person_document_kind, title text, reviewed_on date\)/);
  });
  it('the refused title words are the same in the guard', () => {
    expect(sql).toContain("~* 'recommend|verif|kwetuly|pendekez|thibitish'");
  });
  it('the document limit is the guard\'s cap', () => {
    expect(sql).toContain(`if v_open >= ${UPLOAD_SPECS.document.maxCount} then`);
  });
  it('the dated kinds match person-documents', () => {
    for (const kind of ['guide_licence', 'driving_licence', 'first_aid', 'wfr']) expect(datedDocumentKinds).toContain(kind);
  });
});
