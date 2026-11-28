import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import type { ShownPhoto } from '@/lib/profile-media';
import { useType } from '@/lib/use-type';
import { brand, colors, radius, space } from '@/theme';

// Header of public guide and business screens (slice S6, design section 5.1): the cover as a 2:1
// centred crop (the website shows 3:1 on wide screens), the avatar over its bottom-left edge, the
// name, the kind line and languages; then whatever the screen passes in (sample label, check pills
// from the existing guide-checks component). Without a cover: avatar and name side by side.
export function ProfileHeader({
  cover,
  coverLabel,
  avatar,
  name,
  kindLine,
  languages,
  children,
}: {
  cover: ShownPhoto | null;
  coverLabel: string;
  avatar: ReactNode;
  name: string;
  kindLine?: string | null;
  languages?: string | null;
  children?: ReactNode;
}) {
  const { type } = useType();
  const text = (
    <View style={{ flex: 1, gap: space.xs }}>
      <Text accessibilityRole="header" style={type.title2}>{name}</Text>
      {kindLine ? <Text style={{ ...type.label, color: brand.link }}>{kindLine}</Text> : null}
      {languages ? <Text style={{ ...type.meta, color: colors.secondaryLabel }}>{languages}</Text> : null}
    </View>
  );
  if (!cover) {
    return (
      <View style={{ gap: space.md }}>
        <View style={{ flexDirection: 'row', gap: space.lg, alignItems: 'center' }}>
          {avatar}
          {text}
        </View>
        {children}
      </View>
    );
  }
  return (
    <View style={{ gap: space.md }}>
      <Image
        source={{ uri: cover.url }}
        accessibilityLabel={coverLabel}
        contentFit="cover"
        contentPosition="center"
        style={{ width: '100%', aspectRatio: 2, borderRadius: radius.media, backgroundColor: cover.placeholder ?? colors.fill }}
      />
      <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'flex-end', marginTop: -space.xxxl, paddingHorizontal: space.md }}>
        <View style={{ padding: space.xs, borderRadius: radius.card, backgroundColor: colors.card }}>{avatar}</View>
      </View>
      {text}
      {children}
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
