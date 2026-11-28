import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { cleanPhoto } from '@/lib/clean-photo';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PACKAGE_KINDS, guideProgressText, guideSignupText, isVipClosedError, packageDuration, packagePrice, type GuidePackage, type PackageKind, type PackageStatus } from '@kwetuly/shared';
import { GLYPHS } from '@/components/glyph';
import { Badge, Button, Card, ChipSelect, EmptyState, Field, FormMessage, FormScreen, MetaItems, Muted, ScreenState } from '@/components/ui';
import { getMyGuide } from '@/lib/api-more';
import { useSession } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useNeedsSetup, welcomeHref } from '@/lib/onboarding';
import { SignInPrompt } from '@/components/sign-in-prompt';
import { deletePackage, listMyPackages, savePackage } from '@/lib/packages';
import { useType } from '@/lib/use-type';
import { brand, colors, control, media, radius, space } from '@/theme';

const STATUS_TONE: Record<PackageStatus, 'neutral' | 'sand' | 'mint' | 'gold'> = { draft: 'neutral', pending: 'sand', approved: 'mint', rejected: 'gold' };

const EMPTY = { kind: ['cultural'] as string[], title: '', summary: '', details: '', hours: '', days: '', price: '', per: ['person'] as string[], maxGroup: '', includes: '', meeting: '' };

// Photos are shrunk to at most 1600px and saved as JPEG, which also drops the camera's location data.
async function pickPhoto() {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [4, 3] });
  if (result.canceled) return null;
  const asset = result.assets[0];
  return cleanPhoto(asset, { maxSide: 1600 });
}

// The guide's own packages, the same as /dashboard/packages on the website.
export default function MyPackagesScreen() {
  const { t, locale } = useI18n();
  const pt = t.packages;
  const { type, font } = useType();
  const { session } = useSession();
  const userId = session?.user.id;
  const queryClient = useQueryClient();
  const mine = useQuery({ queryKey: ['my-guide', userId], queryFn: () => getMyGuide(userId!), enabled: !!userId });
  const guideId = mine.data?.guide?.id;
  const packages = useQuery({ queryKey: ['my-packages', guideId], queryFn: () => listMyPackages(guideId!), enabled: !!guideId });

  // ?kind=personal_host&next=calls (from "Offer VIP hosting" in sign-up step 6, S8): open a new package
  // of that kind, and after saving offer the way back to step 6.
  const params = useLocalSearchParams<{ kind?: string; next?: string }>();
  const presetKind = PACKAGE_KINDS.find((k) => k.id === params.kind)?.id;
  const fromSignup = params.next === 'calls';
  const [editing, setEditing] = useState<GuidePackage | 'new' | null>(presetKind ? 'new' : null);
  const [f, setF] = useState(presetKind ? { ...EMPTY, kind: [presetKind] as string[] } : EMPTY);
  const [photo, setPhoto] = useState<{ uri: string; mimeType: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [savedFromSignup, setSavedFromSignup] = useState(false);
  // The screen can stay mounted while the route's kind changes: open the new form again then
  // (adjusting state while rendering, instead of in an effect).
  const [seenKind, setSeenKind] = useState(presetKind);
  if (seenKind !== presetKind) {
    setSeenKind(presetKind);
    if (presetKind) {
      setEditing('new');
      setF({ ...EMPTY, kind: [presetKind] });
      setPhoto(null);
      setMessage(null);
      setSavedFromSignup(false);
    }
  }
  const set = <K extends keyof typeof f>(key: K) => (value: (typeof f)[K]) => setF((current) => ({ ...current, [key]: value }));

  const needsSetup = useNeedsSetup();
  if (needsSetup) return <Redirect href={welcomeHref('/my-packages')} />;
  if (!userId) return <SignInPrompt screen />;
  if (mine.isLoading || packages.isLoading) return <ScreenState screen loading />;
  if (!guideId) return <ScreenState screen empty emptyText={t.dashboard.statusPending} />;

  function open(p: GuidePackage | 'new') {
    setMessage(null);
    setPhoto(null);
    setEditing(p);
    setF(
      p === 'new'
        ? EMPTY
        : {
            kind: [p.kind],
            title: p.title,
            summary: p.summary,
            details: p.details ?? '',
            hours: p.duration_hours?.toString() ?? '',
            days: p.duration_days?.toString() ?? '',
            price: p.price_usd?.toString() ?? '',
            per: [p.price_per],
            maxGroup: p.max_group?.toString() ?? '',
            includes: p.includes.join('\n'),
            meeting: p.meeting_point ?? '',
          },
    );
  }

  const whole = (value: string, min: number, max: number) => {
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  };

  async function save(draft: boolean) {
    if (f.title.trim().length < 3 || f.summary.trim().length < 10) return setMessage({ tone: 'error', text: t.auth.error });
    setBusy(true);
    setMessage(null);
    try {
      const price = Number.parseFloat(f.price);
      await savePackage(
        guideId!,
        userId!,
        {
          kind: (f.kind[0] ?? 'other') as PackageKind,
          title: f.title.trim(),
          summary: f.summary.trim(),
          details: f.details.trim() || null,
          duration_hours: whole(f.hours, 1, 24),
          duration_days: whole(f.days, 1, 30),
          price_usd: Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : null,
          price_per: f.per[0] === 'group' ? 'group' : 'person',
          max_group: whole(f.maxGroup, 1, 60),
          includes: f.includes.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 15),
          meeting_point: f.meeting.trim() || null,
          status: draft ? 'draft' : 'pending',
        },
        editing && editing !== 'new' ? editing.id : undefined,
        photo ?? undefined,
      );
      await queryClient.invalidateQueries({ queryKey: ['my-packages'] });
      setEditing(null);
      setMessage({ tone: 'ok', text: pt.saved });
      if (fromSignup) setSavedFromSignup(true);
    } catch (error) {
      setMessage({ tone: 'error', text: isVipClosedError(error) ? guideSignupText(locale).vipClosed : t.auth.error });
    } finally {
      setBusy(false);
    }
  }

  // Deleting cannot be undone, so ask first, and say so when it fails.
  // Alert.alert with buttons does nothing on react-native-web, so the web build asks with the browser's own dialog.
  function confirmRemove(p: GuidePackage) {
    const question = pt.removeConfirm.replace('{title}', p.title);
    if (process.env.EXPO_OS === 'web') {
      if (window.confirm(question)) void remove(p.id);
      return;
    }
    Alert.alert(question, undefined, [
      { text: t.ux.cancel, style: 'cancel' },
      { text: pt.remove, style: 'destructive', onPress: () => remove(p.id) },
    ]);
  }

  async function remove(id: string) {
    setMessage(null);
    try {
      await deletePackage(id);
    } catch {
      setMessage({ tone: 'error', text: pt.removeError });
    }
    await queryClient.invalidateQueries({ queryKey: ['my-packages'] });
  }

  const list = packages.data ?? [];

  return (
    <FormScreen
      bar={
        editing ? (
          <>
            <FormMessage message={message} />
            <Button title={pt.submit} onPress={() => save(false)} loading={busy} />
          </>
        ) : savedFromSignup ? (
          // Saved from sign-up step 6: back to that step (it is still open behind this screen).
          <Button
            title={guideProgressText(locale).backToSignup}
            onPress={() => (router.canGoBack() ? router.back() : router.replace({ pathname: '/profile-edit', params: { step: '5' } }))}
          />
        ) : (
          <Button title={pt.add} onPress={() => open('new')} />
        )
      }
    >
      <Stack.Title>{pt.manageTitle}</Stack.Title>
      <Muted>{pt.manageIntro}</Muted>
      {/* Reached from "Offer VIP hosting" in sign-up step 6: what to describe here. */}
      {fromSignup && presetKind === 'personal_host' && !savedFromSignup && <Muted>{guideSignupText(locale).vipDescribe}</Muted>}
      {!editing && <FormMessage message={message} />}

      {!editing && list.length === 0 && <EmptyState glyph={GLYPHS.list} text={pt.none} />}
      {!editing &&
        list.map((p) => (
          <Card key={p.id}>
            <Text style={type.cardTitle}>{p.title}</Text>
            <Badge label={pt.status[p.status]} tone={STATUS_TONE[p.status]} />
            <MetaItems items={[PACKAGE_KINDS.find((k) => k.id === p.kind)?.[locale], packageDuration(p, pt), packagePrice(p, pt)]} />
            {p.status === 'rejected' && p.review_note && (
              <Text style={type.callout}>
                <Text style={font.bold}>{pt.reviewNote}: </Text>
                {p.review_note}
              </Text>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' }}>
              <Button title={t.dashboard.edit} variant="outline" size="md" onPress={() => open(p)} style={{ flexGrow: 1 }} />
              <Button title={pt.remove} variant="danger" size="md" onPress={() => confirmRemove(p)} />
            </View>
          </Card>
        ))}

      {editing && (
        <Card>
          <Text accessibilityRole="header" style={type.title3}>{editing === 'new' ? pt.add : pt.editPackage}</Text>
          {editing !== 'new' && editing.status === 'approved' && <Muted>{pt.changeNote}</Muted>}
          <ChipSelect label={pt.kindField} options={PACKAGE_KINDS.map((k) => ({ value: k.id, label: k[locale] }))} selected={f.kind} onChange={set('kind')} multiple={false} />
          <Field label={pt.titleField} value={f.title} onChangeText={set('title')} />
          <Field label={pt.summaryField} value={f.summary} onChangeText={set('summary')} multiline />
          <Field label={pt.detailsField} value={f.details} onChangeText={set('details')} multiline />
          <Field label={pt.hoursField} value={f.hours} onChangeText={set('hours')} keyboardType="number-pad" />
          <Field label={pt.daysField} value={f.days} onChangeText={set('days')} keyboardType="number-pad" />
          <Field label={pt.priceField} value={f.price} onChangeText={set('price')} keyboardType="decimal-pad" />
          <ChipSelect
            label={pt.pricePerField}
            options={[
              { value: 'person', label: pt.person },
              { value: 'group', label: pt.group },
            ]}
            selected={f.per}
            onChange={set('per')}
            multiple={false}
          />
          <Field label={pt.maxGroupField} value={f.maxGroup} onChangeText={set('maxGroup')} keyboardType="number-pad" />
          <Field label={pt.includesField} value={f.includes} onChangeText={set('includes')} multiline />
          <Field label={pt.meetingField} value={f.meeting} onChangeText={set('meeting')} />
          <Pressable onPress={async () => setPhoto((await pickPhoto()) ?? photo)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: control.touch, opacity: pressed ? 0.7 : 1 })}>
            {(photo?.uri ?? (editing !== 'new' ? editing.photo_url : null)) ? (
              <Image source={{ uri: photo?.uri ?? (editing !== 'new' ? editing.photo_url! : '') }} style={{ backgroundColor: colors.fill, width: media.thumb, height: media.thumb, borderRadius: radius.media }} contentFit="cover" />
            ) : null}
            <Text style={{ ...type.callout, ...font.bold, color: brand.link }}>{pt.photoField}</Text>
          </Pressable>
          {/* Send for review is the filled button in the bottom bar; draft and cancel stay here. */}
          <Button title={pt.saveDraft} variant="outline" size="md" onPress={() => save(true)} disabled={busy} />
          <Button title={t.ux.cancel} variant="text" size="md" onPress={() => setEditing(null)} />
        </Card>
      )}
    </FormScreen>
  );
}
