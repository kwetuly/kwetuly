import { useState } from 'react';
import { Alert, Platform, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useQueryClient } from '@tanstack/react-query';
import {
  DATED_GUIDE_DOCUMENT_KINDS,
  GUIDE_DOCUMENT_KINDS,
  UPLOAD_SPECS,
  checkDocumentInput,
  fillText,
  guideDocumentsText,
  keptDocumentCount,
  verificationText,
  type GuideDocumentKind,
  type LegacyUpload,
  type OwnGuideDocument,
} from '@kwetuly/shared';
import { GLYPHS } from '@/components/glyph';
import { Button, ChipSelect, ErrorText, Field, FormMessage, Muted, SectionTitle, Toggle } from '@/components/ui';
import { addGuideDocument, type AddDocumentError } from '@/lib/documents';
import { withdrawDocument } from '@/lib/verification';
import { useI18n } from '@/lib/i18n';
import { openExternal } from '@/lib/open-external';
import { SITE_URL } from '@/lib/supabase';
import { useType } from '@/lib/use-type';
import { brand, colors, radius, space } from '@/theme';

// Sign-up step 3 in the app (slice S9): many private documents in person_documents, the same as the
// website's MediaField document mode. Photos only (PDFs on the website). Each photo is sent on its
// own, with its own line ("Sending 2 of 3"), and a failed one can be tried again.

let picks = 0;

type Failed = { key: string; asset: ImagePicker.ImagePickerAsset; kind: GuideDocumentKind; title: string | null; validUntil: string | null; error: string; fixable: boolean; fixing?: boolean };

function formatDay(iso: string, locale: string) {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });
}

export function DocumentField({ userId, documents, legacy, today, queryKey }: { userId: string; documents: OwnGuideDocument[]; legacy: LegacyUpload[]; today: string; queryKey: readonly unknown[] }) {
  const { locale, t } = useI18n();
  const { type, font } = useType();
  const v = verificationText(locale);
  const g = guideDocumentsText(locale);
  const queryClient = useQueryClient();
  const [consent, setConsent] = useState(false);
  const [kind, setKind] = useState<GuideDocumentKind>('identity');
  const [title, setTitle] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<Failed[]>([]);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const dated = (DATED_GUIDE_DOCUMENT_KINDS as readonly string[]).includes(kind);
  // The same count as the database cap: every row whose file is still kept.
  const open = keptDocumentCount(documents);

  const errorText = (code: AddDocumentError): string =>
    ({
      kind: v.errors.generic,
      title: v.errors.title,
      titleWords: g.titleWords,
      date: v.errors.date,
      datePast: v.errors.datePast,
      too_many: v.errors.tooMany,
      not_onboarded: v.errors.notOnboarded,
      upload: v.errors.upload,
      generic: v.errors.generic,
      decode: g.decode,
    })[code];

  async function sendAll(list: Omit<Failed, 'error' | 'fixable' | 'fixing'>[]) {
    setSending({ done: 0, total: list.length });
    const stillFailed: Failed[] = [];
    let sent = 0;
    // One photo after another keeps mobile data light.
    for (const [index, item] of list.entries()) {
      let result: AddDocumentError | null = 'upload';
      try {
        result = await addGuideDocument({ userId, kind: item.kind, title: item.title, validUntil: item.validUntil, asset: item.asset, today });
      } catch {
        result = 'upload';
      }
      if (result) stillFailed.push({ ...item, error: errorText(result), fixable: ['kind', 'title', 'titleWords', 'date', 'datePast'].includes(result) });
      else sent += 1;
      setSending({ done: index + 1, total: list.length });
    }
    setSending(null);
    setFailed((current) => [...current.filter((f) => !list.some((l) => l.key === f.key)), ...stillFailed]);
    if (sent > 0) setMessage({ tone: 'ok', text: v.sent });
    await queryClient.invalidateQueries({ queryKey });
  }

  async function choose() {
    setMessage(null);
    if (!consent) return setMessage({ tone: 'error', text: v.errors.consent });
    const problem = checkDocumentInput({ kind, title, validUntil }, today);
    if (problem) return setMessage({ tone: 'error', text: errorText(problem) });
    const room = UPLOAD_SPECS.document.maxCount - open;
    if (room <= 0) return setMessage({ tone: 'error', text: v.errors.tooMany });
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true, selectionLimit: Math.min(room, 10) });
    if (result.canceled || result.assets.length === 0) return;
    const stamp = ++picks;
    await sendAll(
      result.assets.slice(0, room).map((asset, i) => ({
        key: `${stamp}-${i}`,
        asset,
        kind,
        title: kind === 'other' ? title.trim() : null,
        validUntil: dated ? validUntil.trim() : null,
      })),
    );
  }

  /** "Change the details": the refused photo's kind, title and date go back into the form; the photo stays. */
  function fix(item: Failed) {
    setKind(item.kind);
    setTitle(item.title ?? '');
    setValidUntil(item.validUntil ?? '');
    setFailed((list) => list.map((f) => (f.key === item.key ? { ...f, fixing: true } : f)));
    setMessage(null);
  }

  /** Sends the kept photo again with what is in the form now. */
  async function sendFixed(item: Failed) {
    setMessage(null);
    if (!consent) return setMessage({ tone: 'error', text: v.errors.consent });
    const problem = checkDocumentInput({ kind, title, validUntil }, today);
    if (problem) return setMessage({ tone: 'error', text: errorText(problem) });
    await sendAll([{ key: item.key, asset: item.asset, kind, title: kind === 'other' ? title.trim() : null, validUntil: dated ? validUntil.trim() : null }]);
  }

  function withdraw(doc: OwnGuideDocument) {
    const run = async () => {
      try {
        await withdrawDocument(doc);
        setMessage({ tone: 'ok', text: v.withdrawn });
      } catch {
        setMessage({ tone: 'error', text: v.errors.generic });
      }
      await queryClient.invalidateQueries({ queryKey });
    };
    // The web build of the app has no native alert buttons.
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.(v.withdrawConfirm)) void run();
      return;
    }
    Alert.alert(v.withdraw, v.withdrawConfirm, [
      { text: t.ux.cancel, style: 'cancel' },
      { text: v.withdraw, style: 'destructive', onPress: () => void run() },
    ]);
  }

  const shown = documents.filter((d) => d.review_state !== 'withdrawn');
  const label = (d: { kind: GuideDocumentKind | OwnGuideDocument['kind']; title: string | null }) => (d.title ? `${v.kinds[d.kind]}: ${d.title}` : v.kinds[d.kind]);

  return (
    <View style={{ gap: space.md }}>
      <SectionTitle>{g.title}</SectionTitle>
      <Muted>{g.intro}</Muted>
      <Text style={{ ...type.callout, ...font.bold }}>{g.needed}</Text>

      <View style={{ gap: space.sm, backgroundColor: colors.background, padding: space.md, borderRadius: radius.button }}>
        <Muted>{v.noticeBody}</Muted>
        <View style={{ alignItems: 'flex-start' }}>
          <Button title={g.privacyLink} variant="text" size="md" onPress={() => openExternal(`${SITE_URL}/${locale}/privacy`)} />
        </View>
        <Toggle label={v.noticeAgree} value={consent} onChange={setConsent} />
      </View>

      <ChipSelect
        label={g.kindLabel}
        multiple={false}
        options={GUIDE_DOCUMENT_KINDS.map((k) => ({ value: k, label: v.kinds[k] }))}
        selected={[kind]}
        onChange={(next) => next[0] && setKind(next[0])}
      />
      <Muted>{v.kindHints[kind]}</Muted>
      {kind === 'other' && <Field label={v.titleLabel} value={title} onChangeText={setTitle} placeholder={v.titleHint} hint={g.titlePublic} maxLength={80} />}
      {dated && <Field label={v.validUntilLabel} value={validUntil} onChangeText={setValidUntil} hint={v.dateHint} placeholder="2027-06-30" keyboardType="numbers-and-punctuation" maxLength={10} autoCorrect={false} />}

      <Button title={g.chooseApp} icon={GLYPHS.attach} variant="outline" size="md" onPress={choose} loading={!!sending} />
      {/* The button shows a spinner while busy, so the count is written beside it (QA M1). */}
      {sending ? (
        <Text accessibilityLiveRegion="polite" style={{ ...type.callout, ...font.semibold }}>
          {fillText(g.sendingApp, { done: Math.min(sending.done + 1, sending.total), total: sending.total })}
        </Text>
      ) : null}
      <Muted>{g.typesHintApp}</Muted>

      {failed.map((item) => (
        <View key={item.key} style={{ gap: space.xs, borderWidth: 1, borderColor: colors.border, borderRadius: radius.button, padding: space.md }}>
          <Text style={{ ...type.callout, ...font.bold }}>{label(item)}</Text>
          <ErrorText>{`${g.failed}. ${item.error}`}</ErrorText>
          {item.fixing ? <Muted>{g.fixHint}</Muted> : null}
          <View style={{ flexDirection: 'row', gap: space.md }}>
            {item.fixing ? (
              <Button title={g.sendFixed} variant="text" size="md" onPress={() => void sendFixed(item)} disabled={!!sending} />
            ) : item.fixable ? (
              <Button title={g.fixDetails} variant="text" size="md" onPress={() => fix(item)} />
            ) : (
              <Button title={g.retry} variant="text" size="md" onPress={() => void sendAll([item])} disabled={!!sending} />
            )}
            <Button title={g.cancel} variant="text" size="md" onPress={() => setFailed((list) => list.filter((f) => f.key !== item.key))} />
          </View>
        </View>
      ))}

      <FormMessage message={message} />

      <View style={{ gap: space.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.md }}>
        <Text style={{ ...type.body, ...font.bold }}>{g.mine}</Text>
        {shown.length === 0 && legacy.length === 0 ? <Muted>{g.empty}</Muted> : null}
        {shown.map((doc) => {
          const bg = doc.review_state === 'accepted' ? brand.mint : doc.review_state === 'rejected' ? brand.dangerSoft : colors.background;
          const fg = doc.review_state === 'accepted' ? brand.forest : doc.review_state === 'rejected' ? brand.danger : colors.label;
          return (
            <View key={doc.id} style={{ backgroundColor: bg, padding: space.md, borderRadius: radius.button, gap: space.xxs }}>
              <Text style={{ ...type.callout, ...font.bold, color: fg }}>{label(doc)}</Text>
              <Text style={{ ...type.callout, ...font.semibold, color: fg }}>{v.states[doc.review_state]}</Text>
              <Text style={{ ...type.caption, color: fg }}>
                {fillText(v.sentOn, { date: formatDay(doc.uploaded_at, locale) })}
                {doc.stated_valid_until ? ` · ${fillText(v.validUntil, { date: formatDay(doc.stated_valid_until, locale) })}` : ''}
              </Text>
              {doc.review_state === 'rejected' && doc.review_reason ? <Text style={{ ...type.callout, color: fg }}>{v.reasons[doc.review_reason]}</Text> : null}
              {doc.review_state === 'waiting' && (
                <View style={{ alignItems: 'flex-start' }}>
                  <Button title={v.withdraw} variant="text" size="md" onPress={() => withdraw(doc)} />
                </View>
              )}
            </View>
          );
        })}
        {legacy.length > 0 && (
          <>
            <Text style={{ ...type.meta, ...font.semibold }}>{g.earlierTitle}</Text>
            {legacy.map((l) => (
              <View key={l.kind} style={{ backgroundColor: l.checked ? brand.mint : colors.background, padding: space.md, borderRadius: radius.button }}>
                <Text style={{ ...type.callout, color: l.checked ? brand.forest : colors.label }}>
                  <Text style={font.bold}>{v.kinds[l.kind]}</Text> · {l.checked ? g.earlierChecked : g.earlierWaiting}
                </Text>
              </View>
            ))}
          </>
        )}
      </View>
      <Muted>{g.savedNote}</Muted>
    </View>
  );
}
