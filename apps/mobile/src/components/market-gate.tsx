import { View } from 'react-native';
import { Stack } from 'expo-router';
import { marketText } from '@kwetuly/shared';
import { GLYPHS } from '@/components/glyph';
import { EmptyState, ScreenState } from '@/components/ui';
import type { SwitchState } from '@/lib/features';
import { useI18n } from '@/lib/i18n';
import { colors, layout } from '@/theme';

/**
 * What a market screen shows while its switch is not plainly on (S13, QA M6): placeholders while the
 * switches load, "Try again" when they could not be read, and "not open yet" only when the switch is off.
 */
export function MarketGate({ state, retry, title }: { state: Exclude<SwitchState, 'on'>; retry: () => void; title?: string }) {
  const { locale } = useI18n();
  const t = marketText(locale);
  return (
    <>
      <Stack.Screen options={{ title: title ?? t.title }} />
      {state === 'off' ? (
        <View style={{ flex: 1, backgroundColor: colors.background, padding: layout.screenX }}>
          <EmptyState glyph={GLYPHS.store} text={t.switchedOff} />
        </View>
      ) : (
        <ScreenState screen loading={state === 'loading'} error={state === 'error' ? true : undefined} onRetry={retry} retryLabel={t.retry} />
      )}
    </>
  );
}
