import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useType } from '@/lib/use-type';
import { brand, colors, radius, space } from '@/theme';

// Header of public guide and business screens (slice S6, design section 5.1): the cover (a CoverPhoto,
// a 2:1 centred crop that opens the viewer with "Report"; the website shows 3:1 on wide screens), the
// avatar over its bottom-left edge, the name, the kind line and languages; then whatever the screen
// passes in (headline, rating). Without a cover it is exactly the old look: avatar and name side by
// side, the screen's lines under the name (QA L1).
export function ProfileHeader({
  cover,
  avatar,
  name,
  kindLine,
  languages,
  children,
}: {
  cover: ReactNode | null;
  avatar: ReactNode;
  name: string;
  kindLine?: string | null;
  languages?: string | null;
  children?: ReactNode;
}) {
  const { type } = useType();
  const lines = (
    <>
      <Text accessibilityRole="header" style={type.title2}>{name}</Text>
      {kindLine ? <Text style={{ ...type.label, color: brand.link }}>{kindLine}</Text> : null}
      {languages ? <Text style={{ ...type.meta, color: colors.secondaryLabel }}>{languages}</Text> : null}
    </>
  );
  if (!cover) {
    return (
      <View style={{ flexDirection: 'row', gap: space.lg, alignItems: 'center' }}>
        {avatar}
        <View style={{ flex: 1, gap: space.xs }}>
          {lines}
          {children}
        </View>
      </View>
    );
  }
  return (
    <View style={{ gap: space.md }}>
      {cover}
      <View pointerEvents="none" style={{ flexDirection: 'row', marginTop: -space.xxxl, paddingHorizontal: space.md }}>
        <View style={{ padding: space.xs, borderRadius: radius.card, backgroundColor: colors.card }}>{avatar}</View>
      </View>
      <View style={{ gap: space.xs }}>
        {lines}
        {children}
      </View>
    </View>
  );
}

/** Segmented tabs under the header (About, Photos, Reviews); a tab with nothing in it is left out. */
export function SegmentedTabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  const { type } = useType();
  if (tabs.length < 2) return null;
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={{ flexDirection: 'row', padding: space.xxs, borderRadius: radius.button, backgroundColor: colors.fill }}>
      {tabs.map((tab) => {
        const on = tab.id === value;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(tab.id)}
            style={{ flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.button, backgroundColor: on ? colors.card : 'transparent' }}
          >
            <Text style={{ ...type.label, color: on ? brand.primary : colors.secondaryLabel }}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
