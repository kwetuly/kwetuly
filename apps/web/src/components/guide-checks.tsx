import { BadgeCheck, Car, FileCheck2, HeartPulse, IdCard, Mountain, type LucideIcon } from 'lucide-react';
import { checkDate, checkedLines, fillText, guideDocumentsPublicText, type CheckedLine, type GuideCheckFields, type GuideDocumentKind, type PublicCheck } from '@kwetuly/shared';
import type { Dictionary } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { today } from '@/lib/today';

// What Kwetuly checked (slice S9): the old checks on the guide row and the current checks from
// public.guide_public_checks(), merged by checkedLines (shared with the app, so both say the same).
// Green lines only; what the guide typed in stays grey in "Stated by the guide" on the page.

const ICONS: Record<GuideDocumentKind, LucideIcon> = {
  identity: IdCard,
  guide_licence: BadgeCheck,
  driving_licence: Car,
  first_aid: HeartPulse,
  wfr: Mountain,
  other: FileCheck2,
};

function lineLabel(line: CheckedLine, locale: Locale) {
  const p = guideDocumentsPublicText(locale);
  return fillText(p.kinds[line.kind], { title: line.title ?? '' });
}

/** The longer explanation, for the kinds that have one in the dictionary. */
function lineBody(kind: GuideDocumentKind, c: Dictionary['checks']): string | null {
  return kind === 'identity' ? c.identityBody : kind === 'guide_licence' ? c.licenceBody : kind === 'first_aid' ? c.firstAidBody : null;
}

/** The green lines for a guide; sample guides and guides not approved never show checks. */
export async function guideCheckedLines(guide: GuideCheckFields & { is_sample?: boolean; verification_status?: string }, checks: readonly PublicCheck[]) {
  if (guide.is_sample || guide.verification_status !== 'approved') return [];
  return checkedLines(guide, checks, await today());
}

// Small labels under the guide's name: exactly which checks Kwetuly has done.
export function GuideCheckPills({ lines, locale }: { lines: readonly CheckedLine[]; locale: Locale }) {
  if (lines.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {lines.map((line) => {
        const Icon = ICONS[line.kind];
        return (
          <li key={line.key}>
            <a href="#checks" className="inline-flex items-center gap-1 rounded-[5px] bg-mint px-2.5 py-1 text-xs font-semibold text-forest hover:underline">
              <Icon className="size-3.5" aria-hidden /> {lineLabel(line, locale)}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

// "What Kwetuly checked": each check in plain words, with "Checked by Kwetuly on [date]". The documents
// themselves stay private. `approved`: said plainly when no document has been checked yet.
export function GuideChecksSection({ lines, t, locale, approved }: { lines: readonly CheckedLine[]; t: Dictionary; locale: Locale; approved?: boolean }) {
  const c = t.checks;
  const p = guideDocumentsPublicText(locale);
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });
  return (
    <section id="checks" className="mt-8 scroll-mt-28">
      <h2 className="text-lg font-semibold">{c.title}</h2>
      {lines.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{approved ? t.extras.approvedGuideBody : c.none}</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">{c.intro}</p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {lines.map((line) => {
              const Icon = ICONS[line.kind];
              const body = lineBody(line.kind, c);
              return (
                <li key={line.key} className="flex gap-3 rounded-[5px] border border-line bg-white p-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-[5px] bg-leaf text-white">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span className="text-sm">
                    <strong className="block">{lineLabel(line, locale)}</strong>
                    {body && <span className="text-muted">{body}</span>}
                    <span className="mt-1 block text-xs text-muted">
                      {fillText(p.checkedBy, { date: date.format(checkDate(line.checkedOn)) })}
                      {line.validUntil && ` · ${fillText(p.validUntil, { date: date.format(checkDate(line.validUntil)) })}`}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
