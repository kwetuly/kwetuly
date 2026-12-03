import { useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { GALLERY_FIRST, coverGalleryText, fillText, photoAspect, reportReasons, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { Button, Field } from '@/components/ui';
import { useSession } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { openExternal } from '@/lib/open-external';
import { reportPhoto, type ShownPhoto } from '@/lib/profile-media';
import { SITE_URL } from '@/lib/supabase';
import { useType } from '@/lib/use-type';
import { brand, colors, radius, space } from '@/theme';

// Photos on public guide and business screens (slice S6): 3 columns, the first 6, "Show all n", a
// full-screen viewer (swipe or "Previous photo" / "Next photo") and "Report". Each box gets its
// shape and colour from the media row before the picture loads. Grids use the thumbnails, the
// viewer the full photo. Old business photos not copied yet have no "Report", only "Write to Kwetuly".
// The cover opens the same viewer (QA M2).
export function PhotoGrid({ photos, name }: { photos: ShownPhoto[]; name: string }) {
  const { locale } = useI18n();
  const t = coverGalleryText(locale);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  if (photos.length === 0) return null;
  const list = all ? photos : photos.slice(0, GALLERY_FIRST);
  return (
    <View style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.xxs }}>
        {list.map((photo, i) => (
          <Pressable
            key={photo.id ?? photo.url}
            accessibilityRole="imagebutton"
            accessibilityLabel={fillText(t.photoAlt, { i: i + 1, name })}
            onPress={() => setOpen(i)}
            style={{ width: '33.333%', padding: space.xxs }}
          >
            <Image
              source={{ uri: photo.thumbUrl }}
              contentFit="cover"
              transition={150}
              style={{ width: '100%', aspectRatio: photoAspect(photo.width, photo.height), borderRadius: radius.media, backgroundColor: photo.placeholder ?? colors.fill }}
            />
          </Pressable>
        ))}
      </View>
      {!all && photos.length > GALLERY_FIRST && (
        <View style={{ alignItems: 'flex-start' }}>
          <Button title={fillText(t.showAll, { n: photos.length })} variant="outline" size="md" onPress={() => setAll(true)} />
        </View>
      )}
      {open != null && <Viewer photos={photos} start={open} name={name} onClose={() => setOpen(null)} />}
    </View>
  );
}

/** The cover photo of the header (2:1, centred); opens the viewer with "Report". */
export function CoverPhoto({ cover, label, name }: { cover: ShownPhoto; label: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable accessibilityRole="imagebutton" accessibilityLabel={label} onPress={() => setOpen(true)}>
        <Image
          source={{ uri: cover.thumbUrl }}
          contentFit="cover"
          contentPosition="center"
          style={{ width: '100%', aspectRatio: 2, borderRadius: radius.media, backgroundColor: cover.placeholder ?? colors.fill }}
        />
      </Pressable>
      {open && <Viewer photos={[cover]} start={0} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

function Viewer({ photos, start, name, onClose }: { photos: ShownPhoto[]; start: number; name: string; onClose: () => void }) {
  const { locale } = useI18n();
  const t = coverGalleryText(locale);
  const { type } = useType();
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(start);
  const [reporting, setReporting] = useState(false);
  const listRef = useRef<FlatList<ShownPhoto>>(null);
  const photo = photos[index];
  const go = (step: number) => {
    const next = (index + step + photos.length) % photos.length;
    setReporting(false);
    setIndex(next);
    listRef.current?.scrollToIndex({ index: next, animated: true });
  };
  const small = { borderColor: brand.onDark, borderWidth: 1, borderRadius: radius.button, paddingHorizontal: space.md, paddingVertical: space.sm, minHeight: 44, justifyContent: 'center' as const };

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View accessibilityLabel={fillText(t.viewerLabel, { name })} style={{ flex: 1, backgroundColor: '#000', paddingTop: space.xxxl }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, gap: space.md }}>
          <Text accessibilityLiveRegion="polite" style={{ ...type.meta, color: brand.onDark }}>{fillText(t.position, { i: index + 1, n: photos.length })}</Text>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            {photo.id && !reporting && (
              <Pressable accessibilityRole="button" onPress={() => setReporting(true)} style={small}>
                <Text style={{ ...type.label, color: brand.onDark }}>{t.report}</Text>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" onPress={onClose} style={{ ...small, backgroundColor: colors.card, borderColor: colors.card }}>
              <Text style={{ ...type.label, color: colors.label }}>{t.close}</Text>
            </Pressable>
          </View>
        </View>
        <FlatList
          ref={listRef}
          data={photos}
          horizontal
          pagingEnabled
          initialScrollIndex={start}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          keyExtractor={(p) => p.id ?? p.url}
          showsHorizontalScrollIndicator={false}
          scrollEnabled={!reporting}
          onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item, index: i }) => (
            <View style={{ width, flex: 1, justifyContent: 'center', padding: space.sm }}>
              <Image
                source={{ uri: item.url }}
                placeholder={{ uri: item.thumbUrl }}
                contentFit="contain"
                accessibilityLabel={fillText(t.photoAlt, { i: i + 1, name })}
                style={{ width: '100%', height: '100%' }}
              />
            </View>
          )}
        />
        {!photo.id && (
          <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.xs, alignItems: 'center' }}>
            <Text style={{ ...type.meta, color: brand.onDark, textAlign: 'center' }}>{t.oldPhotoNote}</Text>
            <Pressable accessibilityRole="link" onPress={() => openExternal(`${SITE_URL}/${locale}/contact`, { inApp: true })} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ ...type.label, color: brand.onDark, textDecorationLine: 'underline' }}>{t.contactUs}</Text>
            </Pressable>
          </View>
        )}
        {reporting && photo.id ? (
          <ReportSheet key={photo.id} photoId={photo.id} onDone={() => setReporting(false)} onSignIn={() => { onClose(); router.push('/sign-in'); }} />
        ) : (
          photos.length > 1 && (
            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: space.md, padding: space.lg, paddingBottom: space.xxl }}>
              <Pressable accessibilityRole="button" onPress={() => go(-1)} style={small}>
                <Text style={{ ...type.label, color: brand.onDark }}>{t.previous}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => go(1)} style={small}>
                <Text style={{ ...type.label, color: brand.onDark }}>{t.next}</Text>
              </Pressable>
            </View>
          )
        )}
      </View>
    </Modal>
  );
}

function ReportSheet({ photoId, onDone, onSignIn }: { photoId: string; onDone: () => void; onSignIn: () => void }) {
  const { locale, t: app } = useI18n();
  const t = coverGalleryText(locale);
  const { type } = useType();
  const { session } = useSession();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'sent' | ReportErrorCode | null>(null);
  const sheet = { backgroundColor: colors.card, borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, padding: space.lg, gap: space.md, maxHeight: '60%' as const };

  // Signed out, or the session ended while the screen was open (QA L5).
  if (!session || result === 'sign_in') {
    return (
      <View style={sheet}>
        <Text style={type.callout}>{t.signIn}</Text>
        <Button title={app.nav.signIn} onPress={onSignIn} />
        <Button title={t.cancel} variant="outline" size="md" onPress={onDone} />
      </View>
    );
  }
  if (result === 'sent') {
    return (
      <View style={sheet} accessibilityLiveRegion="polite">
        <Text style={{ ...type.callout, color: brand.forest }}>{t.sent}</Text>
        <Button title={t.close} variant="outline" size="md" onPress={onDone} />
      </View>
    );
  }
  async function send() {
    if (!reason) return setResult('reason');
    setBusy(true);
    try {
      setResult((await reportPhoto(photoId, reason, note)) ?? 'sent');
    } catch {
      setResult('generic');
    } finally {
      setBusy(false);
    }
  }
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={sheet}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: space.md }}>
        <Text accessibilityRole="header" style={type.headline}>{t.reportTitle}</Text>
        <Text style={{ ...type.meta, color: colors.secondaryLabel }}>{t.reportIntro} {t.anonymous}</Text>
        <Text style={type.label}>{t.reasonLabel}</Text>
        <View accessibilityRole="radiogroup" style={{ gap: space.xs }}>
          {reportReasons.map((r) => (
            <Pressable
              key={r}
              accessibilityRole="radio"
              accessibilityState={{ checked: reason === r }}
              onPress={() => setReason(r)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 }}
            >
              <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: reason === r ? brand.primary : colors.secondaryLabel, alignItems: 'center', justifyContent: 'center' }}>
                {reason === r && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: brand.primary }} />}
              </View>
              <Text style={{ ...type.callout, flex: 1 }}>{t.reasons[r]}</Text>
            </Pressable>
          ))}
        </View>
        <Field label={t.noteLabel} value={note} onChangeText={setNote} multiline maxLength={500} />
        {result && <Text style={{ ...type.callout, color: brand.danger }}>{t.errors[result]}</Text>}
        <Button title={t.send} onPress={send} loading={busy} />
        <Button title={t.cancel} variant="outline" size="md" onPress={onDone} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
