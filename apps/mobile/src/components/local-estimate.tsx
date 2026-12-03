import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { LOCALE_TAGS, RATE_CURRENCIES, fillText, localEstimate, ratesText, type DisplayCurrency, type PriceCurrency } from '@kwetuly/shared';
import { Glyph, type GlyphName } from '@/components/glyph';
import { Chip, ChipRow } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { setDisplayCurrency, useCurrentRates, useDisplayCurrency } from '@/lib/rates';
import { useType } from '@/lib/use-type';
import { colors, control, icon, maxFontScale, motion, space } from '@/theme';

// The grey "about" line beside a TZS or USD price (slice S49, design section 12.3): "about EUR 51".
// Display only: never what anyone pays, never instead of the price. Shows nothing while loading, on
// an error or offline without a saved answer, when the visitor's currency is TZS or USD (or unknown),
// when the local_prices switch is off, or when there is no current rate. PLN only from an override.
// Tapping it shows where the rate comes from and "Show prices in".

const INFO: GlyphName = { ios: 'info.circle', android: 'info' };

function formatDate(rateDate: string, tag: string): string {
  try {
    return new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${rateDate}T00:00:00Z`));
  } catch {
    return rateDate;
  }
}

export function LocalEstimate({ amount, currency }: { amount: number; currency: PriceCurrency }) {
  const { locale } = useI18n();
  const { type } = useType();
  const { data: rates } = useCurrentRates();
  const to = useDisplayCurrency();
  const [open, setOpen] = useState(false);
  const t = ratesText(locale);
  const estimate = rates ? localEstimate(amount, currency, to, rates) : null;
  if (!estimate) return null;

  const tag = LOCALE_TAGS[locale] ?? 'en';
  let figure: string;
  try {
    figure = new Intl.NumberFormat(tag, { maximumFractionDigits: 0 }).format(estimate.amount);
  } catch {
    figure = String(estimate.amount);
  }
  const about = fillText(t.about, { amount: `${estimate.currency} ${figure}` });
  const date = formatDate(estimate.rateDate, tag);
  const sourceLine =
    estimate.source === 'admin' && estimate.sourceName
      ? fillText(t.fromOverride, { date, source: estimate.sourceName })
      : fillText(t.fromBot, { date });

  return (
    <View style={{ gap: space.xs }}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={`${about}. ${t.details}`}
        accessibilityState={{ expanded: open }}
        hitSlop={{ top: space.sm, bottom: space.sm }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: control.chip, alignSelf: 'flex-start', opacity: pressed ? motion.pressOpacity : 1 })}
      >
        <Text maxFontSizeMultiplier={maxFontScale} style={type.meta}>
          {about}
        </Text>
        <Glyph name={INFO} size={icon.chip} color={colors.secondaryLabel} />
      </Pressable>
      {open ? (
        <View style={{ gap: space.sm }}>
          <Text maxFontSizeMultiplier={maxFontScale} style={type.caption}>
            {sourceLine}
          </Text>
          <CurrencyPicker />
        </View>
      ) : null}
    </View>
  );
}

/** "Show prices in": every estimate in the app follows it. "TZS and USD only" turns estimates off. */
export function CurrencyPicker() {
  const { locale } = useI18n();
  const { type } = useType();
  const t = ratesText(locale);
  const current = useDisplayCurrency();
  const value: DisplayCurrency = !current || current === 'USD' ? 'TZS' : current;
  const options: { code: DisplayCurrency; label: string }[] = [
    { code: 'TZS', label: t.onlyTzsUsd },
    ...RATE_CURRENCIES.filter((c) => c !== 'USD').map((c) => ({ code: c, label: c })),
  ];
  return (
    <View style={{ gap: space.xs }}>
      <Text maxFontSizeMultiplier={maxFontScale} style={type.label}>
        {t.showPricesIn}
      </Text>
      <ChipRow>
        {options.map((o) => (
          <Chip key={o.code} label={o.label} active={value === o.code} onPress={() => setDisplayCurrency(o.code)} />
        ))}
      </ChipRow>
    </View>
  );
}
