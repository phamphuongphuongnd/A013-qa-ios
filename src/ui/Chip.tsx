import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { font, useTheme } from '@/theme';

import { haptics } from './haptics';
import { Icon, type IconName } from './icons/Icon';
import { TOUCH_MIN } from './touch';
import { Txt } from './Txt';
import { SlackText, slackPad } from './wrapSlack';

/**
 * Chip (mockup `.chip`), 36 dp pill in a 48 dp touch frame: surface2 ground; the chosen one is `inverse` ("All", "Robot").
 * `kind="multi"` looks the same but reads as a checkbox. `outline` = a bordered rest look. `leading` = a voice icon
 * (`<VoiceIcon size={20} />`, group colour). Without `onPress` it is an info chip.
 */
export function Chip({
  label,
  selected = false,
  kind = 'single',
  outline,
  onPress,
  icon,
  leading,
  badge,
  accessibilityLabel,
  style,
  testID,
}: {
  label: string;
  selected?: boolean;
  kind?: 'single' | 'multi';
  outline?: boolean;
  onPress?: () => void;
  icon?: IconName;
  /** Anything before the label (a 20 dp VoiceIcon / AmbienceIcon). */
  leading?: ReactNode;
  /** Count bubble ("Filters 2"). */
  badge?: number;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const pad = slackPad(label, 13, fontScale);
  const multi = kind === 'multi';
  const bg = selected ? colors.inverse : outline ? 'transparent' : colors.surface2;
  const fg = selected ? colors.onInverse : colors.ink;
  const edge = !selected && outline ? colors.ink2 : 'transparent';
  const name = accessibilityLabel ?? (badge ? `${label}, ${badge}` : label);
  const body = (
    <View style={[styles.chip, { backgroundColor: bg, borderColor: edge, paddingLeft: Math.max(6, (leading || icon ? 10 : 12) - 1.5 - pad / 2), paddingRight: Math.max(6, 12 - 1.5 - pad / 2) }]}>
      {leading ? <View style={{ marginRight: -pad / 2 }}>{leading}</View> : null}
      {icon ? (
        <View style={{ marginRight: -pad / 2 }}>
          <Icon name={icon} size={18} color={fg} />
        </View>
      ) : null}
      <SlackText pad={pad} style={[font(600, 13, 16), { color: fg }]}>
        {label}
      </SlackText>
      {badge ? (
        <View style={[styles.badge, { backgroundColor: colors.accent, marginLeft: -pad / 2 }]}>
          <Txt maxFontSizeMultiplier={1.6} variant="tab" style={{ color: colors.onAccent }}>
            {String(badge)}
          </Txt>
        </View>
      ) : null}
    </View>
  );
  if (!onPress)
    return (
      <View testID={testID} accessible accessibilityLabel={name} style={style}>
        {body}
      </View>
    );
  return (
    <Pressable
      testID={testID}
      onPress={() => {
        haptics.tick();
        onPress();
      }}
      accessibilityRole={multi ? 'checkbox' : 'button'}
      accessibilityLabel={name}
      accessibilityState={multi ? { checked: selected } : { selected }}
      style={({ pressed }) => [styles.frame, { opacity: pressed ? 0.7 : 1 }, style]}
    >
      {body}
    </Pressable>
  );
}

/** Chips in one row that scrolls sideways, or wrapping with `wrap` (Filters sheet groups). `inset` = side padding of the scrolling row. */
export function ChipRow({ children, wrap, inset = 16, style }: { children: ReactNode; wrap?: boolean; inset?: number; style?: StyleProp<ViewStyle> }) {
  if (wrap) return <View style={[styles.wrap, style]}>{children}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.scroll, { paddingHorizontal: inset }]} style={[styles.noGrow, style]}>
      {children}
    </ScrollView>
  );
}

export type TagTone = 'plain' | 'mint' | 'pink' | 'lavender' | 'solidMint';

/** Small status tag (mockup `.tag`, 28 dp), not pressable: "Original", a voice with its icon. Tones other than plain = accent-soft / accent. */
export function Tag({ label, tone = 'plain', icon, style }: { label: string; tone?: TagTone; icon?: IconName; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const pad = slackPad(label, 13, fontScale);
  const [bg, fg] = {
    plain: [colors.surface2, colors.ink],
    mint: [colors.accentSoft, colors.accentText],
    pink: [colors.accentSoft, colors.accentText],
    lavender: [colors.surface2, colors.ink],
    solidMint: [colors.accent, colors.onAccent],
  }[tone] as [string, string];
  return (
    <View style={[styles.tag, { backgroundColor: bg, paddingLeft: icon ? 8 : Math.max(4, 10 - pad / 2), paddingRight: Math.max(4, 10 - pad / 2) }, style]}>
      {icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <SlackText pad={pad} style={[font(600, 13, 16), { color: fg }]}>
        {label}
      </SlackText>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { minHeight: TOUCH_MIN, justifyContent: 'center', maxWidth: '100%' },
  chip: { minHeight: 36, borderRadius: 18, borderWidth: 1.5, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%' },
  badge: { minWidth: 20, minHeight: 20, borderRadius: 10, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 },
  scroll: { alignItems: 'center', gap: 8 },
  noGrow: { flexGrow: 0 },
  tag: { minHeight: 28, borderRadius: 14, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%' },
});
