import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { AmbienceId, EffectId } from '@/engine/types';
import { useTheme } from '@/theme';

import { Chip } from '../Chip';
import { haptics } from '../haptics';
import { TOUCH_MIN } from '../touch';
import { Txt } from '../Txt';
import { AmbienceIcon, VoiceIcon, WbIcon, type WbIconName } from './icons';

export interface GroupTab<K extends string> {
  key: K;
  label: string;
  /** "Favorites" has a star. */
  icon?: WbIconName;
}

/**
 * The group filter of Studio (mockup S-05, product.md §5 S-05 item 4): "All" · "★ Favorites" · "Character" … "Weird" in a
 * row that scrolls sideways, a hairline under it. The chosen one is `ink` with a 2 dp `ink` underline; the rest `ink2`.
 */
export function GroupTabs<K extends string>({ tabs, value, onChange, accessibilityLabel }: { tabs: readonly GroupTab<K>[]; value: K; onChange: (k: K) => void; accessibilityLabel?: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.bar, { borderBottomColor: colors.line }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" accessibilityLabel={accessibilityLabel} contentContainerStyle={styles.scroll}>
        {tabs.map((tab) => {
          const on = tab.key === value;
          const fg = on ? colors.ink : colors.ink2;
          return (
            <Pressable
              key={tab.key}
              onPress={() => {
                if (on) return;
                haptics.tick();
                onChange(tab.key);
              }}
              accessibilityRole="tab"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.tab, { opacity: pressed ? 0.7 : 1 }]}
            >
              {tab.icon ? <WbIcon name={tab.icon} size={16} color={fg} /> : null}
              <Txt variant="label" style={{ color: fg }}>
                {tab.label}
              </Txt>
              {on ? <View style={[styles.line, { backgroundColor: colors.ink }]} /> : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/**
 * Chip of a voice (S-05 "Robot", S-07 tags): its icon in the group colour, `onInverse` when chosen (mockup `.chip.ic`).
 */
export function VoiceChip({ id, label, selected, onPress, testID }: { id: EffectId; label: string; selected?: boolean; onPress?: () => void; testID?: string }) {
  const { colors } = useTheme();
  return <Chip testID={testID} label={label} selected={selected} onPress={onPress} leading={<VoiceIcon id={id} size={20} color={selected ? colors.onInverse : undefined} />} />;
}

/** Chip of a background sound (S-05 "Rain"): its icon in `ink`, `onInverse` when chosen. */
export function AmbienceChip({ id, label, selected, onPress, testID }: { id: AmbienceId; label: string; selected?: boolean; onPress?: () => void; testID?: string }) {
  const { colors } = useTheme();
  return <Chip testID={testID} label={label} selected={selected} onPress={onPress} leading={<AmbienceIcon id={id} size={20} color={selected ? colors.onInverse : undefined} />} />;
}

/** Warning band (mockup `.band`: S-04 "Paused — your microphone changed", S-05 silent clip): `warningSoft`, alert icon, text, actions. */
export function Band({ text, children, testID }: { text: string; /** Text buttons ("Resume", "Stop"), `<Button variant="text" size="sm" …/>`. */ children?: ReactNode; testID?: string }) {
  const { colors, radius } = useTheme();
  return (
    <View testID={testID} style={[styles.band, { borderRadius: radius.md }]}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius.md, backgroundColor: colors.warningSoft }]} />
      <WbIcon name="triangleAlert" size={24} color={colors.warning} />
      <View style={styles.bandBody}>
        <Txt accessibilityRole="alert">{text}</Txt>
        {children ? <View style={styles.bandActs}>{children}</View> : null}
      </View>
    </View>
  );
}

/** The 56 dp disc over a dialog's title (mockup `.bico`): error (default) · warning · done (accent) · neutral. */
export function StatusDisc({ icon, tone = 'error' }: { icon: WbIconName; tone?: 'error' | 'warning' | 'done' | 'neutral' }) {
  const { colors } = useTheme();
  const [bg, fg] = { error: [colors.errorSoft, colors.error], warning: [colors.warningSoft, colors.warning], done: [colors.accentSoft, colors.accentText], neutral: [colors.surface2, colors.ink] }[tone];
  return (
    <View style={styles.disc} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={[StyleSheet.absoluteFill, styles.discGround, { backgroundColor: bg }]} />
      <WbIcon name={icon} size={24} color={fg} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderBottomWidth: 1 },
  scroll: { paddingHorizontal: 4 },
  tab: { minHeight: TOUCH_MIN, minWidth: TOUCH_MIN, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  line: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 },
  band: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  bandBody: { flex: 1, minWidth: 0 },
  bandActs: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 6, marginBottom: -10, marginLeft: -12 },
  // 16 under it in the mockup; the dialog's own 8 dp gap gives the rest.
  disc: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  discGround: { borderRadius: 28 },
});
