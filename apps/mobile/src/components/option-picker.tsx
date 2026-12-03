import { useState } from 'react';
import { FlatList, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { GLYPHS, Glyph } from '@/components/glyph';
import { useI18n } from '@/lib/i18n';
import { useType } from '@/lib/use-type';
import { brand, colors, control, radius, space } from '@/theme';

const CHEVRON = { ios: 'chevron.down', android: 'keyboard_arrow_down' } as const;

/**
 * One choice from a long list (for example the regions) as a compact field that opens a list, instead of
 * dozens of chips (S13, QA L11). The field shows its label and the chosen option.
 */
export function OptionPicker({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const { type, font } = useType();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <View style={{ gap: space.xs }}>
      <Text style={{ ...type.callout, ...font.semibold }}>{label}</Text>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current?.label ?? ''}`}
        style={({ pressed }) => ({
          minHeight: control.row,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingHorizontal: space.lg,
          backgroundColor: colors.background,
          borderRadius: radius.button,
          borderCurve: 'continuous',
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text style={{ ...type.body, flex: 1 }}>{current?.label ?? ''}</Text>
        <Glyph name={CHEVRON} size={14} color={colors.secondaryLabel} />
      </Pressable>
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: colors.card }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderBottomWidth: 1, borderColor: colors.separator }}>
            <Text accessibilityRole="header" style={{ ...type.headline, flex: 1 }}>{label}</Text>
            <Pressable onPress={() => setOpen(false)} accessibilityRole="button" hitSlop={space.md} style={{ minHeight: control.row, justifyContent: 'center' }}>
              <Text style={{ ...type.body, ...font.bold, color: brand.leafDark }}>{t.phone.close}</Text>
            </Pressable>
          </View>
          <FlatList
            data={options}
            keyExtractor={(o) => o.value || '-'}
            initialNumToRender={20}
            renderItem={({ item }) => {
              const selected = item.value === current?.value;
              return (
                <Pressable
                  onPress={() => {
                    onChange(item.value);
                    setOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={({ pressed }) => ({ minHeight: control.row, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, backgroundColor: pressed ? colors.pressed : colors.card })}
                >
                  <Text style={{ ...type.body, ...(selected ? font.bold : font.regular), flex: 1 }}>{item.label}</Text>
                  {selected ? <Glyph name={GLYPHS.check} size={16} color={brand.leafDark} /> : null}
                </Pressable>
              );
            }}
          />
        </SafeAreaView>
      </Modal>
    </View>
  );
}
