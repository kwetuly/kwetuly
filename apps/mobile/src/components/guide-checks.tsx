import { Text, View } from 'react-native';
import { checkDate, checkedLines, fillText, guideDocumentsPublicText, type CheckedLine, type GuideCheckFields, type GuideDocumentKind, type PublicCheck } from '@kwetuly/shared';
import { Card, IconSquare, Muted, SectionTitle } from '@/components/ui';
import type { GlyphName } from '@/components/glyph';
import { useI18n } from '@/lib/i18n';
import { space } from '@/theme';
import { useType } from '@/lib/use-type';

// What Kwetuly checked (slice S9), the same lines as the website: the old checks on the guide row and
// the current checks from public.guide_public_checks(), merged by the shared checkedLines.

const ICONS: Record<GuideDocumentKind, GlyphName> = {
  identity: { ios: 'person.text.rectangle.fill', android: 'badge' },
  guide_licence: { ios: 'checkmark.seal.fill', android: 'verified' },
  driving_licence: { ios: 'car.fill', android: 'directions_car' },
  first_aid: { ios: 'cross.case.fill', android: 'medical_services' },
  wfr: { ios: 'mountain.2.fill', android: 'landscape' },
  other: { ios: 'doc.text.fill', android: 'description' },
};

/** The green lines; sample guides and guides not approved never show checks. */
export function guideCheckedLines(guide: GuideCheckFields & { is_sample?: boolean; verification_status?: string }, checks: readonly PublicCheck[]): CheckedLine[] {
  if (guide.is_sample || guide.verification_status !== 'approved') return [];
  return checkedLines(guide, checks);
}

/** "ID checked", "Certificate checked: Mountain rescue", ... for one line. */
export function checkLineLabel(line: CheckedLine, locale: string) {
  return fillText(guideDocumentsPublicText(locale).kinds[line.kind], { title: line.title ?? '' });
}

// "What Kwetuly checked": each check in plain words, with "Checked by Kwetuly on [date]". The documents
// themselves stay private. `approved`: said plainly when no document has been checked yet.
export function GuideChecksCard({ lines, approved }: { lines: readonly CheckedLine[]; approved?: boolean }) {
  const { type, font } = useType();
  const { t, locale } = useI18n();
  const c = t.checks;
  const p = guideDocumentsPublicText(locale);
  const date = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });
  const body: Partial<Record<GuideDocumentKind, string>> = { identity: c.identityBody, guide_licence: c.licenceBody, first_aid: c.firstAidBody };

  return (
    <Card>
      <SectionTitle>{c.title}</SectionTitle>
      {lines.length === 0 ? (
        <Muted>{approved ? t.extras.approvedGuideBody : c.none}</Muted>
      ) : (
        <>
          <Muted>{c.intro}</Muted>
          {lines.map((line) => (
            <View key={line.key} style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start' }}>
              <IconSquare glyph={ICONS[line.kind]} size="sm" />
              <View style={{ flex: 1, gap: space.xxs }}>
                <Text style={{ ...type.callout, ...font.bold }}>{checkLineLabel(line, locale)}</Text>
                {body[line.kind] ? <Text style={type.meta}>{body[line.kind]}</Text> : null}
                <Text style={type.caption}>{fillText(p.checkedBy, { date: date.format(checkDate(line.checkedOn)) })}</Text>
                {line.validUntil ? <Text style={type.caption}>{fillText(p.validUntil, { date: date.format(checkDate(line.validUntil)) })}</Text> : null}
              </View>
            </View>
          ))}
        </>
      )}
    </Card>
  );
}
