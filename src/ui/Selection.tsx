import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';

import { font, SEGMENT_ICON, segmentedLayout, segmentedLayoutMeasured, useTheme } from '@/theme';

import { haptics } from './haptics';
import { Icon, type IconName } from './icons/Icon';
import { useSpokenToggle } from './spokenToggle';
import { TOUCH_MIN } from './touch';
import { Txt } from './Txt';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

/**
 * Segmented control ("All | Favorites", "Colored | Lines", "Yes | Not yet", A4 / Letter): surface2 pill (mockup Settings › Appearance), the chosen
 * option an `inverse` pill. Each option is a 48 dp radio. When a label no longer fits its share of the width the options stack.
 *
 * "Fits" is measured, not guessed from the number of letters (A005-B119: "Photos & videos 4,984 | Files 6" stacked at
 * 100 % on ~380 dp though the label is only ~165 dp): an invisible one-line copy of each label, in a room of its own
 * that does not depend on the layout chosen (no measure loop), reports its width. Until it has, the letter count
 * guesses (`segmentedLayout`). A copy is mounted again when the text size or its label changes, so it reports again.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  style,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const [own, setOwn] = useState<number | null>(null);
  const [drawn, setDrawn] = useState<readonly ({ label: string; w: number } | undefined)[]>([]);
  const room = own ?? width - 32;
  const measured = options.every((o, i) => drawn[i]?.label === o.label);
  const row =
    (measured
      ? segmentedLayoutMeasured(
          room,
          options.map((o, i) => drawn[i]!.w + (o.icon ? SEGMENT_ICON : 0)),
        )
      : segmentedLayout(room, fontScale, options.length, Math.max(...options.map((o) => o.label.length + (o.icon ? 3 : 0))))) === 'row';
  const onDrawn = (i: number, label: string, w: number) =>
    setDrawn((d) => {
      if (d[i]?.label === label && d[i]?.w === w) return d;
      const next = d.slice();
      next[i] = { label, w };
      return next;
    });
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      onLayout={(e) => setOwn(e.nativeEvent.layout.width)}
      style={[styles.track, { backgroundColor: colors.surface2 }, row && styles.trackRow, style]}
    >
      {/* First, like SlackText's measuring copy: the drawn labels come last. */}
      <View style={styles.measure} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <View key={fontScale} style={styles.measureRoom}>
          {options.map((o, i) => (
            // Keyed by the label too: a new label of the same width ("1,010" → "1,008") fires no onLayout, the old width
            // never matched the new label and the estimate (with a stale text scale) stacked the tabs (A005-B132).
            <Txt key={`${o.value}:${o.label}`} accessible={false} onLayout={(e) => onDrawn(i, o.label, e.nativeEvent.layout.width)} style={font(600, 13, 18)}>
              {o.label}
            </Txt>
          ))}
        </View>
      </View>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => {
              if (on) return;
              haptics.tick();
              onChange(o.value);
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, checked: on }}
            accessibilityLabel={o.label}
            style={[styles.seg, row && styles.segRow]}
          >
            <View style={styles.pill}>
              {/* A view of its own: Android drops the round corners of a view that gets its ground later (seen on API 37). */}
              {on ? <View style={[StyleSheet.absoluteFill, styles.pillOn, { backgroundColor: colors.inverse }]} /> : null}
              {o.icon ? <Icon name={o.icon} size={18} color={on ? colors.onInverse : colors.ink} /> : null}
              <Txt style={[font(600, 13, 16), styles.segText, { color: on ? colors.onInverse : colors.ink }]}>{o.label}</Txt>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The switch drawing (mockup `.sw`, 48 × 28: ink3 off, ink on, surface thumb 20). Use `Switch` alone, or a `ListRow` with `switchValue`. */
export function SwitchTrack({ value }: { value: boolean }) {
  const { colors } = useTheme();
  const [x] = useState(() => new Animated.Value(value ? 1 : 0));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    Animated.timing(x, { toValue: value ? 1 : 0, duration: 150, useNativeDriver: true }).start();
  }, [value, x]);
  return (
    <View style={[styles.sw, { backgroundColor: value ? colors.inverse : colors.ink3 }]}>
      <Animated.View style={[styles.thumb, { backgroundColor: colors.surface, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [4, 24] }) }] }]} />
    </View>
  );
}

/** Switch on its own (S-05 "Shading"), 48 dp high. */
export function Switch({ value, onValueChange, disabled, accessibilityLabel, testID }: { value: boolean; onValueChange: (v: boolean) => void; disabled?: boolean; accessibilityLabel: string; testID?: string }) {
  const speak = useSpokenToggle(value);
  return (
    <Pressable
      testID={testID}
      onPress={() => {
        haptics.tick();
        speak();
        onValueChange(!value);
      }}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      style={[styles.swFrame, disabled && { opacity: 0.4 }]}
    >
      <SwitchTrack value={value} />
    </Pressable>
  );
}

/** Radio dot. Decorative — the row is the radio. */
export function RadioDot({ on }: { on: boolean }) {
  const { colors } = useTheme();
  return <View style={[styles.radio, { borderColor: on ? colors.ink : colors.ink2 }]}>{on ? <View style={[styles.radioIn, { backgroundColor: colors.ink }]} /> : null}</View>;
}

/** A choice in a picker sheet (S-19 "Default line colour"): `leading` swatch, label, radio on the right; the whole row (≥ 56 dp) is the target. */
export function RadioRow({ label, detail, selected, onPress, leading, testID }: { label: string; detail?: string; selected: boolean; onPress: () => void; leading?: ReactNode; testID?: string }) {
  return (
    <Pressable
      testID={testID}
      onPress={() => {
        haptics.tick();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected }}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      style={({ pressed }) => [styles.radioRow, { opacity: pressed ? 0.7 : 1 }]}
    >
      {leading}
      <View style={styles.flex}>
        <Txt variant="strong">{label}</Txt>
        {detail ? (
          <Txt variant="caption" color="ink2">
            {detail}
          </Txt>
        ) : null}
      </View>
      <RadioDot on={selected} />
    </Pressable>
  );
}

/** Colour disc (mockup `.pal`: a video palette…). `selected` = ink ring 2 dp, 2 dp away. Pressable when `onPress`: a 48 dp radio. */
export function ColorSwatch({ color, size = 32, selected, onPress, accessibilityLabel }: { color: string; size?: number; selected?: boolean; onPress?: () => void; accessibilityLabel?: string }) {
  const { colors } = useTheme();
  const disc = (
    <View style={{ padding: 2, borderWidth: 2, borderRadius: size, borderColor: selected ? colors.ink : 'transparent' }}>
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, borderWidth: 1, borderColor: colors.line }} />
    </View>
  );
  if (!onPress) return <View importantForAccessibility="no-hide-descendants">{disc}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected: !!selected, checked: !!selected }} style={styles.swatch}>
      {disc}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  track: { borderRadius: 28, padding: 4 },
  trackRow: { flexDirection: 'row' },
  seg: { minHeight: TOUCH_MIN },
  segRow: { flex: 1 },
  pillOn: { borderRadius: 24 },
  pill: { flexGrow: 1, minHeight: TOUCH_MIN, borderRadius: 24, paddingHorizontal: 8, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  segText: { textAlign: 'center', flexShrink: 1 },
  // The labels' measuring room: no size, clipped, invisible; inside, a room wide enough for any label on one line.
  measure: { position: 'absolute', width: 0, height: 0, overflow: 'hidden', opacity: 0 },
  measureRoom: { position: 'absolute', width: 4000, alignItems: 'flex-start' },
  sw: { width: 48, height: 28, borderRadius: 14, justifyContent: 'center' },
  thumb: { width: 20, height: 20, borderRadius: 10 },
  swFrame: { minHeight: TOUCH_MIN, minWidth: 48, justifyContent: 'center' },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioIn: { width: 10, height: 10, borderRadius: 5 },
  radioRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  swatch: { width: TOUCH_MIN, height: TOUCH_MIN, alignItems: 'center', justifyContent: 'center' },
});
